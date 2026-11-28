/**
 * Mentions on the wire, t3code-style: a chip is plain text in the message, so drafts, edits, undo, copy, paste and
 * search keep working. The editor turns this text back into chips and the server reads the same grammar.
 *
 *   @helper:toast   @person:riley   @file:<id>/<name>   @folder:apps/web   @app:github   @date:2026-12-04T09:00
 *   #channel:<chat id>   #task:<id>   /schedule
 *
 * A value with whitespace or a quote is quoted: @file:"<id>/March numbers.pdf". A mention ends at whitespace, the end
 * of the text, or trailing punctuation (which stays text).
 */
export const MENTION_KINDS = ["helper", "person", "file", "folder", "app", "date", "channel", "task", "skill"] as const
export type MentionKind = (typeof MENTION_KINDS)[number]

export const SIGIL: Record<MentionKind, "@" | "#" | "/"> = { helper: "@", person: "@", file: "@", folder: "@", app: "@", date: "@", channel: "#", task: "#", skill: "/" }

export interface Mention {
  readonly kind: MentionKind
  readonly value: string
  /** Offsets of the mention's source in the text. */
  readonly start: number
  readonly end: number
}

const SKILL_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/
const SOURCE = /(^|[\s(])(?:([@#])(helper|person|file|folder|app|date|channel|task):(?:"((?:\\.|[^"\\\n])*)"|([^\s"]+))|\/([a-z0-9][a-z0-9_-]{0,63})(?![\w/.-]))/g
const TRAILING = /[.,;:!?)\]]+$/

/** The text a mention is sent as. */
export function formatMention(kind: MentionKind, value: string): string {
  if (kind === "skill") return `/${value}`
  const quoted = /[\s"\\]/.test(value) || value === "" ? `"${value.replace(/["\\]/g, (c) => `\\${c}`)}"` : value
  return `${SIGIL[kind]}${kind}:${quoted}`
}

/** Every mention in a text, in order. A sigil that does not match its kind (#file:…) is left as text. */
export function parseMentions(text: string): Mention[] {
  const out: Mention[] = []
  for (const match of text.matchAll(SOURCE)) {
    const lead = match[1]!.length
    const start = match.index + lead
    if (match[6] !== undefined) {
      if (!SKILL_NAME.test(match[6])) continue
      out.push({ kind: "skill", value: match[6], start, end: start + 1 + match[6].length })
      continue
    }
    const kind = match[3] as MentionKind
    if (SIGIL[kind] !== match[2]) continue
    if (match[4] !== undefined) {
      out.push({ kind, value: match[4].replace(/\\(.)/g, "$1"), start, end: match.index + match[0].length })
      continue
    }
    const raw = match[5]!
    const trail = TRAILING.exec(raw)?.[0].length ?? 0
    const value = raw.slice(0, raw.length - trail)
    if (!value) continue
    out.push({ kind, value, start, end: match.index + match[0].length - trail })
  }
  return out
}

/** A text split into plain runs and mentions, for renderers. */
export function splitMentions(text: string): (string | Mention)[] {
  const parts: (string | Mention)[] = []
  let at = 0
  for (const mention of parseMentions(text)) {
    if (mention.start > at) parts.push(text.slice(at, mention.start))
    parts.push(mention)
    at = mention.end
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

/** A file mention's value is "<file id>/<name>". */
export function fileParts(value: string): { id: string; name: string } {
  const slash = value.indexOf("/")
  return slash < 0 ? { id: value, name: value } : { id: value.slice(0, slash), name: value.slice(slash + 1) }
}
