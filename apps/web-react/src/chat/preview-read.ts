import { limits } from "~/lib/limits"

/** Reading a file for its preview (text, tables, archives), split from preview-kind so the type check stays in the first load and this only arrives with the lightbox. */

const ENCODINGS = ["utf-8", "gb18030"] as const

/** Text up to the preview cap, refusing binary and undecodable bytes, as t3code's decodeFilePreviewText. */
export function decodeText(bytes: Uint8Array): { text: string; truncated: boolean } {
  const cap = limits["preview-text-bytes"]
  const bounded = bytes.subarray(0, cap)
  if (bounded.some((byte) => byte === 0)) {
    throw new Error("This file contains binary data and cannot be shown as text.")
  }
  const truncated = bytes.length > bounded.length
  for (const encoding of ENCODINGS) {
    try {
      return {
        text: new TextDecoder(encoding, { fatal: true }).decode(bounded, { stream: truncated }),
        truncated,
      }
    } catch {
      // Try next encoding
    }
  }
  throw new Error("This file is not UTF-8 text. Open it in another app to view its contents.")
}

const FRONTMATTER =
  /^\uFEFF?---[ \t]*(?:\r\n|\r|\n)(?:[\s\S]*?(?:\r\n|\r|\n))??(?:---|\.\.\.)[ \t]*(?=\r\n|\r|\n|$)/

/** Blanks leading YAML frontmatter so the rendered view skips it instead of showing a rule and a setext heading. */
export const maskFrontmatter = (markdown: string): string =>
  markdown.replace(FRONTMATTER, (block) => block.replace(/[^\r\n]/g, " "))

function csvDelimiter(text: string): "," | ";" {
  const commas = [0, 0]
  const semicolons = [0, 0]
  let record = 0
  let second = false
  let quoted = false
  let fieldStart = true
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') continue
      if (text[i + 1] === '"') i++
      else quoted = false
    } else if (char === '"' && fieldStart) quoted = true
    else if (char === "\n" || char === "\r") {
      if (record === 1) break
      if (char === "\r" && text[i + 1] === "\n") i++
      record = 1
      fieldStart = true
      continue
    } else if (char === ",") commas[record]!++
    else if (char === ";") semicolons[record]!++
    second ||= record === 1
    fieldStart = char === "," || char === ";"
  }
  if (semicolons[0]! <= commas[0]!) return ","
  if (!second) return ";"
  const consistentCommas = commas[0]! > 0 && commas[1] === commas[0]
  return semicolons[1] === semicolons[0] && !consistentCommas ? ";" : ","
}

/** RFC 4180 rows with quoted fields, bounded in rows, columns and cell length (t3code parseDelimitedPreview). */
export function parseDelimited(text: string, delimiter: "," | "\t") {
  const { "table-rows": maxRows, "table-columns": maxColumns, "table-cell": maxCell } = limits
  const split = delimiter === "," ? csvDelimiter(text) : delimiter
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  let truncated = false
  let rowStart = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const endCell = () => {
    if (cell.length > maxCell) {
      cell = cell.slice(0, maxCell)
      truncated = true
    }
    if (row.length < maxColumns) row.push(cell)
    else truncated = true
    cell = ""
  }
  for (let i = rowStart; i < text.length; i++) {
    const char = text[i]!
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
        continue
      }
      if (quoted || cell === "") {
        quoted = !quoted
        continue
      }
    }
    if (!quoted && (char === split || char === "\n" || char === "\r")) {
      endCell()
      if (char !== split) {
        rows.push(row)
        row = []
        if (char === "\r" && text[i + 1] === "\n") i++
        rowStart = i + 1
        if (rows.length === maxRows) return { rows, truncated: truncated || i < text.length - 1 }
      }
    } else if (cell.length <= maxCell) cell += char
    else truncated = true
  }
  if (rowStart < text.length) {
    endCell()
    rows.push(row)
  }
  return { rows, truncated: truncated || quoted }
}

export interface ArchiveEntry {
  readonly path: string
  readonly size: number
  readonly directory: boolean
}

const tooMany = () => new Error("This archive has too many entries to list.")

/** Names and sizes from a zip's central directory, without inflating any entry. */
function zipEntries(bytes: Uint8Array): ArchiveEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error("This archive is damaged or not a zip file.")
  const count = view.getUint16(end + 10, true)
  if (count > limits["archive-entries"]) throw tooMany()
  let at = view.getUint32(end + 16, true)
  const names = new TextDecoder()
  const entries: ArchiveEntry[] = []
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) {
      throw new Error("This archive is damaged or not a zip file.")
    }
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const extra = view.getUint16(at + 30, true)
    const comment = view.getUint16(at + 32, true)
    const path = names.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    entries.push({ path, size, directory: path.endsWith("/") })
    at += 46 + nameLength + extra + comment
  }
  return entries
}

function tarEntries(bytes: Uint8Array): ArchiveEntry[] {
  const names = new TextDecoder()
  const field = (at: number, length: number) =>
    names.decode(bytes.subarray(at, at + length)).replace(/\0.*$/s, "")
  const entries: ArchiveEntry[] = []
  for (let at = 0; at + 512 <= bytes.length; ) {
    const name = field(at, 100)
    if (!name) break
    const prefix = field(at + 345, 155)
    const size = parseInt(field(at + 124, 12).trim() || "0", 8)
    const type = String.fromCharCode(bytes[at + 156]!)
    if (type !== "x" && type !== "g" && type !== "L") {
      entries.push({
        path: prefix ? `${prefix}/${name}` : name,
        size,
        directory: type === "5" || name.endsWith("/"),
      })
    }
    if (entries.length > limits["archive-entries"]) throw tooMany()
    at += 512 + Math.ceil(size / 512) * 512
  }
  return entries
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const cap = bytes.length * limits["archive-ratio"]
  const reader = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const next = await reader.read()
    if (next.done) break
    length += next.value.length
    if (length > cap) {
      void reader.cancel()
      throw new Error("This archive expands too far to preview safely.")
    }
    chunks.push(next.value)
  }
  const out = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

const field257 = (bytes: Uint8Array) =>
  bytes.length > 262 && new TextDecoder().decode(bytes.subarray(257, 262)) === "ustar"

/** The listing of a zip, jar, tar, tar.gz or gz file, as t3code's binary preview worker builds it. */
export async function archiveEntries(name: string, bytes: Uint8Array): Promise<ArchiveEntry[]> {
  const lower = name.toLowerCase()
  const entries =
    bytes[0] === 0x50 && bytes[1] === 0x4b
      ? zipEntries(bytes)
      : bytes[0] === 0x1f && bytes[1] === 0x8b
        ? await (async () => {
            const inner = await gunzip(bytes)
            if (/\.(tar\.gz|tgz)$/.test(lower) || field257(inner)) return tarEntries(inner)
            return [{ path: name.replace(/\.gz$/i, ""), size: inner.length, directory: false }]
          })()
        : tarEntries(bytes)
  if (!entries.length) throw new Error("This archive is empty.")
  return entries
}
