import type { Element } from "hast"
import { cn } from "~/lib/utils"
import { createContext, createEffect, createMemo, createSignal, For, Match, Show, Switch, untrack, useContext } from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import { splitMentions, type MentionKind } from "@tock/protocol"
import { parseAssistantCitationHref } from "@tock/client/shared/assistantCitations"
import { handleMarkdownFragmentClick } from "@tock/client/timeline/markdownFragments"
import { hastHasText, hastPlainTextDeep, plainHastText } from "@tock/client/timeline/markdownHast.logic"
import type { WordsHastOptions } from "@tock/client/timeline/markdown/wordsHast"
import { MarkdownCodeBlock } from "~/components/chat/MarkdownCodeBlock"
import { extractFenceLanguage, extractFenceTitle, extractPreCodeMeta, isClosedCodeFence } from "~/components/chat/MarkdownCodeBlock.logic"
import { MarkdownExternalLinkContent } from "~/components/chat/MarkdownExternalLink"
import { splitPendingMarker } from "~/components/chat/splitOpenUISegments"
import { createMarkdownRenderer, HastChildren, hastAttributes, markdownModule, type HastComponent, type HastComponents, type HastTextComponent } from "~/components/chat/markdownRenderer"
import { MermaidBlock } from "~/chat/diagram"
import { OpenUIBlock } from "~/openui/OpenUIBlock"
import { Attachments, type SentFile } from "~/chat/files"
import { fileUrl } from "~/chat/attachments"
import { openLightbox, type LightboxItem } from "~/chat/lightbox-state"
import { Icon } from "~/components/ui/icon"
import { webHost } from "~/chat/link"
import { MarkdownFileLink, Mention, skillList, skillsLoaded } from "~/chat/mention"

/**
 * ChatMarkdown's element components and block renderer (t3code:apps/web/src/components/ChatMarkdown.tsx
 * CHAT_MARKDOWN_COMPONENTS, MarkdownSource), shipped in the Words chunk (markdownWords.ts): no tree exists before Words
 * loads, so nothing here is needed for the first paint.
 */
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


interface RendererState {
  readonly isStreaming: boolean
  readonly headingLevelOffset: number
  readonly side: "me" | "agent"
  readonly onSend?: (text: string) => void
}
const ChatMarkdownRendererContext = createContext<RendererState>()
const ChatMarkdownTextContext = createContext<() => string>(() => "")
interface StreamingBlockTracker {
  /** Whether this mounted block uses append-only airy word streaming (stays true once entered so finishing never snaps mid-fade). */
  readonly airy: () => boolean
  /** False when remounting an already-seen block mid-stream: existing words at mount skip animation; only newly arriving words animate. */
  readonly fresh: () => boolean
}
const NO_STREAMING_BLOCK: StreamingBlockTracker = { airy: () => false, fresh: () => false }
const ChatMarkdownStreamingBlockContext = createContext<StreamingBlockTracker>(NO_STREAMING_BLOCK)
const useRenderer = () => useContext(ChatMarkdownRendererContext)!

/** Static text run for settled messages: zero .tk-wd spans, zero animation overhead. */
const StaticMentionText: HastTextComponent = function StaticMentionText(props) {
  const parts = createMemo(() => splitMentions(props.value))
  return (
    <For each={parts()} keyed={false}>
      {(part) => {
        const entry = () => part()
        return (
          <Show
            when={typeof entry() === "string"}
            fallback={(() => {
              const m = entry() as Exclude<ReturnType<typeof splitMentions>[number], string>
              return m.kind === "skill" && skillsLoaded() && !skillList().some((skill) => skill.name === m.value) ? (
                <>{props.value.slice(m.start, m.end)}</>
              ) : (
                <Mention kind={m.kind as MentionKind} value={m.value} />
              )
            })()}
          >
            <>{entry() as string}</>
          </Show>
        )
      }}
    </For>
  )
}

/**
 * Splits prose into calm, natural reading phrases (clause punctuation or 3-word breaths)
 * instead of popping individual BPE half-words. Keeps streaming airy, blurry, and tranquil.
 */
