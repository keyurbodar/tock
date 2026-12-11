import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DoSessions } from "../platform/DoSessions.js";
import { DoStorage } from "../platform/DoStorage.js";
import { collectPortableEntries } from "./backup-export.js";
import { applyBackupRestore, parseBackupEntries } from "./backup-import.js";
import { InvalidBackup, invalidBackup } from "./backup-shared.js";
import { isZipLimitError, unzipFiltered, zipEntries } from "./zip.js";

const MAX_IMPORT_DECOMPRESSED_BYTES = 50 * 1024 * 1024;
const isInvalidBackup = Schema.is(InvalidBackup);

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
  const sessions = yield* DoSessions;

  const exportZip = Effect.fn("Backup.exportZip")(function* () {
    const { entries, skipped } = collectPortableEntries(sql, yield* Clock.currentTimeMillis);
    if (skipped.length > 0) {
      yield* sessions.notifyOwner(
        `Backup left out ${skipped.length} unreadable ${skipped.length === 1 ? "row" : "rows"}`,
        `manifest.json in the backup lists them: ${skipped.map((row) => `${row.table} ${row.key}`).join(", ")}.`,
      );
    }
    return yield* zipEntries(entries);
  });

  const importZip = Effect.fn("Backup.importZip")(function* (zipBytes: Uint8Array) {
    const now = yield* Clock.currentTimeMillis;
    const entries = yield* unzipFiltered(zipBytes, {
      acceptName: (name) => !name.endsWith("/"),
      maxTotalBytes: MAX_IMPORT_DECOMPRESSED_BYTES,
    }).pipe(
      Effect.mapError((cause) =>
        isZipLimitError(cause) ? invalidBackup("zip_too_large", cause.message) : invalidBackup("zip", cause.message),
      ),
    );
    const payload = yield* Effect.sync(() => parseBackupEntries(entries, now)).pipe(
      Effect.catchDefect((defect) => (isInvalidBackup(defect) ? Effect.fail(defect) : Effect.die(defect))),
    );
    return { restored: storage.transactionSync(() => applyBackupRestore(sql, payload, now)) };
  });

  return Backup.of({ exportZip, importZip });
});

export const layer = Layer.effect(Backup, make);
