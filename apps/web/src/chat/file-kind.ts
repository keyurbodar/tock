import type { IconName } from "~/components/ui/icon"
import { tokens } from "@tock/tokens"
import { isImage } from "./attachments"

/** The tint an attachment card or tray tile takes from its type (color.chip in tokens.json). */
export type FileTint = keyof typeof tokens.color.chip

const documents: readonly { test: RegExp; kind: FileTint; icon: IconName }[] = [
  { test: /\.pdf$/i, kind: "pdf", icon: "file-pdf" },
  { test: /\.(docx?|rtf|odt|pages)$/i, kind: "word", icon: "file-doc" },
  { test: /\.(xlsx?|csv|tsv|ods|numbers)$/i, kind: "sheet", icon: "file-xls" },
  { test: /\.(pptx?|odp|key)$/i, kind: "slides", icon: "file-ppt" },
  { test: /\.(zip|tar|gz|tgz|rar|7z)$/i, kind: "archive", icon: "file-zip" },
  { test: /\.(m?[jt]sx?|json|py|rs|go|css|html?|sh|ya?ml|toml|sql|md)$/i, kind: "code", icon: "file-code" },
  { test: /\.(mp3|wav|m4a|flac|ogg)$/i, kind: "file", icon: "file-audio" },
  { test: /\.(mp4|mov|webm|mkv)$/i, kind: "file", icon: "file-video" },
]

/** An attachment's tint and glyph, from its name. */
export function fileKind(name: string): { kind: FileTint; icon: IconName } {
  if (isImage(name)) return { kind: "image", icon: "image" }
  return documents.find((entry) => entry.test.test(name)) ?? { kind: "file", icon: "file-text" }
}
