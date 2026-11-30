import type { Element } from "hast"
import { createContext, createEffect, createMemo, For, Show, untrack, useContext } from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import { splitMentions, type MentionKind } from "@tock/protocol"
import { parseAssistantCitationHref } from "@tock/client/shared/assistantCitations"
import { shouldPreserveAssistantLineBreaks } from "@tock/client/shared/assistantInsights"
import { handleMarkdownFragmentClick } from "@tock/client/timeline/markdownFragments"
import { hastHasText, hastPlainTextDeep, plainHastText } from "@tock/client/timeline/markdownHast.logic"
import type { MarkdownExtensions, WordsHastOptions } from "@tock/client/timeline/markdown/wordsHast"
import { cn } from "~/lib/utils"
import { CitationEmbed } from "~/components/chat/citation"
import { MarkdownCodeBlock } from "~/components/chat/MarkdownCodeBlock"
import { extractFenceLanguage, extractFenceTitle, extractPreCodeMeta, isClosedCodeFence } from "~/components/chat/MarkdownCodeBlock.logic"
import { MarkdownExternalLinkContent } from "~/components/chat/MarkdownExternalLink"
import { MarkdownTable } from "~/components/chat/MarkdownTable"
import { createMarkdownRenderer, HastChildren, hastAttributes, splitStreamedBlocks, type HastComponent, type HastComponents } from "~/components/chat/markdownRenderer"
import { openCitation } from "~/chat/citation"
import { MermaidBlock } from "~/chat/diagram"
import { Attachments, type SentFile } from "~/chat/files"
import { webHost } from "~/chat/link"
import { Mention, skillList, skillsLoaded } from "~/chat/mention"

export { shouldPreserveAssistantLineBreaks }

/** t3code:apps/web/src/components/chat/TimelineRowParts.tsx MESSAGE_HEADING_LEVEL. */
export const MESSAGE_HEADING_LEVEL = 3

/**
 * t3code:apps/web/src/components/ChatMarkdown.tsx: the props, root classes, streaming blocks and element components Tock
 * has a counterpart for. Not ported: file and editor links, media, PR and issue previews, task toggles, artifact cards,
 * GitHub alerts (their lucide icons), insights callouts, the table copy menu and the copy payload.
 */
interface ChatMarkdownProps {
  text: string
  class?: string
  inline?: boolean
  lineBreaks?: boolean
  parseRawHtml?: boolean
  extensions?: MarkdownExtensions
  isStreaming?: boolean
  streamingId?: string
  headingLevelOffset?: number
  /** Tock: a sent message's ref, so replies can find, quote and flash it. */
  address?: string
  /** Tock: whose message this is, for the attachment group a paragraph of file links becomes. */
  side?: "me" | "agent"
}

const NO_EXTENSIONS: MarkdownExtensions = {}
const shownStreamingIds = new Set<string>()

/** Tock's own link schemes, which t3code's sanitizer drops, travel as relative paths (/tock-file/<id>). */
const TOCK_LINK = /\]\(tock-(file|thread|skill|plugin):([\w-]+)\)/g
const TOCK_PATH = /^\/tock-(file|thread|skill|plugin)\/([\w-]+)$/

function orderedListGutterStyle(itemValues: ReadonlyArray<unknown>, start: unknown): { "--list-gutter": string } | undefined {
  const parsedStart = Number.parseInt(String(start ?? 1), 10)
  let number = Number.isNaN(parsedStart) ? 1 : parsedStart
  let markerWidth = String(number).length
  for (const value of itemValues) {
    const written = Number.parseInt(String(value ?? ""), 10)
    if (!Number.isNaN(written)) number = written
    markerWidth = Math.max(markerWidth, String(number).length)
    number += 1
  }
  if (markerWidth <= 1) return undefined
  return { "--list-gutter": `${markerWidth + 2}ch` }
}

