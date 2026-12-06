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

// A backtick fence's info string cannot contain a backtick, so "```a``` is inline" is a code span.
const BLOCK_FENCE = /^ {0,3}(`{3,}(?![^`\n]*`)|~{3,})/
// After a blank line these still continue the previous block: a list item or indented content.
const BLOCK_CONTINUATION = /^(?:[ \t]|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$))/
// Claude insight fences render as one callout, so they stay in one block until the closing rule.
const INSIGHT_OPEN = /^( {0,3})(`?)★ Insight[ \t]+─{3,}\2[ \t]*$/u
const INSIGHT_CLOSE = /^( {0,3})(`?)─{3,}\2[ \t]*$/u
// A line still arriving that can no longer turn into a list marker or indented content: it already starts a new block.
const UNDECIDED_LINE = /^(?:[ \t]|[-*+](?:[ \t]|$)|\d{1,9}(?:[.)](?:[ \t]|$)|$))/
// Raw HTML and container directives hold their block open across blank lines until they close.
const HTML_OPEN = /^ {0,3}<([A-Za-z][\w-]*)(?=[\s>/]|$)/
const HTML_VOID = new Set(["br", "hr", "img", "input", "wbr", "source", "track", "col", "area"])
const DIRECTIVE = /^ {0,3}:::(.*)$/

export interface IncrementalBlockSplitter {
  /** The text as its sealed blocks followed by the open one. Sealed blocks never change, merge or split again. */
  readonly push: (text: string) => readonly string[]
  /** Counts the times the text stopped extending what was sealed, so the sealed blocks started over. */
  readonly generation: () => number
}

/**
 * Splits streamed markdown into top-level blocks and seals each one when the first full line of the next arrives, so a
 * streamed delta reparses only the open block. Unlike splitMarkdownBlocks it never gives up on the whole text: a sealed
 * block stays sealed whatever arrives after it (a heading with inline formatting, a repeated slug, a link definition).
 */
export function createIncrementalBlockSplitter(): IncrementalBlockSplitter {
  let sealed: string[] = []
  let sealedSource = ""
  let generation = 0
  // An indented fence that a later line may have ended with its list item cannot be tracked, so sealing stops there.
  let frozen = false
  return {
    generation: () => generation,
    push(text) {
      if (!text.startsWith(sealedSource)) {
        sealed = []
        sealedSource = ""
        frozen = false
        generation++
      }
      const tail = text.slice(sealedSource.length)
      if (frozen) return [...sealed, tail]
      const lines = tail.split("\n")
      let blockStart = 0
      let lineStart = 0
      let fence: string | null = null
      let fenceIndent = 0
      let insightIndent: string | null = null
      let html = null as { tag: string; depth: number } | null
      let directives = 0
      let afterBlankLine = false
      for (let index = 0; index < lines.length; index++) {
        const line = lines[index]!
        if (index === lines.length - 1) {
          // The last piece has no newline yet. It seals the block before it once it can only be the start of a new one.
          const open = fence !== null || insightIndent !== null || html !== null || directives > 0
          if (afterBlankLine && !open && line !== "" && lineStart > blockStart && !UNDECIDED_LINE.test(line)) {
            sealed.push(tail.slice(blockStart, lineStart))
            blockStart = lineStart
          }
          break
        }
        const opener = BLOCK_FENCE.exec(line)?.[1]
        if (fence !== null) {
          if (/\S/.test(line.slice(0, fenceIndent))) {
            frozen = true
            break
          }
          if (opener && opener[0] === fence[0] && opener.length >= fence.length && line.trim() === opener) fence = null
        } else if (insightIndent !== null && INSIGHT_CLOSE.exec(line)?.[1] === insightIndent) {
          insightIndent = null
          afterBlankLine = false
        } else if (line.trim() === "") {
          afterBlankLine = true
        } else {
          const open = insightIndent !== null || html !== null || directives > 0
          if (afterBlankLine && !open && lineStart > blockStart && !BLOCK_CONTINUATION.test(line)) {
            sealed.push(tail.slice(blockStart, lineStart))
            blockStart = lineStart
          }
          afterBlankLine = false
          if (insightIndent === null) insightIndent = INSIGHT_OPEN.exec(line)?.[1] ?? null
          fence = opener ?? null
          if (opener) fenceIndent = line.indexOf(opener)
          else {
            const tag: string | undefined = html?.tag ?? HTML_OPEN.exec(line)?.[1]?.toLowerCase()
            if (tag && !HTML_VOID.has(tag)) {
              const opens = line.match(new RegExp(`<${tag}(?=[\\s>/]|$)(?![^>]*/>)`, "gi"))?.length ?? 0
              const closes = line.match(new RegExp(`</${tag}\\s*>`, "gi"))?.length ?? 0
              const depth: number = (html?.depth ?? 0) + opens - closes
              html = depth > 0 ? { tag, depth } : null
            }
            const directive = DIRECTIVE.exec(line)?.[1]
            if (directive !== undefined) directives = directive.trim() === "" ? Math.max(0, directives - 1) : directives + 1
          }
        }
        lineStart += line.length + 1
      }
      sealedSource += tail.slice(0, blockStart)
      return [...sealed, tail.slice(blockStart)]
    },
  }
}

/** How many characters each of the four fog slots holds, and the whole fog zone behind the reveal front. */
export const FOG_SLICE = 6
export const FOG_SPAN = FOG_SLICE * 4
const PLAYOUT_LAG_MS = 240
const PLAYOUT_MIN_CPS = 45
const PLAYOUT_MAX_CPS = 2200
/** After the stream ends the backlog is out within END_DRAIN_MS and the fog is gone END_RESOLVE_MS later: 280ms in all. */
const END_DRAIN_MS = 200
const END_RESOLVE_MS = 80
/** A stream that pauses mid-reply keeps its fog this long, then clears it over IDLE_RESOLVE_MS. */
const IDLE_GRACE_MS = 150
const IDLE_RESOLVE_MS = 240
const REDUCED_RESOLVE_MS = 180

/**
 * Where a streamed reply's reveal stands, in characters of rendered text. Text before `tail` is settled, text from
 * `tail` to `front` is the fog zone, and text after `front` is not shown yet. `fog` is the zone's strength: 1 while
 * text is arriving, falling to 0 while the zone clears, after which `tail` joins `front`.
 */
export interface PlayoutState {
  readonly front: number
  readonly tail: number
  readonly fog: number
  readonly resolving: boolean
  readonly stalledMs: number
  readonly endedMs: number
}

export const playoutAt = (offset: number): PlayoutState => ({ front: offset, tail: offset, fog: 1, resolving: false, stalledMs: 0, endedMs: 0 })

export const playoutDone = (state: PlayoutState, total: number) => state.front >= total && state.tail >= state.front

/**
 * One frame of the playout buffer between the received text and the revealed text. The front runs at the speed that
 * would empty the backlog in 240ms, within 45 to 2200 characters a second, so a fast model reads fast and a slow one
 * stays fluid. Both edges only move forward: revealed text never fogs again, and the front waits while a paused
 * stream's fog clears instead of jumping when the next text lands. Reduced motion shows each received chunk at once.
 */
export function stepPlayout(state: PlayoutState, input: { readonly total: number; readonly ended: boolean; readonly reduced: boolean }, dtMs: number): PlayoutState {
  const total = input.total
  let front = Math.min(state.front, total)
  let tail = Math.min(state.tail, front)
  let { fog, resolving, stalledMs, endedMs } = state
  if (resolving) {
    fog -= dtMs / (input.reduced ? REDUCED_RESOLVE_MS : input.ended ? END_RESOLVE_MS : IDLE_RESOLVE_MS)
    if (fog <= 1e-6) {
      tail = front
      fog = 1
      resolving = false
      stalledMs = 0
    }
  } else if (front < total) {
    if (input.reduced) {
      front = total
      resolving = true
    } else {
      const backlog = total - front
      let advance = (Math.min(PLAYOUT_MAX_CPS, Math.max(PLAYOUT_MIN_CPS, (backlog * 1000) / PLAYOUT_LAG_MS)) * dtMs) / 1000
      if (input.ended) {
        advance = Math.max(advance, (backlog * dtMs) / Math.max(dtMs, END_DRAIN_MS - endedMs))
        endedMs += dtMs
      }
      front = Math.min(total, front + advance)
      tail = Math.max(tail, front - FOG_SPAN)
      stalledMs = 0
      if (input.ended && front >= total) resolving = true
    }
  } else if (tail < front) {
    stalledMs += dtMs
    if (input.ended || stalledMs >= IDLE_GRACE_MS) resolving = true
  }
  // A reply with text never shows an empty bubble: its first character is out with the frame that brings it.
  if (total >= 1 && front < 1) front = 1
  return { front, tail, fog, resolving, stalledMs, endedMs }
}

const joinsPrevious = (code: number) => (code >= 0xdc00 && code <= 0xdfff) || code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f) || (code >= 0x0300 && code <= 0x036f)

/** The nearest cut at or before `index` that does not split a surrogate pair, a combining mark or an emoji sequence. */
function graphemeCut(value: string, index: number) {
  let at = index
  while (at > 0 && at < value.length && (joinsPrevious(value.charCodeAt(at)) || value.charCodeAt(at - 1) === 0x200d)) at--
  return at
}

export interface FogSlices {
  /** The leaf's settled text, drawn as plain text. */
  readonly prefix: string
  /** The leaf's share of the four fog slots, from the one nearest the settled text to the one at the front. */
  readonly slots: readonly [string, string, string, string]
}

/** One text leaf's settled prefix and its share of the fog slots. `start` is the leaf's offset in the reply's text. */
export function fogSlices(value: string, start: number, front: number, tail: number): FogSlices {
  const edge = Math.floor(front)
  const local = (offset: number) => graphemeCut(value, Math.min(value.length, Math.max(0, Math.floor(offset) - start)))
  const end = local(edge)
  const clearEnd = Math.min(local(tail), end)
  const cut = (slot: number) => Math.min(end, Math.max(clearEnd, local(edge - (4 - slot) * FOG_SLICE)))
  const edges = [clearEnd, cut(1), cut(2), cut(3), end]
  return { prefix: value.slice(0, clearEnd), slots: [value.slice(edges[0], edges[1]), value.slice(edges[1], edges[2]), value.slice(edges[2], edges[3]), value.slice(edges[3], edges[4])] }
}

/**
 * Bubbles that may pop in, by canonical key (a send's operationId, a reply's stream key). Only a live event arms a key:
 * a transcript that loads from the cache, a snapshot or a reload arms nothing, so nothing there pops. A key pops once;
 * the consumed keys are a bounded LRU, so a commit, a recycled row or a chat switch never plays it again.
 */
export function createBubbleArrivalRegistry(limit = 1000) {
  const armed = new Set<string>()
  const consumed = new Set<string>()
  const touch = (set: Set<string>, key: string) => {
    set.delete(key)
    set.add(key)
    if (set.size > limit) set.delete(set.values().next().value!)
  }
  return {
    /** A live arrival: the bubble for this key may pop once. */
    arm: (key: string) => void (consumed.has(key) || touch(armed, key)),
    /** True exactly once for an armed key; `still` (the shell is holding still) spends the pop without playing it. */
    claim(key: string, still = false) {
      if (!armed.delete(key)) return false
      touch(consumed, key)
      return !still
    },
    /** Marks a key as shown without a pop: what was already on screen when the transcript loaded. */
    consume: (key: string) => void (armed.delete(key), touch(consumed, key)),
    consumed: (key: string) => consumed.has(key),
    size: () => consumed.size,
  }
}

export type BubbleArrivalRegistry = ReturnType<typeof createBubbleArrivalRegistry>
/** One registry for the app: a bubble's pop is spent wherever its row mounts next. */
export const bubbleArrivals = createBubbleArrivalRegistry()
