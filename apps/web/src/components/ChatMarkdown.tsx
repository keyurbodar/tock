import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { shouldPreserveAssistantLineBreaks } from "@tock/client/shared/assistantInsights"
import type { MarkdownExtensions, WordsHastOptions } from "@tock/client/timeline/markdown/wordsHast"
import { cn } from "~/lib/utils"
import { markdownModule, splitStreamedBlocks } from "~/components/chat/markdownRenderer"
import { createReveal } from "~/chat/reveal"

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
  /** Claude's "★ Insight" fences as a callout (t3code renderInsights, on for assistant replies). */
  renderInsights?: boolean
  /** Tock: a sent message's ref, so replies can find, quote and flash it. */
  address?: string
  /** Tock: whose message this is, for the attachment group a paragraph of file links becomes. */
  side?: "me" | "agent"
}

const NO_EXTENSIONS: MarkdownExtensions = {}
const shownStreamingIds = new Set<string>()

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

export function ChatMarkdown(props: ChatMarkdownProps) {
  const textAtMount = untrack(() => props.text)
  const remounted = untrack(() => props.streamingId !== undefined && shownStreamingIds.has(props.streamingId))
  createEffect(
    () => (props.isStreaming ? props.streamingId : undefined),
    (id) => void (id !== undefined && shownStreamingIds.add(id)),
  )
  const inline = untrack(() => props.inline ?? false)
  const extensions = () => props.extensions ?? NO_EXTENSIONS
  // A streamed reply arrives paced into whole words (chat/reveal.ts); one remounted mid-stream starts from what it showed.
  const reveal = createReveal(() => props.text, () => props.isStreaming === true, remounted || !untrack(() => props.isStreaming))
  // Words already on screen when a chat remounts mid-stream (switching back, the list remounting a row) stay still;
  // only words that arrive after the first render enter.
  const [settled, setSettled] = createSignal(!remounted)
  onSettled(() => void setSettled(true))
  const source = createMemo(() => reveal.shown().replace(TOCK_LINK, "](/tock-$1/$2)"))
  // Streaming re-renders only the last block; extensions that read the whole message need the whole text. t3code renders a
  // finished reply as one block; a reply that streamed here keeps its blocks after the stream ends, since each block renders
  // exactly as it does inside the whole text (splitMarkdownBlocks' contract), so committing the stream changes no DOM.
  let streamed = false
  const streamingBlocks = createMemo(() => {
    streamed = streamed || reveal.revealing()
    return streamed && !inline && extensions() === NO_EXTENSIONS ? (splitStreamedBlocks(source()) ?? [source()]) : null
  })
  const markdown = createMemo(() =>
    wordsOptions(extensions(), {
      math: false,
      breaks: props.lineBreaks ?? false,
      escapeHtml: !(props.parseRawHtml ?? true),
      insights: (props.renderInsights ?? false) && props.text.includes("★ Insight"),
    }),
  )
  const blocks = () => streamingBlocks() ?? [source()]
  const state = {
    get isStreaming() {
      return reveal.revealing()
    },
    get wordsEnter() {
      return settled()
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
        "chat-markdown w-full min-w-0 [overflow-wrap:anywhere] [word-break:break-word]",
        !inline && "text-sm leading-relaxed text-fg",
        props.class,
      )}
      data-streaming={reveal.revealing() && (!remounted || props.text !== textAtMount) ? "" : undefined}
      data-ref={props.address}
      data-empty={reveal.shown().trim() === "" ? "" : undefined}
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
        when={markdownModule()}
        fallback={
          // Until Words lands, paragraphs split where the parser will split them, so the parsed render lands at the same height.
          inline ? <span class="whitespace-pre-wrap">{source()}</span> : <For each={source().split(/\n{2,}/)}>{(paragraph) => <p class={props.lineBreaks ? "whitespace-pre-wrap" : undefined}>{paragraph}</p>}</For>
        }
      >
        {(module) => <Dynamic component={module().MarkdownBlocks} state={state} blocks={blocks()} markdown={markdown()} streaming={reveal.revealing()} />}
      </Show>
    </Dynamic>
  )
}
