import { parseAssistantCitationHref } from "@tock/client/shared/assistantCitations"
import { CitationEmbed } from "~/components/chat/citation"
import { openCitation } from "./citation"
import { createFold } from "./fold"
import { createEffect, createMemo, For, getOwner, Match, onCleanup, onSettled, Switch, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Marked, type Token, type TokenizerAndRendererExtension, type Tokens } from "marked"
import { parseMentions, type MentionKind } from "@tock/protocol"
import { tokens } from "@tock/tokens"
import { Icon } from "~/components/ui/icon"
import { fit } from "~/lib/motion"
import { Mention, skillList, skillsLoaded } from "./mention"
import { CodeBlock } from "./code"
import { MermaidBlock } from "./diagram"
import { Attachments, type SentFile } from "./files"
import { ExternalLink, isAddressLabel, shortUrl, webHost } from "./link"
import { createReveal } from "./stream"
import { blockTree, createLive, cut, decode, inlineTree, mend, type Atoms } from "./live"

function inline(tokens: readonly Token[] | undefined): JSX.Element[] {
  return (tokens ?? []).map((token): JSX.Element => {
    switch (token.type) {
      case "strong":
        return <strong>{inline(token.tokens)}</strong>
      case "em":
        return <em>{inline(token.tokens)}</em>
      case "del":
        return <del>{inline(token.tokens)}</del>
      case "codespan":
        return <Mention kind="code" value={decode(token.text)} />
      case "mention": {
        const { kind, value } = token as unknown as { kind: MentionKind; value: string }
        if (kind === "skill" && skillsLoaded() && !skillList().some((skill) => skill.name === value)) return token.raw
        return <Mention kind={kind} value={value} />
      }
      case "br":
        return <br />
      case "link":
        return <Reference href={token.href} text={token.text} raw={token.raw}>{inline(token.tokens)}</Reference>
      case "text":
        return "tokens" in token && token.tokens ? inline(token.tokens) : decode(token.text)
      case "html":
        return decode(token.text.replace(/<[^>]*>/g, ""))
      default:
        return "text" in token ? decode(String(token.text)) : token.raw
    }
  })
}

