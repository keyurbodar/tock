import { createFold } from "./fold"
import { createEffect, createMemo, For, Match, onCleanup, Switch, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Marked, type Token, type TokenizerAndRendererExtension, type Tokens } from "marked"
import { parseMentions, type MentionKind } from "@tock/protocol"
import { tokens } from "@tock/tokens"
import { Icon } from "@tock/ui/icon"
import { animate } from "@tock/ui/motion"
import { Mention, skillList, skillsLoaded } from "./mention"
import { CodeBlock } from "./code"
import { Attachments, type SentFile } from "./files"
import { ExternalLink, isAddressLabel, shortUrl, webHost } from "./link"
import { createReveal } from "./stream"

/** Hands out word numbers in reading order, so each streamed word keeps its own fade across re-renders. */
interface Words {
  next(): number
  delay(i: number): string | undefined
  hidden(i: number): boolean
  /** A word laid out but not yet shown; the reveal flips it in place when its turn comes, so a reveal step never re-renders. */
  wait(el: HTMLElement, i: number): void
  /** Every span given a reveal class, so the end of the reveal can leave each one plain text. */
  track(el: HTMLElement): void
}

/** A word whose fade has finished is plain text again. */
const settle = (el: HTMLElement) => {
  const plain = () => el.removeAttribute("class")
  el.addEventListener("animationend", plain, { once: true })
  el.addEventListener("animationcancel", plain, { once: true })
}

function words(text: string, clock: Words | undefined): JSX.Element {
  if (!clock) return text
  return text.split(/(\s+)/).map((part) => {
    if (part === "" || /^\s+$/.test(part)) return part
    const i = clock.next()
    if (clock.hidden(i)) return <span ref={(el) => (clock.wait(el, i), clock.track(el))} class="tds-word-wait">{part}</span>
    const delay = clock.delay(i)
    return delay ? <span ref={(el) => (settle(el), clock.track(el))} class="tds-word" style={{ "animation-delay": delay }}>{part}</span> : part
  })
}

function inline(tokens: readonly Token[] | undefined, clock?: Words): JSX.Element[] {
  return (tokens ?? []).map((token): JSX.Element => {
    switch (token.type) {
      case "strong":
        return <strong>{inline(token.tokens, clock)}</strong>
      case "em":
        return <em>{inline(token.tokens, clock)}</em>
      case "del":
        return <del>{inline(token.tokens, clock)}</del>
      case "codespan":
        return <Mention kind="code" value={decode(token.text)} />
      case "mention": {
        const { kind, value } = token as unknown as { kind: MentionKind; value: string }
        if (kind === "skill" && skillsLoaded() && !skillList().some((skill) => skill.name === value)) return words(token.raw, clock)
        return <Mention kind={kind} value={value} />
      }
      case "br":
        return <br />
      case "link":
        return <Reference href={token.href} text={token.text} raw={token.raw}>{inline(token.tokens, clock)}</Reference>
      case "text":
        return "tokens" in token && token.tokens ? inline(token.tokens, clock) : words(decode(token.text), clock)
      case "html":
        return words(decode(token.text.replace(/<[^>]*>/g, "")), clock)
      default:
        return "text" in token ? words(decode(String(token.text)), clock) : token.raw
    }
  })
}

const plainLabel = (text: string) => decode(text.replace(/[*_`~]/g, ""))

/** One place decides what a link becomes, as T3Code's MarkdownAnchor: a file chip, a thread chip, a web link with its favicon, or plain text. */
export function Reference(props: { href: string; text: string; raw: string; children: JSX.Element }) {
  const file = /^tock-file:([\w-]+)$/.exec(props.href)
  if (file) return <Mention kind="file" value={file[1] + "/" + plainLabel(props.text)} />
  const thread = /^tock-thread:([\w-]+)$/.exec(props.href)
  if (thread) return <Mention kind="channel" value={thread[1]!} />
  const skill = /^tock-skill:([\w-]+)$/.exec(props.href)
  if (skill) return <Mention kind="skill" value={skill[1]!} />
  const plugin = /^tock-plugin:([\w-]+)$/.exec(props.href)
  if (plugin) return <Mention kind="app" value={plugin[1]!} />
  const host = webHost(props.href)
  if (!host) return <span>{props.children}</span>
  const label = /[*_`~]/.test(props.raw) ? null : plainLabel(props.text)
  const chip = props.raw === props.href || props.raw === `<${props.href}>` || isAddressLabel(label, props.href)
  return <ExternalLink href={props.href} host={host} chip={chip} text={chip ? shortUrl(props.href) : label}>{props.children}</ExternalLink>
}

const entities: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" }
const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (match) => entities[match] ?? match)

