import type { EditorView } from "@tiptap/pm/view"
import type { Transaction } from "@tiptap/pm/state"
import type { Node as ProseNode } from "@tiptap/pm/model"
import type { SuggestEditor as TextEditorAdapter, SuggestEditorChange as EditorChange } from "~/components/ui/suggest"

/** The characters that open the composer's suggestions: @ helpers, files, apps; # channels; / skills and commands. */
export type TriggerChar = "@" | "#" | "/"

/**
 * How each trigger matches. A file path after @ may hold slashes (`@src/chat/composer.tsx`), so a slash inside an @
 * query belongs to that query instead of opening the / menu; # and / queries stop at a slash.
 */
export const TRIGGER_RULES: readonly { readonly char: TriggerChar; readonly pattern: RegExp; readonly maxLength: number }[] = [
  { char: "@", pattern: /[^\s@#\ufffc]/u, maxLength: 80 },
  { char: "#", pattern: /[^\s@#/\ufffc]/u, maxLength: 40 },
  { char: "/", pattern: /[^\s@#/\ufffc]/u, maxLength: 40 },
]

/** Whether only whitespace sits between the start of the caret's line and `pos`, so / also offers the composer's commands. */
export function opensLine(view: EditorView, pos: number): boolean {
  const $pos = view.state.doc.resolve(Math.min(pos, view.state.doc.content.size))
  return $pos.parent.textBetween(0, $pos.parentOffset, undefined, "\ufffc").trim() === ""
}

/** The mention chip a chosen suggestion inserts, carried in a ui-sdk token's data. */
export interface MentionToken {
  readonly kind: string
  readonly value: string
  readonly label: string
}

/** Marks a transaction the program made (a restored draft, a recalled prompt), so it never opens the suggestions. */
export const PROGRAM_EDIT = "tock:program-edit"

/**
 * The composer's editor as ui-sdk's TextEditorAdapter, so TriggerMenu reads and writes ProseMirror. Offsets are document
 * positions: inside one text block they count characters, and a chip (an atom) counts as one, read as U+FFFC.
 */
export function editorAdapter(view: EditorView): EditorAdapter {
  const listeners = new Set<(change: EditorChange) => void>()
  const emit = (change: EditorChange) => listeners.forEach((listener) => listener(change))
  const onStart = () => emit({ type: "compositionstart" })
  const onEnd = () => emit({ type: "compositionend" })
  return {
    get element() {
      return view.dom.isConnected ? view.dom : undefined
    },
    textBefore(length) {
      const { selection } = view.state
      const { $from } = selection
      if (!selection.empty || $from.parent.type.spec.code || $from.marks().some((mark) => mark.type.name === "code")) return null
      const text = $from.parent.textBetween(Math.max(0, $from.parentOffset - length), $from.parentOffset, undefined, "\ufffc")
      // A request that reaches past the block's start gets the block's opening as a line break (it is one position
      // wide, like a character), so a trigger that opens a paragraph sits after whitespace, at a word boundary.
      const opening = length > $from.parentOffset ? "\n" : ""
      return { text: opening + text, offset: selection.from - text.length - opening.length }
    },
    selection: () => (view.hasFocus() ? { start: view.state.selection.from, end: view.state.selection.to } : null),
    rectAt(offset) {
      try {
        const at = view.coordsAtPos(Math.max(0, Math.min(offset, view.state.doc.content.size)))
        return { x: at.left, y: at.top, width: 0, height: at.bottom - at.top }
      } catch {
        return null
      }
    },
    replace(range, content) {
      const { schema, tr } = view.state
      const end = Math.min(range.end, view.state.doc.content.size)
      if (typeof content === "string") return void view.dispatch(tr.insertText(content, range.start, end).scrollIntoView())
      const attrs = (content.data as MentionToken | undefined) ?? { kind: content.type, value: content.value, label: content.label }
      view.dispatch(tr.replaceWith(range.start, end, [schema.nodes.mention!.create(attrs), schema.text(" ")]).scrollIntoView())
    },
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        view.dom.addEventListener("compositionstart", onStart)
        view.dom.addEventListener("compositionend", onEnd)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        view.dom.removeEventListener("compositionstart", onStart)
        view.dom.removeEventListener("compositionend", onEnd)
      }
    },
    composing: () => view.composing,
    tokens: true,
    /** The editor reports each change it applied (appended transactions included): the text an edit replaced, or that the caret moved. */
    transaction(tr, before, after) {
      const start = before.content.findDiffStart(after.content)
      if (start === null || start === undefined) return void (tr.selectionSet && emit({ type: "selection" }))
      const diff = before.content.findDiffEnd(after.content)!
      // Repeated text can make the two ends overlap: the edit then ends where it started, on the shorter side.
      const overlap = Math.max(0, start - Math.min(diff.a, diff.b))
      const range = { start, end: diff.a + overlap }
      const inserted = after.textBetween(start, diff.b + overlap, "\n", "\ufffc")
      emit({ type: "input", inserted, range, user: !tr.getMeta(PROGRAM_EDIT) && !tr.getMeta("history$") })
    },
  } as EditorAdapter
}

/** ui-sdk's adapter plus the hook the editor calls with each transaction. */
export type EditorAdapter = TextEditorAdapter & { transaction: (tr: Transaction, before: ProseNode, after: ProseNode) => void }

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
