/**
 * t3code's attachment labels, verbatim apart from i18n (gt-react's msg() becomes the English string):
 * - formatAttachmentSize: t3code:packages/client-runtime/src/state/attachments.ts:212-232
 * - middleTruncateAttachmentName: t3code:apps/web/src/components/composerInlineChip.ts:3-13
 * - formatAttachmentUploadProgress: t3code:apps/web/src/lib/attachmentUploadState.ts
 */
import { wholeUploadPercent } from "../uploadProgress"

const megabyteFormats = new Map<string | undefined, Intl.NumberFormat>()

/** `locale` is the app's formatting locale; `undefined` follows the host's, like `Intl`. */
export function formatAttachmentSize(sizeBytes: number, locale?: string): string {
  if (sizeBytes === 0) return "0 bytes"
  const kilobytes = Math.max(1, Math.ceil(sizeBytes / 1024))
  // Pick the unit after rounding, so 1023.5 KB reads "1.0 MB", not "1024 KB".
  if (kilobytes < 1024) return `${kilobytes} KB`
  let format = megabyteFormats.get(locale)
  if (!format) {
    format = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })
    megabyteFormats.set(locale, format)
  }
  return `${format.format(sizeBytes / (1024 * 1024))} MB`
}

export function middleTruncateAttachmentName(name: string, maxCharacters = 36): string {
  const characters = Array.from(name)
  if (characters.length <= maxCharacters) return name
  if (maxCharacters <= 0) return ""
  if (maxCharacters === 1) return "…"
  const available = maxCharacters - 1
  const suffixLength = Math.min(available - 1, available >= 18 ? 14 : Math.ceil(available / 2))
  const prefixLength = available - suffixLength
  const suffix = suffixLength === 0 ? "" : characters.slice(-suffixLength).join("")
  return `${characters.slice(0, prefixLength).join("")}…${suffix}`
}

export function formatAttachmentUploadProgress(progress: number): string {
  return `${wholeUploadPercent(progress)}%`
}
