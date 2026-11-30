import { createRoot, runWithOwner, untrack, type Owner } from "solid-js"
import { insert, type JSX } from "@solidjs/web"
import type { Token, Tokens } from "marked"
import { Icon } from "~/components/ui/icon"

/**
 * The open block of a streaming reply, rendered append-only. Each reveal step re-lexes only the revealed prefix of that
 * block and compares the result with what is on screen: everything that is still the same stays the same node, a text
 * run that only grew gets its new words appended as one span (the word-group fade), and only what actually changed
 * shape (an emphasis that just closed) is rebuilt. A step costs one or two DOM mutations, earlier text is never
 * rebuilt, and nothing laid out ahead of the reveal can wrap a line before its words show.
 */
export type Atom = { atom: string; make: () => JSX.Element }
export type El = { t: string; a?: Record<string, string>; c: V[] }
export type V = string | El | Atom

type Mounted = { kind: "text"; text: string; nodes: Node[] } | { kind: "el"; t: string; key: string; el: HTMLElement; kids: Mounted[] } | { kind: "atom"; key: string; host: HTMLElement; dispose: () => void }

const keyOf = (v: El) => (v.a ? JSON.stringify(v.a) : "")

/** A span that fades in once, then turns back into plain text so a finished reply carries no animation classes. */
function words(text: string, fade: boolean): Node {
  if (!fade) return document.createTextNode(text)
  const span = document.createElement("span")
  span.className = "tds-word"
  span.textContent = text
  const plain = () => span.removeAttribute("class")
  span.addEventListener("animationend", plain, { once: true })
  span.addEventListener("animationcancel", plain, { once: true })
  return span
}

function remove(m: Mounted) {
  if (m.kind === "text") for (const node of m.nodes) node.parentNode?.removeChild(node)
  else if (m.kind === "el") m.el.remove()
  else (m.dispose(), m.host.remove())
}

/** owner: the component that holds the block, captured in its body (atoms mount under it, never under an effect callback). */
export function createLive(flow: HTMLElement, owner: Owner | null) {
  const have: Mounted[] = []
  const mount = (parent: Node, before: Node | null, v: V, fade: boolean): Mounted => {
    if (typeof v === "string") {
      const node = words(v, fade)
      parent.insertBefore(node, before)
      return { kind: "text", text: v, nodes: [node] }
    }
    if ("atom" in v) {
      const host = document.createElement("span")
      host.className = "tds-atom"
      const dispose = runWithOwner(owner, () =>
        createRoot((dispose) => {
          untrack(() => insert(host, v.make))
          return dispose
        }),
      )!
      parent.insertBefore(host, before)
      return { kind: "atom", key: v.atom, host, dispose }
    }
    const el = document.createElement(v.t)
    for (const [name, value] of Object.entries(v.a ?? {})) el.setAttribute(name, value)
    const kids = v.c.map((child) => mount(el, null, child, fade))
    parent.insertBefore(el, before)
    return { kind: "el", t: v.t, key: keyOf(v), el, kids }
  }
  const after = (m: Mounted): Node | null => (m.kind === "text" ? m.nodes.at(-1)!.nextSibling : m.kind === "el" ? m.el.nextSibling : m.host.nextSibling)
  const patch = (parent: HTMLElement, list: Mounted[], want: readonly V[], fade: boolean) => {
    let i = 0
    for (; i < want.length && i < list.length; i++) {
      const v = want[i]!
      const m = list[i]!
      if (typeof v === "string") {
        if (m.kind !== "text") break
        if (m.text === v) continue
        if (!v.startsWith(m.text)) break
        const node = words(v.slice(m.text.length), fade)
        parent.insertBefore(node, after(m))
        m.nodes.push(node)
        m.text = v
        continue
      }
      if ("atom" in v) {
        if (m.kind === "atom" && m.key === v.atom) continue
        break
      }
      if (m.kind !== "el" || m.t !== v.t || m.key !== keyOf(v)) break
      patch(m.el, m.kids, v.c, fade)
    }
    for (const m of list.splice(i)) remove(m)
    for (; i < want.length; i++) list.push(mount(parent, null, want[i]!, fade))
  }
  return {
    /** Bring the block to this tree; fade marks what is new as a word group. */
    show: (tree: readonly V[], fade: boolean) => patch(flow, have, tree, fade),
    dispose: () => {
      for (const m of have.splice(0)) remove(m)
    },
  }
}

const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" }
export const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (match) => entities[match] ?? match)

/** What the atoms (chips, links, code spans) render as: markdown.tsx owns those components and passes them in. */
export interface Atoms {
  mention(kind: string, value: string, raw: string): JSX.Element | null
  link(token: Tokens.Link, children: () => JSX.Element): JSX.Element
  code(token: Tokens.Code): JSX.Element
  inline(tokens: readonly Token[]): JSX.Element
}

