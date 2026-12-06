import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { shouldPreserveAssistantLineBreaks } from "@tock/client/shared/assistantInsights"
import type { MarkdownExtensions, WordsHastOptions } from "@tock/client/timeline/markdown/wordsHast"
import { lazyModule } from "~/lib/lazy"
import { cn } from "~/lib/utils"
import { loadMarkdownWords, markdownModule } from "~/components/chat/markdownRenderer"
import { createIncrementalBlockSplitter, splitPendingMarker } from "~/components/chat/splitOpenUISegments"
import type { MarkdownBlock } from "~/components/chat/ChatMarkdownBody"
export { MESSAGE_HEADING_LEVEL } from "~/components/chat/timeline-work-log"

const [bodyMod, setBodyMod] = createSignal<typeof import("./chat/ChatMarkdownBody")>()
const loadMarkdownBody = lazyModule(() => import("./chat/ChatMarkdownBody").then((mod) => void setBodyMod(() => mod)))

export { shouldPreserveAssistantLineBreaks }

/**
 * t3code:apps/web/src/components/ChatMarkdown.tsx: the props, root classes, streaming blocks and element components Tock
 * has a counterpart for.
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
  /** Claude's "★ Insight" fences as a callout (t3code renderInsights, on for assistant replies). */
  renderInsights?: boolean
  /** Tock: a sent message's ref, so replies can find, quote and flash it. */
  address?: string
  /** Tock: whose message this is, for the attachment group a paragraph of file links becomes. */
  side?: "me" | "agent"
  /** Tock: sends a follow-up message to the chat (used by interactive OpenUI blocks). */
  onSend?: (text: string) => void
}

const NO_EXTENSIONS: MarkdownExtensions = {}
const MAX_TRACKED_STREAMS = 500
/** Streaming ids already mounted once (prevents re-blurring already-shown text on mid-stream scroll recycle). */
const shownStreamingIds = new Set<string>()
/** Streaming ids that finished streaming (guarantees zero re-streaming on any future mount or recycle). */
const settledStreamingIds = new Set<string>()

function rememberBounded(set: Set<string>, id: string) {
  set.delete(id)
  set.add(id)
  if (set.size > MAX_TRACKED_STREAMS) {
    const oldest = set.values().next().value
    if (oldest !== undefined) set.delete(oldest)
  }
}

/** Tock's own link schemes, which t3code's sanitizer drops, travel as relative paths (/tock-file/<id>). */
const TOCK_LINK = /\]\(tock-(file|thread|skill|plugin):([\w-]+)\)/g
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

/**
 * Blocks with no text of their own to reveal (code, tables, rules, images, diagrams) fade in once as a live reply's
 * front reaches them. @starting-style applies only when an element is first inserted, and data-live is left off a reply
 * that was already shown, so a remount never replays the fade.
 */
const LIVE_BLOCK_FADE =
  "data-live:[&>:is(pre,table,hr,img,.chat-markdown-table-container)]:transition-opacity data-live:[&>:is(pre,table,hr,img,.chat-markdown-table-container)]:duration-sheet data-live:[&>:is(pre,table,hr,img,.chat-markdown-table-container)]:ease-out data-live:[&>:is(pre,table,hr,img,.chat-markdown-table-container)]:starting:opacity-0 data-live:[&_:is(.chat-markdown-shiki,.chat-markdown-mermaid)]:transition-opacity data-live:[&_:is(.chat-markdown-shiki,.chat-markdown-mermaid)]:duration-sheet data-live:[&_:is(.chat-markdown-shiki,.chat-markdown-mermaid)]:ease-out data-live:[&_:is(.chat-markdown-shiki,.chat-markdown-mermaid)]:starting:opacity-0"

