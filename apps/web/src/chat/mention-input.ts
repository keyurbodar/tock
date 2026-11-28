import type { EditorView } from "@tiptap/pm/view"

/** What the caret is typing after a trigger: @ helpers, people, files, apps; # channels, tasks; / skills and commands. */
export interface Trigger {
  readonly char: "@" | "#" | "/"
  readonly query: string
  readonly from: number
  readonly to: number
  /** The trigger opens its line, so / also offers the composer's commands. */
  readonly lineStart: boolean
}

export function triggerAt(view: EditorView): Trigger | null {
  const { selection } = view.state
  if (!selection.empty) return null
  const { $from } = selection
  if ($from.parent.type.spec.code) return null
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")
  const match = /(?:^|\s)([@#/])([^\s@#/\ufffc]{0,40})$/.exec(text)
  if (!match) return null
  const query = match[2]!
  return { char: match[1] as Trigger["char"], query, from: selection.from - query.length - 1, to: selection.from, lineStart: text.slice(0, text.length - query.length - 1).trim() === "" }
}

const URL_TYPED = /(?:^|\s)((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s\ufffc]*)?)\s$/i

/** A URL followed by a space becomes a link token (with https:// added when it was typed bare). */
export function linkTyped(view: EditorView): boolean {
  const { selection } = view.state
  if (!selection.empty) return false
  const { $from } = selection
  if ($from.parent.type.spec.code || $from.marks().some((mark) => mark.type.name === "code")) return false
  const text = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc")
  const match = URL_TYPED.exec(text)
  if (!match) return false
  const typed = match[1]!.replace(/[.,;:!?)'"]+$/, "")
  const href = linkHref(typed)
  if (!href) return false
  const end = selection.from - 1 - (match[1]!.length - typed.length)
  const start = end - typed.length
  const node = view.state.schema.nodes.mention!.create({ kind: "link", value: href, label: "" })
  view.dispatch(view.state.tr.replaceWith(start, end, node))
  return true
}

/** The address a typed or pasted URL points at, or null when it is not a web address. */
export function linkHref(typed: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`)
    return url.protocol === "http:" || url.protocol === "https:" ? url.href.replace(/\/$/, url.pathname === "/" && !typed.endsWith("/") ? "" : "/") : null
  } catch {
    return null
  }
}