const LIST_MARKER = String.raw`(?:[-*+]|\d+[.)])[ \t]+`
const CITATION_LEADS_BLOCK = new RegExp(String.raw`(?:(?:^|\n[ \t]*\n)[ \t>]*(?:${LIST_MARKER})?|\n[ \t>]*${LIST_MARKER})$`)
const CITATION_ENDS_BLOCK = new RegExp(String.raw`^[ \t]*(?:$|\n[ \t]*(?:\n|$)|\n[ \t>]*${LIST_MARKER})`)

interface RendererState {
  readonly isStreaming: boolean
  readonly headingLevelOffset: number
  readonly side: "me" | "agent"
}
const ChatMarkdownRendererContext = createContext<RendererState>()
const ChatMarkdownTextContext = createContext<() => string>(() => "")
const useRenderer = () => useContext(ChatMarkdownRendererContext)!

/** Wire mentions in prose become chips, as t3code's paragraphs and list items turn skill mentions into chips. */
function mentionText(value: string): JSX.Element {
  const parts = splitMentions(value)
  if (parts.length === 1 && typeof parts[0] === "string") return value
  return parts.map((part) => (typeof part === "string" ? part : part.kind === "skill" && skillsLoaded() && !skillList().some((skill) => skill.name === part.value) ? value.slice(part.start, part.end) : <Mention kind={part.kind as MentionKind} value={part.value} />))
}

/** A paragraph that is only Tock file links is the agent's files: an attachment group, not prose. */
function filesOnly(node: Element): SentFile[] | null {
  const files: SentFile[] = []
  for (const child of node.children) {
    if (child.type === "text" && !child.value.trim()) continue
    const href = child.type === "element" && child.tagName === "a" ? String(child.properties.href ?? "") : ""
    const file = TOCK_PATH.exec(href)
    if (!file || file[1] !== "file") return null
    files.push({ id: file[2]!, name: hastPlainTextDeep(child) })
  }
  return files.length > 0 ? files : null
}

const heading = (level: number): HastComponent =>
  function MarkdownHeading(props) {
    const offset = () => useRenderer().headingLevelOffset
    return (
      <Dynamic component={`h${level}`} {...hastAttributes(props.node)} aria-level={offset() > 0 ? Math.min(level + offset(), 6) : undefined}>
        {props.children}
      </Dynamic>
    )
  }