/** As T3Code isClosedCodeFence: a block is done only when its closing fence has arrived, not when the stream pauses. */
export function isClosedFence(raw: string, code: string): boolean {
  const source = raw.replace(/\n+$/, "")
  const opening = /^ {0,3}(`{3,}|~{3,})/.exec(source)?.[1]
  const closing = /(?:^|\n)[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(source)?.[1]
  return (
    opening !== undefined &&
    closing !== undefined &&
    opening[0] === closing[0] &&
    closing.length >= opening.length &&
    source.split("\n").length > code.split("\n").length + 1
  )
}

/** A fence still streaming grows a whole line at a time: its unfinished last line waits for its newline, so code never types out character by character. */
function CodeCard(props: { token: Tokens.Code; live?: boolean }) {
  const open = () => !isClosedFence(props.token.raw, props.token.text)
  const code = () => (props.live && open() ? props.token.text.slice(0, Math.max(0, props.token.text.lastIndexOf("\n"))) : props.token.text)
  return <CodeBlock code={code()} lang={props.token.lang} open={open()} />
}

/** A paragraph that is only file links is an attachment group, not prose: the agent returned files. */
function filesOnly(token: Token): SentFile[] | null {
  if (token.type !== "paragraph") return null
  const files: SentFile[] = []
  for (const part of (token as Tokens.Paragraph).tokens) {
    if (part.type === "link" && /^tock-file:[\w-]+$/.test(part.href)) files.push({ id: part.href.slice("tock-file:".length), name: plainLabel(part.text) })
    else if (!((part.type === "text" || part.type === "br") && !("text" in part && String(part.text).trim()))) return null
  }
  return files.length > 0 ? files : null
}

/** Block content inside a bubble, as T3Code ChatMarkdown: nested lists, quotes, tables, rules and task items keep their structure. */
function blocks(list: readonly Token[], clock?: Words): JSX.Element[] {
  return list.map((token): JSX.Element => {
    switch (token.type) {
      case "space":
        return null
      case "paragraph":
        return <p>{inline(token.tokens, clock)}</p>
      case "heading":
        return <p class="tds-md-heading">{inline(token.tokens, clock)}</p>
      case "text":
        return "tokens" in token && token.tokens ? inline(token.tokens, clock) : words(decode(token.text), clock)
      case "code":
        return <CodeCard token={token as Tokens.Code} />
      case "blockquote":
        return <blockquote class="tds-quote">{blocks(token.tokens ?? [], clock)}</blockquote>
      case "hr":
        return <hr class="tds-rule" />
      case "list": {
        const items = (token as Tokens.List).items.map((item) => (
          <li data-task={item.task ? "" : undefined}>
            {item.task ? <span class="tds-task" data-checked={item.checked ? "" : undefined} role="img" aria-label={item.checked ? "Done" : "To do"}>{item.checked ? <Icon name="check" size="chip" /> : null}</span> : null}
            {blocks(item.tokens.filter((part) => part.type !== "checkbox"), clock)}
          </li>
        ))
        const start = (token as Tokens.List).start
        return (token as Tokens.List).ordered ? <ol class="tds-list" start={typeof start === "number" ? start : undefined}>{items}</ol> : <ul class="tds-list">{items}</ul>
      }
      case "table": {
        const table = token as Tokens.Table
        return (
          <div class="tds-table" data-edge-fade="x">
            <table>
              <thead>
                <tr>{table.header.map((cell, i) => <th data-align={table.align[i] ?? undefined}>{inline(cell.tokens, clock)}</th>)}</tr>
              </thead>
              <tbody>
                {table.rows.map((row) => <tr>{row.map((cell, i) => <td data-align={table.align[i] ?? undefined}>{inline(cell.tokens, clock)}</td>)}</tr>)}
              </tbody>
            </table>
          </div>
        )
      }
      case "html":
        return words(decode(token.text.replace(/<[^>]*>/g, "")), clock)
      default:
        return words(decode(token.raw), clock)
    }
  })
}

/** The open block of a streaming reply only grows: its tallest height so far is its floor until the stream ends (released with data-open). */
const raised = new Map<HTMLElement, number>()
/** Floors are written on the next frame, with that frame's other writes, so the observers after this one still read a clean layout. */
const raise = () => {
  for (const [el, height] of raised) if (height > parseFloat(el.style.getPropertyValue("--stream-floor") || "0")) el.style.setProperty("--stream-floor", `${height}px`)
  raised.clear()
}
const floors = new ResizeObserver((entries) => {
  for (const { target, borderBoxSize } of entries) {
    const el = target as HTMLElement
    if (el.dataset.open === undefined) continue
    if (raised.size === 0) requestAnimationFrame(raise)
    raised.set(el, borderBoxSize[0]?.blockSize ?? 0)
  }
})

/** Blocks speak for the agent only in a reply; inside your own bubble they take no side, so selectors for agent bubbles never match your message's paragraphs. */
function Block(props: { token: Token; clock?: () => Words | undefined; nested?: boolean; open: boolean; wait: boolean; hold?: (bubble: HTMLElement) => void; address?: string; index: number; live: boolean }) {
  const side = () => (props.nested ? undefined : "agent")
  const { wait, hold, nested } = untrack(() => ({ wait: props.wait, hold: props.hold, nested: props.nested }))
  const fold = nested ? undefined : createFold(() => (props.address ? `${props.address}:${props.index}` : undefined), () => props.live, () => props.token.raw.trim())
  const bubble = (el: HTMLElement) => {
    fold?.attach(el)
    floors.observe(el)
    if (wait) (el.dataset.wait = ""), hold?.(el)
  }
  return (
    <Switch fallback={<div ref={bubble} class="tds-bubble" dir={side() && "auto"} data-side={side()} data-ref={props.address} data-open={props.open ? "" : undefined}>{props.token.raw.trim()}{fold?.more()}</div>}>
      <Match when={props.token.type === "code"}>
        <div class="tds-ref" data-ref={props.address} data-kind="code">
          <CodeCard token={props.token as Tokens.Code} live={props.live} />
        </div>
      </Match>
      <Match when={filesOnly(props.token)}>
        {(files) => (
          <div class="tds-ref" data-ref={props.address} data-kind="media" data-side="agent">
            <Attachments files={files()} side="agent" />
          </div>
        )}
      </Match>
      <Match when={props.token.type === "paragraph" || props.token.type === "heading"}>
        <div ref={bubble} class="tds-bubble" dir={side() && "auto"} data-side={side()} data-ref={props.address} data-open={props.open ? "" : undefined} data-heading={props.token.type === "heading" ? "" : undefined} data-level={props.token.type === "heading" ? (props.token as Tokens.Heading).depth : undefined}>
          {inline((props.token as Tokens.Paragraph).tokens, props.clock?.())}
          {fold?.more()}
        </div>
      </Match>
      <Match when={props.token.type === "hr"}>
        <hr class="tds-rule" />
      </Match>
      <Match when={props.token.type === "list" || props.token.type === "blockquote" || props.token.type === "table" || props.token.type === "html"}>
        <div ref={bubble} class="tds-bubble" dir={side() && "auto"} data-side={side()} data-ref={props.address} data-open={props.open ? "" : undefined}>
          {blocks([props.token], props.clock?.())}
          {fold?.more()}
        </div>
      </Match>
    </Switch>
  )
}

/**
 * Lexes a reply block by block, as T3Code's markdownStreamBlocks: blank lines outside a fence end a block, finished
 * blocks are lexed once and keep their token objects, so a streaming reply re-lexes only its open last block and the
 * blocks above it never re-render.
 */
const lexed = new Map<string, Token[]>()
/** Mentions on the wire (@protocol mentions.ts) lex as their own inline token, so an id's underscores never turn into emphasis. */
const mentionToken: TokenizerAndRendererExtension = {
  name: "mention",
  level: "inline",
  start: (src) => {
    const at = /(?:^|[\s(])[@#/][a-z0-9]/.exec(src)
    return at ? at.index + (/^[\s(]/.test(at[0]) ? 1 : 0) : undefined
  },
  tokenizer: (src) => {
    const found = parseMentions(src.slice(0, 600))[0]
    return found && found.start === 0 ? { type: "mention", raw: src.slice(0, found.end), kind: found.kind, value: found.value } : undefined
  },
  renderer: () => "",
}
const md = new Marked({ gfm: true, breaks: true, extensions: [mentionToken] })
/** A streaming reply's last line while it is only markdown syntax (a lone bullet, a quote mark, a half fence): held back until it says what block it opens, so it never flashes as text and then turns into a list or code block. */
const PARTIAL = /\n?[ \t]*([-*+>#|]|\d+[.)]|`{1,2}|~{1,2})[ \t]*$/
/** A table row still streaming waits for its newline, so a table grows a whole row at a time. */
const PARTIAL_ROW = /\n[ \t]*\|[^\n]*$/
function lexBlocks(text: string, open: boolean): Token[] {
  const parts: string[] = []
  let fence: string | undefined
  let start = 0
  let at = 0
  for (const line of text.split("\n")) {
    const end = at + line.length + 1
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? undefined : mark
    else if (!fence && line.trim() === "" && at > start) {
      parts.push(text.slice(start, end))
      start = end
    }
    at = end
  }
  if (start < text.length) parts.push(text.slice(start))
  if (lexed.size > tokens.limit["lex-cache"]) lexed.clear()
  return parts.flatMap((part, index) => {
    const cached = lexed.get(part)
    if (cached) return cached
    const out = md.lexer(part).filter((token) => token.type !== "space")
    if (!open || index < parts.length - 1) lexed.set(part, out)
    return out
  })
}

/** A reply. While it streams, words arrive one at a time and each fades in softly; a reveal step flips waiting words in place, and the open block only grows. */
export function Markdown(props: { text: string; streaming?: boolean; nested?: boolean; /** The message's ref: every bubble of it carries data-ref, so replies can find, quote and flash it. */ address?: string }) {
  const reveal = createReveal(() => props.text, () => props.streaming ?? false)
  const blocks = createMemo(() => (props.streaming ? lexBlocks(props.text.replace(PARTIAL, "").replace(PARTIAL_ROW, ""), true) : lexBlocks(props.text, false)))
  /** Word numbers restart for every render pass; blocks render in order, so block i counts after the blocks before it. */
  const offsets = createMemo(() => {
    let total = 0
    return blocks().map((token) => {
      const start = total
      total += (token.type === "code" ? "" : token.raw).match(/\S+/g)?.length ?? 0
      return start
    })
  })
  /** Laid-out words still waiting for their turn. A reveal step only flips these in place: nothing re-renders, so nothing reflows. */
  const waiting = new Map<number, HTMLElement>()
  createEffect(reveal.shown, (count) => {
    for (const [i, el] of waiting) {
      if (i >= count) continue
      waiting.delete(i)
      settle(el)
      el.className = "tds-word"
      const box = el.closest<HTMLElement>("[data-wait]")
      if (!box) continue
      delete box.dataset.wait
      animate(box, [{ opacity: 0 }, { opacity: 1 }], tokens.motion.duration.word)
    }
  })
  /**
   * Once the reply has stopped streaming and the reveal has reached its last word, every word is plain text and every
   * held bubble shows, whatever happened to an individual span on the way (a flip it missed while detached, a fade the
   * browser cancelled): the end state never depends on each word's own events.
   */
  const tracked = new Set<HTMLElement>()
  const held = new Set<HTMLElement>()
  createEffect(
    () => !reveal.revealing() && !(props.streaming ?? false),
    (done) => {
      if (!done) return
      const timer = setTimeout(() => {
        for (const el of tracked) el.removeAttribute("class")
        for (const bubble of held) delete bubble.dataset.wait
        tracked.clear()
        held.clear()
        waiting.clear()
      }, tokens.motion.duration.word)
      return () => clearTimeout(timer)
    },
  )
  onCleanup(() => (waiting.clear(), tracked.clear(), held.clear()))
  const live = () => untrack(() => reveal.revealing() || (props.streaming ?? false))
  const clockFor = (index: number): Words | undefined => {
    if (!live()) return undefined
    let i = offsets()[index] ?? 0
    return {
      next: () => i++,
      delay: reveal.delay,
      hidden: (n) => untrack(() => reveal.hidden(n)),
      wait: (el, n) => void waiting.set(n, el),
      track: (el) => void tracked.add(el),
    }
  }
  return (
    <For each={blocks()} keyed={false}>
      {(token, index) => <Block token={token()} clock={() => clockFor(index)} nested={props.nested} open={(props.streaming ?? false) && index === blocks().length - 1} wait={live() && untrack(() => reveal.hidden(offsets()[index] ?? 0))} hold={(bubble) => void held.add(bubble)} address={props.address} index={index} live={props.streaming ?? false} />}
    </For>
  )
}