function splitBreathPhrases(value: string): string[] {
  if (!value) return []
  const raw = value.match(/(\s+|\S+)/g) ?? []
  const out: string[] = []
  let buf = ""
  let wordsInBuf = 0
  for (const tok of raw) {
    buf += tok
    if (tok.trim().length > 0) {
      wordsInBuf += 1
      if (/[.!?;:—–,\n]$/.test(tok) || wordsInBuf >= 3) {
        out.push(buf)
        buf = ""
        wordsInBuf = 0
      }
    }
  }
  if (buf) out.push(buf)
  return out
}

/**
 * Append-only airy phrase stream: mounted ONCE per text slot (never rebuilt on token deltas).
 * Existing phrase spans keep their DOM identity as new clauses arrive, so each new phrase
 * gently breathes out of soft blur into crisp focus once with zero half-word popcorn jitter.
 */
function AiryWordRun(props: { text: string; fresh: boolean }) {
  const initialPlainCount = untrack(() => (props.fresh ? 0 : splitBreathPhrases(props.text).length))
  const phrases = createMemo(() => splitBreathPhrases(props.text))
  return (
    <For each={phrases()} keyed={false}>
      {(phrase, idx) =>
        idx >= initialPlainCount ? (
          <Show when={phrase().trim().length > 0} fallback={<>{phrase()}</>}>
            <span class="tk-wd">{phrase()}</span>
          </Show>
        ) : (
          <>{phrase()}</>
        )
      }
    </For>
  )
}

