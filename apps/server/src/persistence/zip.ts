import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const DEFAULT_MAX_COMPRESSION_RATIO = 100;
const DEFAULT_RATIO_CHECK_MIN_BYTES = 1024 * 1024;

export type ZipLimitCode = "entry_too_large" | "total_too_large" | "compression_ratio_exceeded";

export class ZipLimitError extends Schema.TaggedError<
  ZipLimitError,
  { readonly brand: unique symbol }
>()("ZipLimitError", {
  code: Schema.Literals(["entry_too_large", "total_too_large", "compression_ratio_exceeded"]),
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
 * per chunk (aborting before oversized entries can exhaust Worker memory).
 */
export async function unzipFiltered(
  bytes: Uint8Array,
  opts: UnzipFilteredOptions,
): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  const acceptName = opts.acceptName ?? (() => true);
  const maxEntryBytes = opts.maxEntryBytes;
  const maxTotalBytes = opts.maxTotalBytes;
  const maxRatio = opts.maxCompressionRatio ?? DEFAULT_MAX_COMPRESSION_RATIO;
  const ratioMinBytes = opts.ratioCheckMinBytes ?? DEFAULT_RATIO_CHECK_MIN_BYTES;
  const compressedArchiveBytes = Math.max(1, bytes.byteLength);

  const entries: Record<string, Uint8Array<ArrayBuffer>> = {};
  let actualTotal = 0;

  const checkLimits = (
    name: string,
    entryBytes: number,
    totalBytes: number,
  ): ZipLimitError | null => {
    if (maxEntryBytes !== undefined && entryBytes > maxEntryBytes) {
      return new ZipLimitError({
        code: "entry_too_large",
        detail: `zip_entry_too_large:${name}`,
        entryName: name,
      });
    }
    if (totalBytes > maxTotalBytes) {
      return new ZipLimitError({
        code: "total_too_large",
        detail: "zip_total_size_exceeded",
      });
    }
    if (totalBytes > ratioMinBytes && totalBytes / compressedArchiveBytes > maxRatio) {
      return new ZipLimitError({
        code: "compression_ratio_exceeded",
        detail: "zip_compression_ratio_exceeded",
      });
    }
    return null;
  };

  const program = Stream.make(bytes).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.runForEach((entry) =>
      Effect.gen(function* () {
        const name = entry.header.path;
        if (!acceptName(name)) return;

        if (entry.header.size !== undefined) {
          const preErr = checkLimits(name, entry.header.size, actualTotal + entry.header.size);
          if (preErr) return yield* preErr;
        }

        const chunks: Uint8Array[] = [];
        let entrySize = 0;
        yield* entry.body.pipe(
          Stream.runForEach((chunk) =>
            Effect.gen(function* () {
              entrySize += chunk.byteLength;
              actualTotal += chunk.byteLength;
              const err = checkLimits(name, entrySize, actualTotal);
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