/** Inline tokens as a tree, the same shapes markdown.tsx's inline() draws. */
export function inlineTree(list: readonly Token[] | undefined, atoms: Atoms): V[] {
  const out: V[] = []
  const text = (value: string) => (typeof out.at(-1) === "string" ? (out[out.length - 1] = (out.at(-1) as string) + value) : out.push(value))
  for (const token of list ?? []) {
    switch (token.type) {
      case "strong":
      case "em":
      case "del":
        out.push({ t: token.type, c: inlineTree(token.tokens, atoms) })
        break
      case "codespan":
        out.push({ atom: "code:" + token.raw, make: () => atoms.mention("code", decode(token.text), token.raw) })
        break
      case "mention": {
        const { kind, value } = token as unknown as { kind: string; value: string }
        out.push({ atom: "m:" + token.raw, make: () => atoms.mention(kind, value, token.raw) })
        break
      }
      case "br":
        out.push({ t: "br", c: [] })
        break
      case "link": {
        const link = token as Tokens.Link
        out.push({ atom: "a:" + token.raw, make: () => atoms.link(link, () => atoms.inline(link.tokens)) })
        break
      }
      case "text":
        if ("tokens" in token && token.tokens) out.push(...inlineTree(token.tokens, atoms))
        else text(decode(token.text))
        break
      case "html":
        text(decode(token.text.replace(/<[^>]*>/g, "")))
        break
      default:
        text("text" in token ? decode(String(token.text)) : token.raw)
    }
  }
  return out
}

/** Block tokens as a tree, the same shapes markdown.tsx's blocks() draws. */
export function blockTree(list: readonly Token[], atoms: Atoms): V[] {
  return list.flatMap((token): V[] => {
    switch (token.type) {
      case "space":
        return []
      case "paragraph":
        return [{ t: "p", c: inlineTree(token.tokens, atoms) }]
      case "heading":
        return [{ t: "p", a: { class: "tds-md-heading" }, c: inlineTree(token.tokens, atoms) }]
      case "text":
        return "tokens" in token && token.tokens ? inlineTree(token.tokens, atoms) : [decode(token.text)]
      case "code":
        return [{ atom: "code-block:" + token.raw, make: () => atoms.code(token as Tokens.Code) }]
      case "blockquote":
        return [{ t: "blockquote", a: { class: "tds-quote" }, c: blockTree(token.tokens ?? [], atoms) }]
      case "hr":
        return [{ t: "hr", a: { class: "tds-rule" }, c: [] }]
      case "list": {
        const list = token as Tokens.List
        const items = list.items.map((item): V => ({
          t: "li",
          a: item.task ? { "data-task": "" } : undefined,
          c: [
            ...(item.task ? [{ atom: "task:" + String(item.checked), make: () => <span class="tds-task" data-checked={item.checked ? "" : undefined} role="img" aria-label={item.checked ? "Done" : "To do"}>{item.checked ? <Icon class="size-3" name="check" /> : null}</span> }] : []),
            ...blockTree(item.tokens.filter((part) => part.type !== "checkbox"), atoms),
          ],
        }))
        const attrs: Record<string, string> = { class: "tds-list" }
        if (list.ordered && typeof list.start === "number") attrs.start = String(list.start)
        return [{ t: list.ordered ? "ol" : "ul", a: attrs, c: items }]
      }
      case "table": {
        const table = token as Tokens.Table
        const cell = (tag: string, part: Tokens.TableCell, i: number): V => ({ t: tag, a: table.align[i] ? { "data-align": table.align[i]! } : undefined, c: inlineTree(part.tokens, atoms) })
        return [
          {
            t: "div",
            a: { class: "tds-table", "data-edge-fade": "x" },
            c: [{ t: "table", c: [{ t: "thead", c: [{ t: "tr", c: table.header.map((part, i) => cell("th", part, i)) }] }, { t: "tbody", c: table.rows.map((row) => ({ t: "tr", c: row.map((part, i) => cell("td", part, i)) })) }] }],
          },
        ]
      }
      case "html":
        return [decode(token.text.replace(/<[^>]*>/g, ""))]
      default:
        return [decode(token.raw)]
    }
  })
}

/** The first n words of a block's source. */
export function cut(raw: string, n: number): string {
  if (n <= 0) return ""
  let i = 0
  for (const match of raw.matchAll(/\S+/g)) if (++i === n) return raw.slice(0, match.index + match[0].length)
  return raw
}

/**
 * Closes what a cut left open, so a half-arrived **bold** reads as bold from its first word instead of flashing its
 * asterisks: unmatched code ticks, ** and ~~ get their closers, and a link still missing its target waits.
 */
export function mend(text: string): string {
  let out = text.replace(/\[[^\]\n]*\]\([^)\s]*$/, "").replace(/\[[^\]\n]*$/, "")
  if ((out.match(/\x60/g)?.length ?? 0) % 2) out += "\x60"
  const plain = out.replace(/\x60[^\x60]*\x60/g, "")
  if ((plain.match(/\*\*/g)?.length ?? 0) % 2) out += "**"
  if ((plain.match(/~~/g)?.length ?? 0) % 2) out += "~~"
  return out.trimEnd()
}