const plainLabel = (text: string) => decode(text.replace(/[*_`~]/g, ""))

/** One place decides what a link becomes, as T3Code's MarkdownAnchor: a file chip, a thread chip, a web link with its favicon, or plain text. */
export function Reference(props: { href: string; text: string; raw: string; children: JSX.Element }) {
  const citation = parseAssistantCitationHref(props.href)
  if (citation) return <CitationEmbed citation={citation} href={`/t/${citation.threadId}`} leading trailing onOpen={() => void openCitation(citation)} />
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
  // A json-render "spec" fence is the retired card format (older replies, or a model copying them): never dump its JSON.
  if (untrack(() => props.token.lang) === "spec") return <p class="tds-retired">An earlier card format that no longer renders. Ask again for a fresh visual.</p>
  if (untrack(() => props.token.lang) === "mermaid") return <MermaidBlock code={props.token.text} open={(props.live ?? false) && open()} />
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
function blocks(list: readonly Token[]): JSX.Element[] {
  return list.map((token): JSX.Element => {
    switch (token.type) {
      case "space":
        return null
      case "paragraph":
        return <p>{inline(token.tokens)}</p>
      case "heading":
        return <p class="tds-md-heading">{inline(token.tokens)}</p>
      case "text":
        return "tokens" in token && token.tokens ? inline(token.tokens) : decode(token.text)
      case "code":
        return <CodeCard token={token as Tokens.Code} />
      case "blockquote":
        return <blockquote class="tds-quote">{blocks(token.tokens ?? [])}</blockquote>
      case "hr":
        return <hr class="tds-rule" />
      case "list": {
        const items = (token as Tokens.List).items.map((item) => (
          <li data-task={item.task ? "" : undefined}>
            {item.task ? <span class="tds-task" data-checked={item.checked ? "" : undefined} role="img" aria-label={item.checked ? "Done" : "To do"}>{item.checked ? <Icon name="check" size="chip" /> : null}</span> : null}
            {blocks(item.tokens.filter((part) => part.type !== "checkbox"))}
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
                <tr>{table.header.map((cell, i) => <th data-align={table.align[i] ?? undefined}>{inline(cell.tokens)}</th>)}</tr>
              </thead>
              <tbody>
                {table.rows.map((row) => <tr>{row.map((cell, i) => <td data-align={table.align[i] ?? undefined}>{inline(cell.tokens)}</td>)}</tr>)}
              </tbody>
            </table>
          </div>
        )
      }
      case "html":
        return decode(token.text.replace(/<[^>]*>/g, ""))
      default:
        return decode(token.raw)
    }
  })
}

const atoms: Atoms = {
  mention: (kind, value, raw) => (kind === "skill" && skillsLoaded() && !skillList().some((skill) => skill.name === value) ? raw : <Mention kind={kind as MentionKind} value={value} />),
  link: (token, children) => <Reference href={token.href} text={token.text} raw={token.raw}>{children()}</Reference>,
  code: (token) => <CodeCard token={token} />,
  inline: (list) => inline(list),
}

/**
 * The body of a bubble that streamed in front of you: the revealed words only, appended in place (live.tsx), inside a
 * box whose height glides to each new line (fit) instead of snapping a line at a time.
 */
function LiveFlow(props: { token: Token; count: number; inline: boolean; live: boolean; onMove?: (moving: boolean) => void }) {
  let clip!: HTMLDivElement
  let flow!: HTMLDivElement
  let live: ReturnType<typeof createLive> | undefined
  let sized: ReturnType<typeof fit> | undefined
  /** A bubble that mounts with words already shown (the live reply swapping to its saved copy, a chat switched back to) shows them at rest; only one that starts empty grows and fades in. */
  const fresh = untrack(() => props.count) <= 0
  let shown = false
  const owner = getOwner()
  createEffect(
    () => mend(cut(props.token.raw.trim(), props.count)),
    (text) => {
      live ??= createLive(flow, owner)
      sized ??= fit(clip, flow, { from: fresh ? 0 : undefined, onMove: (on) => props.onMove?.(on) })
      const list = text ? md.lexer(text).filter((token) => token.type !== "space") : []
      const first = list[0]
      const tree = props.inline && list.length === 1 && first && (first.type === "paragraph" || first.type === "heading") ? inlineTree((first as Tokens.Paragraph).tokens, atoms) : blockTree(list, atoms)
      live.show(tree, fresh || shown)
      shown = true
    },
  )
  // Root cause of the "after streaming, every bubble adjusts again" glitch: words still in the reveal's backlog and
  // blocks still waiting for the glide above kept arriving and gliding for most of a second after the stream ended. Once
  // the stream ends nothing animates any more: the rest lands in the same frame, at its final size.
  let wasLive = untrack(() => props.live)
  createEffect(
    () => props.live,
    (on) => {
      // The stream ending changes nothing by itself: the last words drain in drain-end and the box glides to them.
      void (wasLive && !on && sized)
      wasLive = on
    },
  )
  onCleanup(() => (live?.dispose(), sized?.stop()))
  return (
    <div ref={clip} class="tds-fit">
      <div ref={flow} class="tds-flow" />
    </div>
  )
}

/** A block of a streaming reply that is not text (a code card): it waits for the reveal to reach it, then grows in with fit like a bubble does, a line at a time, so nothing below it is pushed in jumps. */
function Grow(props: { fresh: boolean; live: boolean; onMove?: (moving: boolean) => void; children: JSX.Element }) {
  let clip!: HTMLDivElement
  let content!: HTMLDivElement
  let sized: ReturnType<typeof fit> | undefined
  const fresh = untrack(() => props.fresh)
  onSettled(() => void (sized = fit(clip, content, { from: fresh ? 0 : undefined, onMove: (on) => props.onMove?.(on) })))
  let wasLive = untrack(() => props.live)
  createEffect(
    () => props.live,
    (on) => {
      // The stream ending changes nothing by itself: the last words drain in drain-end and the box glides to them.
      void (wasLive && !on && sized)
      wasLive = on
    },
  )
  onCleanup(() => sized?.stop())
  return (
    <div ref={clip} class="tds-fit">
      <div ref={content} class="tds-flow">{props.children}</div>
    </div>
  )
}

/** Blocks speak for the agent only in a reply; inside your own bubble they take no side, so selectors for agent bubbles never match your message's paragraphs. */
function Block(props: { token: Token; count: number; flow: boolean; nested?: boolean; open: boolean; address?: string; index: number; live: boolean; onMove?: (moving: boolean) => void }) {
  const side = () => (props.nested ? undefined : "agent")
  const nested = untrack(() => props.nested)
  const fold = nested ? undefined : createFold(() => (props.address ? `${props.address}:${props.index}` : undefined), () => props.live, () => props.token.raw.trim())
  const bubble = (el: HTMLElement) => fold?.attach(el)
  const wait = () => (props.flow && props.count <= 0 ? "" : undefined)
  return (
    <Switch fallback={<div ref={bubble} class="tds-block" dir={side() && "auto"} data-side={side()} data-ref={props.address} data-open={props.open ? "" : undefined}>{props.token.raw.trim()}{fold?.more()}</div>}>
      <Match when={props.token.type === "code"}>
        <div class="tds-ref" data-ref={props.address} data-kind="code" data-wait={props.flow && props.count < 0 ? "" : undefined}>
          {props.flow ? (
            <Grow fresh={untrack(() => props.count) < 0} live={props.live} onMove={(on) => props.onMove?.(on)}>
              <CodeCard token={props.token as Tokens.Code} live={props.live} />
            </Grow>
          ) : (
            <CodeCard token={props.token as Tokens.Code} live={props.live} />
          )}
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
        <div ref={bubble} class="tds-block" dir={side() && "auto"} data-side={side()} data-ref={props.address} data-open={props.open ? "" : undefined} data-wait={wait()} data-heading={props.token.type === "heading" ? "" : undefined} data-level={props.token.type === "heading" ? (props.token as Tokens.Heading).depth : undefined}>
          {props.flow ? <LiveFlow token={props.token} count={props.count} inline live={props.live} onMove={(on) => props.onMove?.(on)} /> : inline((props.token as Tokens.Paragraph).tokens)}
          {fold?.more()}
        </div>
      </Match>
      <Match when={props.token.type === "hr"}>
        <hr class="tds-rule" />
      </Match>
      <Match when={props.token.type === "list" || props.token.type === "blockquote" || props.token.type === "table" || props.token.type === "html"}>
        <div ref={bubble} class="tds-block" dir={side() && "auto"} data-side={side()} data-ref={props.address} data-open={props.open ? "" : undefined} data-wait={wait()}>
          {props.flow ? <LiveFlow token={props.token} count={props.count} inline={false} live={props.live} onMove={(on) => props.onMove?.(on)} /> : blocks([props.token])}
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

/**
 * A reply. While it streams, the reveal releases words a group at a time and each bubble appends just those words
 * (live.tsx); earlier blocks and earlier words are never rebuilt. A reply that was already finished when it mounted
 * renders as plain markdown.
 */
export function Markdown(props: { text: string; streaming?: boolean; nested?: boolean; /** The message's ref: every bubble of it carries data-ref, so replies can find, quote and flash it. */ address?: string }) {
  const reveal = createReveal(() => props.text, () => props.streaming ?? false)
  const flow = untrack(() => (props.streaming ?? false) || reveal.revealing())
  const blocks = createMemo(() => (props.streaming ? lexBlocks(props.text.replace(PARTIAL, "").replace(PARTIAL_ROW, ""), true) : lexBlocks(props.text, false)))
  /** Block i's words start after the blocks before it, in the reveal's word count. */
  const offsets = createMemo(() => {
    let total = 0
    return blocks().map((token) => {
      const start = total
      total += (token.type === "code" ? "" : token.raw).match(/\S+/g)?.length ?? 0
      return start
    })
  })
  /**
   * A block streams as soon as its words arrive. Holding a block back until the glide above it finished (a table or a
   * code card) is what left a whole paragraph to land in one jump the moment the stream ended.
   */
  const count = (index: number) => (flow ? reveal.shown() - (offsets()[index] ?? 0) : Number.POSITIVE_INFINITY)
  return (
    <For each={blocks()} keyed={false}>
      {(token, index) => <Block token={token()} count={count(index)} flow={flow} nested={props.nested} open={(props.streaming ?? false) && index === blocks().length - 1} address={props.address} index={index} live={props.streaming ?? false} />}
    </For>
  )
}
