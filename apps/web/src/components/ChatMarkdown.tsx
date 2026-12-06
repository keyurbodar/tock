import { createEffect, createMemo, For, Show, untrack } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { shouldPreserveAssistantLineBreaks } from "@tock/client/shared/assistantInsights"
import type { MarkdownExtensions, WordsHastOptions } from "@tock/client/timeline/markdown/wordsHast"
import { cn } from "~/lib/utils"
import { markdownModule, splitStreamedBlocks } from "~/components/chat/markdownRenderer"
export { MESSAGE_HEADING_LEVEL } from "~/components/chat/timeline-work-log"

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

  // Streaming re-renders only the last block; a reply that streamed here keeps its blocks after the stream ends so
  // committing the stream changes no DOM and lets the final words finish their fade smoothly.
  let streamed = false
  const streamingBlocks = createMemo(() => {
    streamed = streamed || activeStreaming()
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
      class={cn(
        "chat-markdown w-full min-w-0 [overflow-wrap:anywhere] [word-break:break-word]",
        !inline && "text-body text-primary",
        props.class,
      )}
      data-streaming={activeStreaming() && (!remounted || props.text !== textAtMount) ? "" : undefined}
      data-ref={props.address}
      data-empty={source().trim() === "" ? "" : undefined}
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
          inline ? (
            <span class="whitespace-pre-wrap">{source()}</span>
          ) : (
            <For each={source().split(/\n{2,}/)}>
              {(paragraph) => <p class={props.lineBreaks ? "whitespace-pre-wrap" : undefined}>{paragraph}</p>}
            </For>
          )
        }
      >
        {(module) => (
          <Dynamic
            component={module().MarkdownBlocks}
            state={state}
            blocks={blocks()}
            markdown={markdown()}
            streaming={activeStreaming()}
            fresh={!remounted && !alreadySettled}
          />
        )}
      </Show>
    </Dynamic>
  )
}
