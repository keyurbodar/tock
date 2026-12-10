import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const DEFAULT_MAX_COMPRESSION_RATIO = 100;
const DEFAULT_RATIO_CHECK_MIN_BYTES = 1024 * 1024;
const MIN_ARCHIVE_DECOMPRESSED_CEILING = 64 * 1024 * 1024;
export const DEFAULT_MAX_ZIP_ENTRIES = 2000;

export class ZipLimitError extends Schema.TaggedError<
  ZipLimitError,
  { readonly brand: unique symbol }
>()("ZipLimitError", {
  code: Schema.Literals(["entry_too_large", "total_too_large", "compression_ratio_exceeded", "too_many_entries"]),
  detail: Schema.String,
  entryName: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.detail;
  }
}

export const isZipLimitError = Schema.is(ZipLimitError);

export interface UnzipFilteredOptions {
  readonly acceptName?: (name: string) => boolean;
  readonly maxEntryBytes?: number;
  readonly maxTotalBytes: number;
  readonly maxCompressionRatio?: number;
  readonly ratioCheckMinBytes?: number;
  readonly maxEntries?: number;
}

/** Encodes a record of archive paths to string/byte contents into a deflated ZIP buffer via Web CompressionStream. */
export async function zipEntries(
  entries: Readonly<Record<string, string | Uint8Array>>,
  opts?: { readonly method?: Zip.Method },
): Promise<Uint8Array<ArrayBuffer>> {
  const items = Object.entries(entries).map(([path, content]) =>
    Zip.file(path, content, opts?.method ? { method: opts.method } : undefined),
  );
  const chunks = await Effect.runPromise(
    Stream.fromIterable(items).pipe(
      Stream.pipeThroughChannel(Zip.encode()),
      Stream.runCollect,
    ),
  );
  return Bytes.concat(chunks);
}

/**
 * Streams and decompresses selected ZIP entries while enforcing per-entry limits,
 * total uncompressed byte caps, and compression-ratio zip-bomb guards incrementally
 * per chunk across both accepted AND skipped entries (aborting before oversized or
 * high-ratio deflated entries can exhaust Worker CPU/memory).
 */
export async function unzipFiltered(
  bytes: Uint8Array,
  opts: UnzipFilteredOptions,
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const acceptName = opts.acceptName ?? (() => true);
  const maxEntryBytes = opts.maxEntryBytes;
  const maxTotalBytes = opts.maxTotalBytes;
  const maxArchiveBytes = Math.max(maxTotalBytes * 4, MIN_ARCHIVE_DECOMPRESSED_CEILING);
  const maxRatio = opts.maxCompressionRatio ?? DEFAULT_MAX_COMPRESSION_RATIO;
  const ratioMinBytes = opts.ratioCheckMinBytes ?? DEFAULT_RATIO_CHECK_MIN_BYTES;
  const maxEntries = Math.max(1, Math.floor(opts.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES));
  const compressedArchiveBytes = Math.max(1, bytes.byteLength);

  const entries: Record<string, Uint8Array<ArrayBuffer>> = Object.create(null);
  let acceptedTotal = 0;
  let archiveTotal = 0;
  let entryCount = 0;

  const checkArchiveLimits = (totalDecompressed: number): ZipLimitError | null => {
    if (totalDecompressed > maxArchiveBytes) {
      return new ZipLimitError({
        code: "total_too_large",
        detail: "zip_total_size_exceeded",
      });
    }
    if (totalDecompressed > ratioMinBytes && totalDecompressed / compressedArchiveBytes > maxRatio) {
      return new ZipLimitError({
        code: "compression_ratio_exceeded",
        detail: "zip_compression_ratio_exceeded",
      });
    }
    return null;
  };

  const checkAcceptedLimits = (
    name: string,
    entryBytes: number,
    totalAccepted: number,
    totalArchive: number,
  ): ZipLimitError | null => {
    if (maxEntryBytes !== undefined && entryBytes > maxEntryBytes) {
      return new ZipLimitError({
        code: "entry_too_large",
        detail: `zip_entry_too_large:${name}`,
        entryName: name,
      });
    }
    if (totalAccepted > maxTotalBytes) {
      return new ZipLimitError({
        code: "total_too_large",
        detail: "zip_total_size_exceeded",
      });
    }
    return checkArchiveLimits(totalArchive);
  };

  const program = Stream.make(bytes).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.runForEach((entry) =>
      Effect.gen(function* () {
        entryCount += 1;
        if (entryCount > maxEntries) {
          return yield* new ZipLimitError({
            code: "too_many_entries",
            detail: `zip_too_many_entries_exceeds_${maxEntries}`,
          });
        }
        const name = entry.header.path;
        const accepted = acceptName(name);

        if (entry.header.size !== undefined) {
          const preErr = accepted
            ? checkAcceptedLimits(
                name,
                entry.header.size,
                acceptedTotal + entry.header.size,
                archiveTotal + entry.header.size,
              )
            : checkArchiveLimits(archiveTotal + entry.header.size);
          if (preErr) return yield* preErr;
        }

        if (!accepted) {
          // Drain skipped entries with ratio/size enforcement so unselected deflated zip bombs
          // cannot expand unchecked inside Zip.decode()'s advance() loop.
          yield* entry.body.pipe(
            Stream.runForEach((chunk) =>
              Effect.gen(function* () {
                archiveTotal += chunk.byteLength;
                const err = checkArchiveLimits(archiveTotal);
                if (err) return yield* err;
              }),
            ),
          );
          return;
        }

        const chunks: Uint8Array[] = [];
        let entrySize = 0;
        yield* entry.body.pipe(
          Stream.runForEach((chunk) =>
            Effect.gen(function* () {
              entrySize += chunk.byteLength;
              acceptedTotal += chunk.byteLength;
              archiveTotal += chunk.byteLength;
              const err = checkAcceptedLimits(name, entrySize, acceptedTotal, archiveTotal);
              if (err) return yield* err;
              chunks.push(chunk);
            }),
          ),
        );
        entries[name] = Bytes.concat(chunks);
      }),
    ),
  );

  const outcome = await Effect.runPromise(Effect.result(program));
  if (Result.isFailure(outcome)) {
    const err = outcome.failure;
    if (isZipLimitError(err)) throw err;
    throw new Error(Zip.isZipError(err) ? err.message : String(err));
  }
  return entries;
}
