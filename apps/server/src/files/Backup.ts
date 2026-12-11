import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { DoStorage } from "../platform/DoStorage.js";
import { collectPortableEntries } from "./backup-export.js";
import { applyBackupRestore, parseBackupEntries } from "./backup-import.js";
import { InvalidBackup, invalidBackup } from "./backup-shared.js";
import { isZipLimitError, unzipFiltered, zipEntries } from "./zip.js";

const MAX_IMPORT_DECOMPRESSED_BYTES = 50 * 1024 * 1024;
const isInvalidBackup = Schema.is(InvalidBackup);

const messageOf = (cause: unknown) =>
  Predicate.isObject(cause) && typeof cause.message === "string" ? cause.message : String(cause);

/** The owner's portable ZIP backup: export every portable row, or restore one archive in a single transaction. */
export class Backup extends Context.Service<
  Backup,
  {
    readonly exportZip: () => Effect.Effect<Uint8Array<ArrayBuffer>>;
    readonly importZip: (zipBytes: Uint8Array) => Effect.Effect<{ readonly restored: Record<string, number> }, InvalidBackup>;
  }
>()("@kiko/server/files/Backup") {}

const make = Effect.gen(function* () {
  const { sql, storage } = yield* DoStorage;

  const exportZip = Effect.fn("Backup.exportZip")(function* () {
    const entries = collectPortableEntries(sql, yield* Clock.currentTimeMillis);
    return yield* Effect.promise(() => zipEntries(entries));
  });

  const importZip = Effect.fn("Backup.importZip")(function* (zipBytes: Uint8Array) {
    const now = yield* Clock.currentTimeMillis;
    const entries = yield* Effect.tryPromise({
      try: () =>
        unzipFiltered(zipBytes, {
          acceptName: (name) => !name.endsWith("/"),
          maxTotalBytes: MAX_IMPORT_DECOMPRESSED_BYTES,
        }),
      catch: (cause) =>
        isZipLimitError(cause) ? invalidBackup("zip_too_large", cause.message) : invalidBackup("zip", messageOf(cause)),
    });
    const payload = yield* Effect.try({
      try: () => parseBackupEntries(entries, now),
      catch: (cause) => (isInvalidBackup(cause) ? cause : invalidBackup("payload", messageOf(cause))),
    });
    return { restored: storage.transactionSync(() => applyBackupRestore(sql, payload, now)) };
  });

  return Backup.of({ exportZip, importZip });
});

export const layer = Layer.effect(Backup, make);
