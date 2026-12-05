export type AssistantSegment =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "openui"; readonly code: string; readonly open: boolean }

const OPENUI_LANG_PREFIX = /^`{3,}[ \t]*(?:o(?:p(?:e(?:n(?:u(?:i(?:-(?:l(?:a(?:n(?:g)?)?)?)?)?)?)?)?)?)?)?$/i

/**
 * Ported from anomalyco/opencode (`packages/patchmark/src/stream.ts`):
 * Holds a bare trailing markdown opener (`#`, `-`, `*`, `+`, `>`, ```` ``` ````, ```` ```open... ````, `1.`, `$$`)
 * until its first content character or newline arrives so headings, lists, and OpenUI fences never flash raw text
 * or mount the wrong component for a frame during token-by-token streaming.
 */
export function splitPendingMarker(text: string): { readonly visible: string; readonly held: string } {
  const lastNl = text.lastIndexOf("\n")
  const lineStart = lastNl + 1
  const tailLine = text.slice(lineStart).replace(/\r$/, "")
  const trimmed = tailLine.trim()
  if (!trimmed) return { visible: text, held: "" }

  // Hold incomplete ``` or ```openui / ```openui-lang fence opener lines (even when indented) until newline lands.
  if (OPENUI_LANG_PREFIX.test(trimmed)) {
    return { visible: text.slice(0, lineStart), held: tailLine }
  }

  if (tailLine.length > 16) return { visible: text, held: "" }

  const first = trimmed.charCodeAt(0)
  if (
    first === 0x23 /* # */ ||
    first === 0x60 /* ` */ ||
    first === 0x7e /* ~ */ ||
    first === 0x2d /* - */ ||
    first === 0x2a /* * */ ||
    first === 0x5f /* _ */ ||
    first === 0x24 /* $ */ ||
    first === 0x3d /* = */
  ) {
    let allSame = true
    for (let i = 1; i < trimmed.length; i++) {
      if (trimmed.charCodeAt(i) !== first) {
        allSame = false
        break
      }
    }
    if (allSame) {
      const maxHold = first === 0x23 ? 6 : first === 0x60 || first === 0x7e ? 3 : 2
      if (trimmed.length <= maxHold) return { visible: text.slice(0, lineStart), held: tailLine }
    }
  }

  if (trimmed === "+" || trimmed === "•" || trimmed === ">" || trimmed === "\\[") {
    return { visible: text.slice(0, lineStart), held: tailLine }
  }

  let digits = 0
  while (digits < trimmed.length && trimmed.charCodeAt(digits) >= 0x30 && trimmed.charCodeAt(digits) <= 0x39) digits++
  if (digits > 0) {
    const rest = trimmed.slice(digits)
    if (rest === "" || rest === "." || rest === ")") return { visible: text.slice(0, lineStart), held: tailLine }
  }

  return { visible: text, held: "" }
}

const OPENUI_FENCE_OPEN = /^[ \t]*(`{3,})[ \t]*(openui(?:-lang)?)[ \t]*$/i
const ANY_FENCE_OPEN = /^[ \t]*(`{3,}|~{3,})[^`~]*$/

/**
 * Splits an assistant message into top-level prose segments (rendered inside `.tk-bubble-agent` + `.chat-markdown`)
 * and frameless `openui` visual segments (rendered outside both `.tk-bubble-agent` and `.chat-markdown` so
 * prose always keeps its agent bubble and OpenUI tables/cards never suffer `.chat-markdown` CSS bleed).
 */
export function splitOpenUISegments(raw: string, streaming: boolean): readonly AssistantSegment[] {
  if (!raw) return []

  const lines = raw.split(/\r?\n/)
  const segments: AssistantSegment[] = []
  let proseLines: string[] = []
  let inOtherFence: { readonly char: string; readonly len: number } | null = null
  let inOpenUI: { readonly len: number; readonly lines: string[] } | null = null

  const flushProse = (trimTrailingMarker: boolean) => {
    let joined = proseLines.join("\n")
    proseLines = []
    if (trimTrailingMarker) {
      joined = splitPendingMarker(joined).visible
    }
    const trimmed = joined.trim()
    if (trimmed) segments.push({ kind: "prose", text: trimmed })
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const isLast = i === lines.length - 1

    if (inOpenUI) {
      const closeRe = new RegExp(`^[ \\t]*\`{${inOpenUI.len},}[ \\t]*$`)
      if (closeRe.test(line)) {
        segments.push({ kind: "openui", code: inOpenUI.lines.join("\n"), open: false })
        inOpenUI = null
      } else if (streaming && isLast && /^[ \t]*`+[ \t]*$/.test(line)) {
        // Hold partial closing fence ticks while streaming so the OpenUI parser never sees stray backticks.
        continue
      } else {
        inOpenUI.lines.push(line)
      }
      continue
    }

    if (inOtherFence) {
      proseLines.push(line)
      const closeRe = new RegExp(`^[ \\t]*${inOtherFence.char}{${inOtherFence.len},}[ \\t]*$`)
      if (closeRe.test(line)) inOtherFence = null
      continue
    }

    // While streaming, if the final line is an incomplete ```openui opener without a trailing newline, hold it cleanly.
    if (streaming && isLast && OPENUI_LANG_PREFIX.test(line.trim())) {
      continue
    }

    const openMatch = OPENUI_FENCE_OPEN.exec(line)
    if (openMatch && (!streaming || !isLast)) {
      flushProse(false)
      inOpenUI = { len: openMatch[1]!.length, lines: [] }
      continue
    }

    const otherMatch = ANY_FENCE_OPEN.exec(line)
    if (otherMatch && !openMatch) {
      const marker = otherMatch[1]!
      inOtherFence = { char: marker[0]!, len: marker.length }
    }

    proseLines.push(line)
  }

  if (inOpenUI) {
    segments.push({ kind: "openui", code: inOpenUI.lines.join("\n"), open: streaming })
  }
  flushProse(streaming && inOtherFence === null)

  return segments
}