const StreamingMentionText: HastTextComponent = function StreamingMentionText(props) {
  const streamingBlock = useContext(ChatMarkdownStreamingBlockContext)
  const fresh = untrack(() => streamingBlock.fresh())
  const parts = createMemo(() => splitMentions(props.value))
  return (
    <For each={parts()} keyed={false}>
      {(part) => (
        <Show
          when={typeof part() === "string"}
          fallback={(() => {
            const m = part() as Exclude<ReturnType<typeof splitMentions>[number], string>
            return m.kind === "skill" && skillsLoaded() && !skillList().some((skill) => skill.name === m.value) ? (
              <AiryWordRun text={props.value.slice(m.start, m.end)} fresh={fresh} />
            ) : (
              <Mention kind={m.kind as MentionKind} value={m.value} />
            )
          })()}
        >
          <AiryWordRun text={part() as string} fresh={fresh} />
        </Show>
      )}
    </For>
  )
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

/** t3code:apps/web/src/components/chat/ChatMarkdownMedia.tsx authoredImageSizeStyle: an image's authored width and height reserve its box before it decodes. */
function authoredImageSizeStyle(width: unknown, height: unknown, maxHeightRem = 30): JSX.CSSProperties | undefined {
  const parse = (value: unknown) => Number(typeof value === "string" ? value.trim().replace(/px$/i, "") : value)
  const parsedWidth = parse(width)
  const parsedHeight = parse(height)
  const hasWidth = Number.isFinite(parsedWidth) && parsedWidth > 0
  const hasHeight = Number.isFinite(parsedHeight) && parsedHeight > 0
  if (hasWidth && hasHeight) return { width: `${parsedWidth}px`, height: "auto", "aspect-ratio": `${parsedWidth} / ${parsedHeight}`, "max-width": `min(100%, 30rem, ${(maxHeightRem * parsedWidth) / parsedHeight}rem)` }
  if (hasWidth) return { "max-width": `min(100%, 30rem, ${parsedWidth}px)` }
  if (hasHeight) return { "max-height": `min(30rem, ${parsedHeight}px)` }
  return undefined
}

/** t3code:apps/web/src/components/chat/ChatMarkdownMedia.tsx ChatMarkdownMediaUnavailableLabel. */
function MediaUnavailableLabel(props: { alt: string }) {
  return (
    <span data-thread-find-ignore="" class="inline-flex items-center gap-1.5">
      <Icon aria-hidden="true" class="size-3.5 shrink-0" name="warning" />
      {["Image unavailable", props.alt].filter(Boolean).join(" · ")}
    </span>
  )
}

/**
 * t3code's expandableMarkdownImageProps and markdownImageGallery: a loaded image opens the lightbox with every loaded
 * image of the same message, starting at the one pressed; an image inside a link follows the link instead.
 */
function expandMarkdownImage(event: MouseEvent | KeyboardEvent) {
  const image = event.currentTarget as HTMLImageElement
  if (image.closest("a")) return
  event.preventDefault()
  event.stopPropagation()
  const gallery = [...(image.closest(".chat-markdown") ?? image.parentElement!).querySelectorAll<HTMLImageElement>("img[data-markdown-image]")].filter((entry) => !entry.closest("a"))
  const items = gallery.map((entry, index): LightboxItem => ({ id: `markdown-${index}-${entry.currentSrc || entry.src}`, name: entry.alt.trim() || "image", src: entry.currentSrc || entry.src }))
  openLightbox(items, Math.max(0, gallery.indexOf(image)), image)
}

/** t3code's ChatMarkdownMedia class names. */
const CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME = "inline-block!"
const CHAT_MARKDOWN_MEDIA_FRAME_CLASS_NAME = "rounded-lg"
const CHAT_MARKDOWN_IMAGE_SIZE_CLASS_NAME = "h-auto w-auto object-contain max-h-[30rem] max-w-[min(100%,30rem)]"
const CHAT_MARKDOWN_IMAGE_FRAME_CLASS_NAME = "aspect-video w-full overflow-hidden bg-fill-card max-w-[min(100%,30rem)] rounded-lg"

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
    const streamingBlock = useContext(ChatMarkdownStreamingBlockContext)
    const files = createMemo(() => filesOnly(props.node))
    const textComponent = () => (streamingBlock.airy() ? StreamingMentionText : StaticMentionText)
    return (
      <Dynamic component={files() ? "div" : "p"} {...(files() ? {} : hastAttributes(props.node))}>
        {files() ? <Attachments files={files()!} side={renderer.side} /> : <HastChildren nodes={props.node.children} components={CHAT_MARKDOWN_COMPONENTS} textComponent={textComponent()} />}
      </Dynamic>
    )
  },
  li: function MarkdownListItem(props) {
    const streamingBlock = useContext(ChatMarkdownStreamingBlockContext)
    const textComponent = () => (streamingBlock.airy() ? StreamingMentionText : StaticMentionText)
    return (
      <li {...hastAttributes(props.node)}>
        <HastChildren nodes={props.node.children} components={CHAT_MARKDOWN_COMPONENTS} textComponent={textComponent()} />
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
    const href = () => (typeof props.node.properties.href === "string" ? props.node.properties.href : undefined)
    const citation = () => (href() ? parseAssistantCitationHref(href()!) : null)
    const tock = () => TOCK_PATH.exec(href() ?? "")
    const faviconHost = () => webHost(href())
    const isSameDocumentLink = () => href()?.startsWith("#") ?? false
    const tockMention = (kind: string, id: string): JSX.Element =>
      kind === "file" ? <MarkdownFileLink id={id} name={hastPlainTextDeep(props.node)} /> : <Mention kind={({ thread: "channel", skill: "skill", plugin: "app" } as const)[kind as "thread" | "skill" | "plugin"]} value={id} />
    if (untrack(citation)) {
      return (
        <a href={`/t/${citation()!.threadId}`}>
          “{citation()!.text}”{citation()!.comment ? " (" + citation()!.comment + ")" : ""}
        </a>
      )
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
  blockquote: function MarkdownBlockquote(props) {
    const alertKind = () => String(props.node.properties.dataAlert ?? "")
    return (
      <Show when={markdownModule()!.GITHUB_ALERT_PRESENTATIONS[alertKind()]} fallback={<blockquote {...hastAttributes(props.node)}>{props.children}</blockquote>}>
        <Dynamic component={markdownModule()!.MarkdownAlert} kind={alertKind()} dir={props.node.properties.dir as string | undefined}>
          {props.children}
        </Dynamic>
      </Show>
    )
  },
  details: function MarkdownDetailsRenderer(props) {
    const summary = () => props.node.children.find((child): child is Element => child.type === "element" && child.tagName === "summary")
    const body = () => props.node.children.filter((child) => child !== summary())
    return (
      <Dynamic
        component={markdownModule()!.MarkdownDetails}
        open={props.node.properties.open === true}
        dir={props.node.properties.dir as string | undefined}
        summary={<HastChildren nodes={summary()?.children ?? []} components={CHAT_MARKDOWN_COMPONENTS} />}
      >
        <HastChildren nodes={body()} components={CHAT_MARKDOWN_COMPONENTS} />
      </Dynamic>
    )
  },
  /**
   * t3code's ChatMarkdownImage for a direct URL: decoded lazily and off the main thread, in a box its authored size
   * reserves; an image alone in its paragraph holds a 16:9 frame until it loads, so the rows below never jump as it decodes.
   */
  img: function MarkdownImage(props) {
    const authored = () => (typeof props.node.properties.src === "string" ? props.node.properties.src : "")
    // t3code's ChatMarkdownAssetImage: an attached file resolves to the URL that serves it.
    const src = () => {
      const file = TOCK_PATH.exec(authored())
      return file?.[1] === "file" ? fileUrl(file[2]!) : authored()
    }
    const alt = () => (typeof props.node.properties.alt === "string" ? props.node.properties.alt : "")
    const standalone = () => props.node.properties.dataStandalone === true
    const style = () => authoredImageSizeStyle(props.node.properties.width, props.node.properties.height)
    const [loaded, setLoaded] = createSignal<string>()
    const [failed, setFailed] = createSignal<string>()
    const settled = () => src() !== "" && failed() !== src() && (!standalone() || loaded() === src())
    const events = {
      onLoad: (event: Event) => (setLoaded((event.currentTarget as HTMLImageElement).getAttribute("src") ?? undefined), setFailed(undefined)),
      onError: (event: Event) => (setFailed((event.currentTarget as HTMLImageElement).getAttribute("src") ?? undefined), setLoaded(undefined)),
    }
    const markLoadedIfComplete = (image: HTMLImageElement) => {
      if (image.complete && image.naturalWidth > 0) setLoaded(image.getAttribute("src") ?? undefined)
    }
    return (
      <Show
        when={settled()}
        fallback={
          <Show when={standalone()} fallback={<Show when={failed() === src()} fallback={<span role="status" aria-label="Loading image" class={CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME} />}><span class={cn(CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME, "rounded-md bg-fill-card px-2 py-1 text-caption text-secondary")}><MediaUnavailableLabel alt={alt()} /></span></Show>}>
            <span class={cn(CHAT_MARKDOWN_MEDIA_LAYOUT_CLASS_NAME, CHAT_MARKDOWN_IMAGE_FRAME_CLASS_NAME, "relative")} style={style()} role={failed() === src() ? "alert" : "status"} aria-label={failed() === src() ? undefined : "Loading image"}>
              <Show when={failed() === src()} fallback={<img ref={markLoadedIfComplete} src={src()} alt={alt()} decoding="async" loading="lazy" draggable={false} class="invisible absolute inset-0 size-full" {...events} />}>
                <span class="flex size-full items-center justify-center p-2 text-center text-caption text-secondary">
                  <MediaUnavailableLabel alt={alt()} />
                </span>
              </Show>
            </span>
          </Show>
        }
      >
        <img
          src={src()}
          alt={alt()}
          title={typeof props.node.properties.title === "string" ? props.node.properties.title : undefined}
          decoding="async"
          loading="lazy"
          draggable={false}
          data-markdown-image=""
          class={cn(CHAT_MARKDOWN_IMAGE_SIZE_CLASS_NAME, CHAT_MARKDOWN_MEDIA_FRAME_CLASS_NAME, "cursor-zoom-in [a_&]:cursor-pointer")}
          style={style()}
          role="button"
          tabindex={0}
          aria-label={alt().trim() ? `Preview ${alt().trim()}` : "Preview image"}
          onClick={expandMarkdownImage}
          onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && expandMarkdownImage(event)}
          {...events}
        />
      </Show>
    )
  },
  table: function MarkdownTableRenderer(props) {
    return (
      <Dynamic component={markdownModule()!.MarkdownTable} attributes={hastAttributes(props.node)}>
        {props.children}
      </Dynamic>
    )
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
    // Reactive fence-language dispatch: during token-by-token streaming, ```openui or ```mermaid can mount
    // on the opening ``` token before its language tag finishes arriving; untrack() would lock it into a raw code block forever.
    const kind = createMemo(() => {
      if (!codeNode()) return "raw" as const
      const lang = (language() ?? "").toLowerCase()
      if (lang === "spec") return "spec" as const
      if (lang === "openui" || lang === "openui-lang") return "openui" as const
      if (lang === "mermaid") return "mermaid" as const
      return "code" as const
    })
    return (
      <Switch fallback={<MarkdownCodeBlock code={code()} language={language()} fenceTitle={extractFenceTitle(extractPreCodeMeta(props.node))} isStreaming={open()} />}>
        <Match when={kind() === "raw"}>
          <pre {...hastAttributes(props.node)}>{props.children}</pre>
        </Match>
        <Match when={kind() === "spec"}>
          <p class="text-caption text-secondary">An earlier card format that no longer renders. Ask again for a fresh visual.</p>
        </Match>
        <Match when={kind() === "openui"}>
          <OpenUIBlock code={code()} streaming={open()} onSend={renderer.onSend} />
        </Match>
        <Match when={kind() === "mermaid"}>
          <MermaidBlock code={code()} open={open()} />
        </Match>
      </Switch>
    )
  },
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

function MarkdownSource(props: { text: string; markdown: WordsHastOptions; cache: boolean; activeStream?: boolean; fresh?: boolean }) {
  // Latch airy mode on for this mounted block once it streams: when the stream ends, keeping the same
  // component tree mounted lets the last words finish their fade smoothly without tearing down DOM.
  let latchedAiry = untrack(() => props.activeStream === true)
  const airy = () => {
    if (props.activeStream) latchedAiry = true
    return latchedAiry
  }
  const visibleText = createMemo(() => (props.activeStream ? splitPendingMarker(props.text).visible : props.text))
  const tree = createMemo(() => markdownRenderer(props.markdown).parse(visibleText()))
  createEffect(
    () => [props.cache, props.text, tree()] as const,
    ([cache, text, entry]) => void (cache && entry && markdownRenderer(untrack(() => props.markdown)).remember(text, entry)),
  )
  return (
    <ChatMarkdownStreamingBlockContext value={{ airy, fresh: () => props.fresh !== false }}>
      <ChatMarkdownTextContext value={() => props.text}>
        <Show when={tree()}>
          {(entry) => <HastChildren nodes={entry().children} components={CHAT_MARKDOWN_COMPONENTS} />}
        </Show>
      </ChatMarkdownTextContext>
    </ChatMarkdownStreamingBlockContext>
  )
}

export interface RendererStateInput {
  readonly isStreaming: boolean
  readonly headingLevelOffset: number
  readonly side: "me" | "agent"
  readonly onSend?: (text: string) => void
}

/** The blocks of one message under its renderer state: finished blocks keep their parse, the streaming last one reparses. */
export function MarkdownBlocks(props: { state: RendererStateInput; blocks: readonly string[]; markdown: WordsHastOptions; streaming: boolean; fresh?: boolean }) {
  return (
    <ChatMarkdownRendererContext value={props.state}>
      <For each={props.blocks} keyed={false}>
        {(block, index) => (
          <MarkdownSource
            text={block()}
            markdown={props.markdown}
            cache={!props.streaming || index < props.blocks.length - 1}
            activeStream={props.streaming && index === props.blocks.length - 1}
            fresh={props.fresh}
          />
        )}
      </For>
    </ChatMarkdownRendererContext>
  )
}