const CHAT_MARKDOWN_COMPONENTS: HastComponents = {
  h1: heading(1),
  h2: heading(2),
  h3: heading(3),
  h4: heading(4),
  h5: heading(5),
  h6: heading(6),
  p: function MarkdownParagraph(props) {
    const renderer = useRenderer()
    const files = () => filesOnly(props.node)
    return (
      <Dynamic component={files() ? "div" : "p"} {...(files() ? {} : hastAttributes(props.node))}>
        {files() ? <Attachments files={files()!} side={renderer.side} /> : <HastChildren nodes={props.node.children} components={CHAT_MARKDOWN_COMPONENTS} text={mentionText} />}
      </Dynamic>
    )
  },
  li: function MarkdownListItem(props) {
    return (
      <li {...hastAttributes(props.node)}>
        <HastChildren nodes={props.node.children} components={CHAT_MARKDOWN_COMPONENTS} text={mentionText} />
      </li>
    )
  },
  ol: function MarkdownOrderedList(props) {
    const gutter = () => {
      const itemValues = props.node.children.flatMap((child) => (child.type === "element" && child.tagName === "li" ? [child.properties.value] : []))
      return orderedListGutterStyle(itemValues, props.node.properties.start)
    }
    const style = () => {
      const authored = typeof props.node.properties.style === "string" ? props.node.properties.style : ""
      return gutter() ? `${authored}${authored ? ";" : ""}--list-gutter:${gutter()!["--list-gutter"]}` : authored || undefined
    }
    return (
      <ol {...hastAttributes(props.node)} style={style()}>
        {props.children}
      </ol>
    )
  },
  a: function MarkdownAnchor(props) {
    const text = useContext(ChatMarkdownTextContext)
    const href = () => (typeof props.node.properties.href === "string" ? props.node.properties.href : undefined)
    const citation = () => (href() ? parseAssistantCitationHref(href()!) : null)
    const tock = () => TOCK_PATH.exec(href() ?? "")
    const faviconHost = () => webHost(href())
    const isSameDocumentLink = () => href()?.startsWith("#") ?? false
    const before = () => props.node.position?.start.offset
    const after = () => props.node.position?.end.offset
    const leading = () => before() !== undefined && CITATION_LEADS_BLOCK.test(text().slice(0, before()))
    const trailing = () => after() !== undefined && CITATION_ENDS_BLOCK.test(text().slice(after()))
    const tockMention = (kind: string, id: string): JSX.Element =>
      kind === "file" ? <Mention kind="file" value={`${id}/${hastPlainTextDeep(props.node)}`} /> : <Mention kind={({ thread: "channel", skill: "skill", plugin: "app" } as const)[kind as "thread" | "skill" | "plugin"]} value={id} />
    if (untrack(citation)) {
      return <CitationEmbed citation={citation()!} href={`/t/${citation()!.threadId}`} leading={leading()} trailing={trailing()} onOpen={() => void openCitation(citation()!)} />
    }
    if (untrack(tock)) return tockMention(tock()![1]!, tock()![2]!)
    return (
      <a
        {...hastAttributes(props.node)}
        data-markdown-image-link={hastHasText(props.node) ? undefined : true}
        data-link={faviconHost() ? "web" : undefined}
        href={href()}
        target={isSameDocumentLink() ? undefined : "_blank"}
        rel={isSameDocumentLink() ? undefined : "noopener noreferrer"}
        onClick={(event) => {
          if (isSameDocumentLink() && href()) handleMarkdownFragmentClick(event, href()!)
        }}
      >
        {faviconHost() && hastHasText(props.node) ? (
          <MarkdownExternalLinkContent host={faviconHost()!} plainText={plainHastText(props.node)}>
            {props.children}
          </MarkdownExternalLinkContent>
        ) : (
          props.children
        )}
      </a>
    )
  },
  table: function MarkdownTableRenderer(props) {
    return <MarkdownTable attributes={hastAttributes(props.node)}>{props.children}</MarkdownTable>
  },
  pre: function MarkdownPre(props) {
    const renderer = useRenderer()
    const text = useContext(ChatMarkdownTextContext)
    const codeNode = () => {
      const [only, ...rest] = props.node.children.filter((child) => child.type !== "text" || child.value.trim())
      return rest.length === 0 && only?.type === "element" && only.tagName === "code" ? only : null
    }
    const className = () => {
      const value = codeNode()?.properties.className
      return Array.isArray(value) ? value.join(" ") : (value as string | undefined)
    }
    const code = () => hastPlainTextDeep(codeNode())
    const language = () => extractFenceLanguage(className())
    const open = () => renderer.isStreaming && !isClosedCodeFence(props.node, text(), code())
    if (!untrack(codeNode)) return <pre {...hastAttributes(props.node)}>{props.children}</pre>
    // A json-render "spec" fence is the retired card format (older replies, or a model copying them): never dump its JSON.
    if (untrack(language) === "spec") return <p class="text-xs text-muted-foreground">An earlier card format that no longer renders. Ask again for a fresh visual.</p>
    if (untrack(language) === "mermaid") return <MermaidBlock code={code()} open={open()} />
    return <MarkdownCodeBlock code={code()} language={language()} fenceTitle={extractFenceTitle(extractPreCodeMeta(props.node))} isStreaming={renderer.isStreaming} />
  },
}

const markdownOptions = new WeakMap<MarkdownExtensions, Map<string, WordsHastOptions>>()