/** Elements with no state, no listeners and no chunk behind them: prose made only of these can be drawn from a copy of its DOM. */
const STATIC_PROSE_TAGS = new Set(["P", "STRONG", "EM", "B", "I", "DEL", "S", "U", "SUP", "SUB", "CODE", "BR", "HR", "UL", "OL", "LI", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6"])
const MAX_STATIC_PROSE = 400
const MAX_STATIC_PROSE_CHARS = 24_000
/**
 * Settled replies of plain prose, as a template of the DOM they rendered to. A row the list recycles back into view
 * clones it instead of building the reply's tree again (about a hundred computations a bubble). Replies with anything
 * interactive (links, chips, code blocks, images, tables, cards) are never kept here and always render live.
 */
const staticProse = new Map<string, HTMLTemplateElement>()

function rememberStaticProse(key: string, root: HTMLElement) {
  if (staticProse.has(key) || root.childElementCount === 0) return
  for (const element of root.querySelectorAll("*")) if (!STATIC_PROSE_TAGS.has(element.tagName)) return
  const html = root.innerHTML
  if (html.length > MAX_STATIC_PROSE_CHARS) return
  const template = document.createElement("template")
  template.innerHTML = html
  staticProse.set(key, template)
  if (staticProse.size > MAX_STATIC_PROSE) staticProse.delete(staticProse.keys().next().value!)
}

export function ChatMarkdown(props: ChatMarkdownProps) {
  const textAtMount = untrack(() => props.text)
  const initialId = untrack(() => props.streamingId)
  const alreadySettled = initialId !== undefined && settledStreamingIds.has(initialId)
  const remounted = initialId !== undefined && shownStreamingIds.has(initialId)
  let sawStreaming = untrack(() => props.isStreaming === true && !alreadySettled)

  createEffect(
    () => [props.isStreaming, props.streamingId] as const,
    ([streaming, id]) => {
      if (id === undefined) return
      if (streaming && !settledStreamingIds.has(id)) {
        sawStreaming = true
        rememberBounded(shownStreamingIds, id)
      } else if (!streaming && (sawStreaming || shownStreamingIds.has(id))) {
        rememberBounded(settledStreamingIds, id)
      }
    },
  )

  const inline = untrack(() => props.inline ?? false)
  const extensions = () => props.extensions ?? NO_EXTENSIONS
  const source = createMemo(() => props.text.replace(TOCK_LINK, "](/tock-$1/$2)"))
  const activeStreaming = () => props.isStreaming === true && !(props.streamingId !== undefined && settledStreamingIds.has(props.streamingId))
  const markdown = createMemo(() =>
    wordsOptions(extensions(), {
      math: false,
      breaks: props.lineBreaks ?? false,
      escapeHtml: !(props.parseRawHtml ?? true),
      insights: (props.renderInsights ?? false) && props.text.includes("★ Insight"),
    }),
  )

  // A reply that streams here is cut into top-level blocks that only ever append: a finished block is sealed with the
  // options it rendered under, so nothing that arrives later (an insight fence, a hard line break, a heading that
  // repeats a slug) merges, splits or reparses it. The blocks stay after the stream ends, so the commit changes no DOM.
  let streamed = false
  const splitter = createIncrementalBlockSplitter()
  let sealedGeneration = 0
  let sealedOptions: WordsHastOptions[] = []
  const blocks = createMemo((): readonly MarkdownBlock[] => {
    const live = activeStreaming()
    streamed = streamed || live
    const options = markdown()
    if (!streamed || inline || extensions() !== NO_EXTENSIONS) return [{ text: source(), markdown: options }]
    const parts = splitter.push(source())
    if (splitter.generation() !== sealedGeneration) {
      sealedGeneration = splitter.generation()
      sealedOptions = []
    }
    return parts.map((text, index) => {
      if (index === parts.length - 1) return { text: live ? splitPendingMarker(text).visible : text, markdown: options }
      return { text, markdown: (sealedOptions[index] ??= options) }
    })
  })
  /** What a reader can see of the text: a streamed opener held back until its line has content (a bare "#", "-", "```") shows nothing yet. */
  const empty = createMemo(() => (activeStreaming() ? splitPendingMarker(source()).visible : source()).trim() === "")

  let root: HTMLElement | undefined
  const staticKey = () => `${+(props.lineBreaks ?? false)}${+!(props.parseRawHtml ?? true)}${+(props.renderInsights ?? false)}${props.headingLevelOffset ?? 0}\u0000${source()}`
  const canBeStatic = () => !inline && extensions() === NO_EXTENSIONS && !activeStreaming()
  // Decided while the reply is not streaming here: a reply that streamed in this mount keeps its live blocks.
  const frozen = createMemo(() => (canBeStatic() && !streamed ? staticProse.get(staticKey()) : undefined))
  // Trigger lazy chunks once any markdown mounts.
  void loadMarkdownWords()
  void loadMarkdownBody()
  // A reply drawn live is copied once the page is idle, so the copy is of a finished render and costs scrolling nothing.
  createEffect(
    () => (markdownModule() !== undefined && bodyMod() !== undefined && canBeStatic() && !frozen() ? staticKey() : undefined),
    (key) => {
      if (key === undefined || streamed || staticProse.has(key) || typeof requestIdleCallback !== "function") return
      const idle = requestIdleCallback(() => root && !streamed && rememberStaticProse(key, root), { timeout: 2000 })
      return () => cancelIdleCallback(idle)
    },
  )

  const state = {
    get isStreaming() {
      return activeStreaming()
    },
    get headingLevelOffset() {
      return props.headingLevelOffset ?? 0
    },
    get side() {
      return props.side ?? "agent"
    },
    get onSend() {
      return props.onSend
    },
  }
  return (
    <Dynamic
      component={inline ? "span" : "div"}
      ref={(element: HTMLElement) => (root = element)}
      class={cn(
        "chat-markdown w-full min-w-0 [overflow-wrap:anywhere] [word-break:break-word]",
        !inline && "text-body text-primary",
        !inline && LIVE_BLOCK_FADE,
        props.class,
      )}
      data-live={activeStreaming() && (!remounted || props.text !== textAtMount) ? "" : undefined}
      data-ref={props.address}
      data-empty={empty() ? "" : undefined}
      onCopy={(event: ClipboardEvent) => {
        const selection = getSelection()
        const words = markdownModule()
        if (!selection || selection.isCollapsed || !event.clipboardData || !words) return
        const payload = words.chatMarkdownClipboardPayload(selection)
        if (!payload) return
        event.preventDefault()
        event.clipboardData.setData("text/plain", payload.text)
        event.clipboardData.setData("text/html", payload.html)
      }}
    >
      <Show
        when={frozen()}
        keyed
        fallback={
          <Show
            when={markdownModule() && bodyMod()}
            fallback={
              inline ? (
                <span class="whitespace-pre-wrap">{source()}</span>
              ) : (
                <For each={source().split(/\n{2,}/)}>
                  {(paragraph) => <p class={props.lineBreaks ? "whitespace-pre-wrap" : undefined}>{paragraph}</p>}
                </For>
              )
            }
          >
            {(body) => (
              <Dynamic
                component={body().MarkdownBlocks}
                state={state}
                blocks={blocks()}
                streaming={activeStreaming()}
                streamId={props.streamingId}
                fresh={!remounted && !alreadySettled}
                host={() => root}
              />
            )}
          </Show>
        }
      >
        {(template) => Array.from(template.content.cloneNode(true).childNodes)}
      </Show>
    </Dynamic>
  )
}
