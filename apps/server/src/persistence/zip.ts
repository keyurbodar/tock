import * as Schema from "effect/Schema";
import { unzipSync, type Unzipped } from "fflate";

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

/**
 * Decompresses selected ZIP entries while guarding against oversized entries,
 * excessive total uncompressed payloads, and high-ratio zip bombs (both pre-
 * decompression via ZIP headers and post-decompression via actual byte lengths).
 */
export function unzipFiltered(bytes: Uint8Array, opts: UnzipFilteredOptions): Unzipped {
  const acceptName = opts.acceptName ?? (() => true);
  const maxEntryBytes = opts.maxEntryBytes;
  const maxTotalBytes = opts.maxTotalBytes;
  const maxRatio = opts.maxCompressionRatio ?? DEFAULT_MAX_COMPRESSION_RATIO;
  const ratioMinBytes = opts.ratioCheckMinBytes ?? DEFAULT_RATIO_CHECK_MIN_BYTES;
  const compressedArchiveBytes = Math.max(1, bytes.byteLength);

  let declaredTotal = 0;
  let violation: ZipLimitError | null = null;

  const entries = unzipSync(bytes, {
    filter: (file) => {
      if (violation !== null || !acceptName(file.name)) return false;
      const declaredSize = file.originalSize;
      if (maxEntryBytes !== undefined && declaredSize > maxEntryBytes) {
        violation = new ZipLimitError({
          code: "entry_too_large",
          detail: `zip_entry_too_large:${file.name}`,
          entryName: file.name,
        });
        return false;
      }
      if (declaredTotal + declaredSize > maxTotalBytes) {
        violation = new ZipLimitError({
          code: "total_too_large",
          detail: "zip_total_size_exceeded",
        });
        return false;
      }
      const compressedEntryBytes = Math.max(1, file.size);
      if (declaredSize > ratioMinBytes && declaredSize / compressedEntryBytes > maxRatio) {
        violation = new ZipLimitError({
          code: "compression_ratio_exceeded",
          detail: `zip_compression_ratio_exceeded:${file.name}`,
          entryName: file.name,
        });
        return false;
      }
      declaredTotal += declaredSize;
      if (declaredTotal > ratioMinBytes && declaredTotal / compressedArchiveBytes > maxRatio) {
        violation = new ZipLimitError({
          code: "compression_ratio_exceeded",
          detail: "zip_compression_ratio_exceeded",
        });
        return false;
      }
      return true;
    },
  });

  if (violation !== null) {
    throw violation;
  }

  let actualTotal = 0;
  for (const [name, entryBytes] of Object.entries(entries)) {
    const size = entryBytes.byteLength;
    if (maxEntryBytes !== undefined && size > maxEntryBytes) {
      throw new ZipLimitError({
        code: "entry_too_large",
        detail: `zip_entry_too_large:${name}`,
        entryName: name,
      });
    }
    actualTotal += size;
    if (actualTotal > maxTotalBytes) {
      throw new ZipLimitError({
        code: "total_too_large",
        detail: "zip_total_size_exceeded",
      });
    }
  }
  if (actualTotal > ratioMinBytes && actualTotal / compressedArchiveBytes > maxRatio) {
    throw new ZipLimitError({
      code: "compression_ratio_exceeded",
      detail: "zip_compression_ratio_exceeded",
    });
  }

  return entries;
}