/** One options object per configuration, so equal messages share a renderer and its cache. */
function wordsOptions(extensions: MarkdownExtensions, flags: Omit<WordsHastOptions, "extensions">): WordsHastOptions {
  let byFlags = markdownOptions.get(extensions)
  if (!byFlags) markdownOptions.set(extensions, (byFlags = new Map()))
  const key = `${+flags.math}${+flags.breaks}${+flags.escapeHtml}${+flags.insights}`
  let options = byFlags.get(key)
  if (!options) byFlags.set(key, (options = { ...flags, extensions }))
  return options
}

const markdownRenderers = new WeakMap<WordsHastOptions, ReturnType<typeof createMarkdownRenderer>>()

function markdownRenderer(markdown: WordsHastOptions) {
  let renderer = markdownRenderers.get(markdown)
  if (!renderer) {
    renderer = createMarkdownRenderer(markdown)
    markdownRenderers.set(markdown, renderer)
  }
  return renderer
}

function MarkdownSource(props: { text: string; markdown: WordsHastOptions; cache: boolean }) {
  const tree = createMemo(() => markdownRenderer(props.markdown).parse(props.text))
  createEffect(
    () => [props.cache, props.text, tree()] as const,
    ([cache, text, entry]) => void (cache && entry && markdownRenderer(untrack(() => props.markdown)).remember(text, entry)),
  )
  return (
    <ChatMarkdownTextContext value={() => props.text}>
      <Show when={tree()} fallback={<p class="whitespace-pre-wrap">{props.text}</p>}>
        {(entry) => <HastChildren nodes={entry().children} components={CHAT_MARKDOWN_COMPONENTS} />}
      </Show>
    </ChatMarkdownTextContext>
  )
}

export function ChatMarkdown(props: ChatMarkdownProps) {
  const textAtMount = untrack(() => props.text)
  const remounted = untrack(() => props.streamingId !== undefined && shownStreamingIds.has(props.streamingId))
  createEffect(
    () => (props.isStreaming ? props.streamingId : undefined),
    (id) => void (id !== undefined && shownStreamingIds.add(id)),
  )
  const inline = untrack(() => props.inline ?? false)
  const extensions = () => props.extensions ?? NO_EXTENSIONS
  const source = createMemo(() => props.text.replace(TOCK_LINK, "](/tock-$1/$2)"))
  // Streaming re-renders only the last block; extensions that read the whole message need the whole text.
  const streamingBlocks = createMemo(() => (props.isStreaming === true && !inline && extensions() === NO_EXTENSIONS ? (splitStreamedBlocks(source()) ?? [source()]) : null))
  const markdown = createMemo(() =>
    wordsOptions(extensions(), {
      math: false,
      breaks: props.lineBreaks ?? false,
      escapeHtml: !(props.parseRawHtml ?? true),
      insights: false,
    }),
  )
  const blocks = () => streamingBlocks() ?? [source()]
  const state: RendererState = {
    get isStreaming() {
      return props.isStreaming ?? false
    },
    get headingLevelOffset() {
      return props.headingLevelOffset ?? 0
    },
    get side() {
      return props.side ?? "agent"
    },
  }
  return (
    <Dynamic
      component={inline ? "span" : "div"}
      class={cn(
        // t3code sets --font-size-code on the root from its appearance settings (t3code:apps/web/src/appearanceFonts.ts, DEFAULT_CODE_FONT_SIZE 13); Tock has no such setting, so its default rides on the markdown root.
        "[--font-size-code:13px]",
        "chat-markdown w-full min-w-0 [overflow-wrap:anywhere] [word-break:break-word]",
        !inline && "text-sm leading-relaxed text-foreground/[calc(90%+var(--appearance-contrast-boost)/10)]",
        props.class,
      )}
      data-streaming={props.isStreaming && (!remounted || props.text !== textAtMount) ? "" : undefined}
      data-ref={props.address}
    >
      <ChatMarkdownRendererContext value={state}>
        <For each={blocks()} keyed={false}>
          {(block, index) => <MarkdownSource text={block()} markdown={markdown()} cache={!props.isStreaming || index < blocks().length - 1} />}
        </For>
      </ChatMarkdownRendererContext>
    </Dynamic>
  )
}
