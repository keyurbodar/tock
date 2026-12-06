import type { Element, Root, RootContent } from "hast"
import { cn } from "~/lib/utils"
import { createContext, createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch, untrack, useContext } from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import { splitMentions, type MentionKind } from "@tock/protocol"
import { parseAssistantCitationHref } from "@tock/client/shared/assistantCitations"
import { handleMarkdownFragmentClick } from "@tock/client/timeline/markdownFragments"
import { hastHasText, hastPlainTextDeep, plainHastText } from "@tock/client/timeline/markdownHast.logic"
import type { WordsHastOptions } from "@tock/client/timeline/markdown/wordsHast"
import { MarkdownCodeBlock } from "~/components/chat/MarkdownCodeBlock"
import { extractFenceLanguage, extractFenceTitle, extractPreCodeMeta, isClosedCodeFence } from "~/components/chat/MarkdownCodeBlock.logic"
import { MarkdownExternalLinkContent } from "~/components/chat/MarkdownExternalLink"
import { fogSlices, playoutAt, playoutDone, stepPlayout, type PlayoutState } from "~/components/chat/splitOpenUISegments"
import { createMarkdownRenderer, HastChildren, HastRevealContext, hastAttributes, markdownModule, type HastComponent, type HastComponents, type HastReveal, type HastTextComponent } from "~/components/chat/markdownRenderer"
import { prefersReducedMotion } from "~/lib/motion"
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
const useRenderer = () => useContext(ChatMarkdownRendererContext)!

/**
 * One block's part in the streamed reveal. Offsets count the reply's rendered text in document order (code blocks take
 * no part: they stream through their own line renderer). While a block is `active` its text leaves read the playout's
 * edges every frame; a block the settled edge has passed reads nothing and renders as plain text.
 */
interface BlockReveal extends HastReveal {
  readonly active: () => boolean
  readonly front: () => number
  readonly tail: () => number
  /** A text node's offset in the reply, or undefined for text that takes no part. */
  readonly startOf: (node: object) => number | undefined
}
const NO_REVEAL: BlockReveal = { active: () => false, front: () => Infinity, tail: () => Infinity, startOf: () => undefined, started: () => true }
const BlockRevealContext = createContext<BlockReveal>(NO_REVEAL)

/**
 * The fog frontier's four slots, from the one nearest the settled text to the one at the front: clearer the further
 * behind the front, and never invisible, so the frontier has no holes. The styles are static; --tk-fog (set on the reply
 * while a paused or finished stream clears its fog) scales the whole zone down to nothing. Reduced motion keeps a soft
 * opacity and drops the blur.
 */
const FOG_SLOT = "empty:hidden motion-reduce:opacity-[calc(1_-_var(--tk-fog,1)_*_0.35)] motion-reduce:filter-none"
const FOG_SLOTS = [
  "opacity-[calc(1_-_var(--tk-fog,1)_*_0.08)] blur-[calc(var(--tk-fog,1)_*_0.4px)]",
  "opacity-[calc(1_-_var(--tk-fog,1)_*_0.28)] blur-[calc(var(--tk-fog,1)_*_1px)]",
  "opacity-[calc(1_-_var(--tk-fog,1)_*_0.55)] blur-[calc(var(--tk-fog,1)_*_1.8px)]",
  "opacity-[calc(1_-_var(--tk-fog,1)_*_0.82)] blur-[calc(var(--tk-fog,1)_*_2.6px)]",
] as const

/**
 * A run of text under the reveal. Settled, it is plain text with no spans. Holding part of the fog zone, it is its
 * settled prefix and four spans whose styles never change: text moves through them as the front advances, so nothing
 * here animates and nothing can replay. Past the front it renders nothing, so no room is held ahead of the text.
 */
function RevealText(props: { value: string; start: number | undefined }) {
  const reveal = useContext(BlockRevealContext)
  const phase = createMemo(() => {
    const start = props.start
    if (start === undefined || !reveal.active() || props.value.trim() === "") return "plain"
    if (reveal.tail() >= start + props.value.length) return "plain"
    return reveal.front() > start ? "fog" : "hidden"
  })
  return (
    <Switch fallback={<>{props.value}</>}>
      <Match when={phase() === "fog"}>
        {(() => {
          const cut = createMemo(() => fogSlices(props.value, props.start ?? 0, reveal.front(), reveal.tail()))
          return (
            <>
              {cut().prefix}
              <span data-fog="0" class={cn(FOG_SLOT, FOG_SLOTS[0])}>{cut().slots[0]}</span>
              <span data-fog="1" class={cn(FOG_SLOT, FOG_SLOTS[1])}>{cut().slots[1]}</span>
              <span data-fog="2" class={cn(FOG_SLOT, FOG_SLOTS[2])}>{cut().slots[2]}</span>
              <span data-fog="3" class={cn(FOG_SLOT, FOG_SLOTS[3])}>{cut().slots[3]}</span>
            </>
          )
        })()}
      </Match>
      <Match when={phase() === "hidden"}>{null}</Match>
    </Switch>
  )
}

/** Text outside paragraphs and list items (headings, table cells, quotes): revealed, never parsed for chips. */
const PlainText: HastTextComponent = function PlainText(props) {
  const reveal = useContext(BlockRevealContext)
  return <RevealText value={props.value} start={reveal.startOf(props.node)} />
}

/** Text in a paragraph or list item: revealed, with its @mentions as chips. Inside code or a link it is only text. */
const MentionText: HastTextComponent = function MentionText(props) {
  const reveal = useContext(BlockRevealContext)
  const start = () => reveal.startOf(props.node)
  const parts = createMemo(() => {
    let at = 0
    return splitMentions(props.value).map((part) => {
      const from = at
      at += typeof part === "string" ? part.length : part.end - part.start
      return { part, from }
    })
  })
  const at = (from: number) => (start() === undefined ? undefined : start()! + from)
  return (
    <Show when={!props.raw} fallback={<RevealText value={props.value} start={start()} />}>
      <For each={parts()} keyed={false}>
        {(entry) => (
          <Show
            when={typeof entry().part === "string"}
            fallback={(() => {
              const m = entry().part as Exclude<ReturnType<typeof splitMentions>[number], string>
              return m.kind === "skill" && skillsLoaded() && !skillList().some((skill) => skill.name === m.value) ? (
                <RevealText value={props.value.slice(m.start, m.end)} start={at(entry().from)} />
              ) : (
                <Show when={!reveal.active() || start() === undefined || reveal.front() > start()! + entry().from}>
                  <Mention kind={m.kind as MentionKind} value={m.value} />
                </Show>
              )
            })()}
          >
            <RevealText value={entry().part as string} start={at(entry().from)} />
          </Show>
        )}
      </For>
    </Show>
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
    const files = createMemo(() => filesOnly(props.node))
    return (
      <Dynamic component={files() ? "div" : "p"} {...(files() ? {} : hastAttributes(props.node))}>
        {files() ? <Attachments files={files()!} side={renderer.side} /> : <HastChildren nodes={props.node.children} components={CHAT_MARKDOWN_COMPONENTS} textComponent={MentionText} />}
      </Dynamic>
    )
  },
  li: function MarkdownListItem(props) {
    return (
      <li {...hastAttributes(props.node)}>
        <HastChildren nodes={props.node.children} components={CHAT_MARKDOWN_COMPONENTS} textComponent={MentionText} />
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
    const reveal = useContext(BlockRevealContext)
    const href = () => (typeof props.node.properties.href === "string" ? props.node.properties.href : undefined)
    // Read as the link streams: a link first seen as "https://exa" must become the citation or chip its whole href names.
    const citation = createMemo(() => (href() ? parseAssistantCitationHref(href()!) : null), { equals: (a, b) => a?.threadId === b?.threadId && a?.text === b?.text && a?.comment === b?.comment })
    const tock = () => TOCK_PATH.exec(href() ?? "")
    const tockKind = createMemo(() => tock()?.[1])
    const tockId = createMemo(() => tock()?.[2])
    const faviconHost = () => webHost(href())
    const isSameDocumentLink = () => href()?.startsWith("#") ?? false
    const external = createMemo(() => (hastHasText(props.node) ? faviconHost() : undefined))
    const textStart = () => {
      const only = props.node.children.length === 1 ? props.node.children[0] : undefined
      return only?.type === "text" ? reveal.startOf(only) : undefined
    }
    return (
      <Switch
        fallback={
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
            <Show when={external()} fallback={props.children}>
              {(host) => (
                <MarkdownExternalLinkContent host={host()} plainText={plainHastText(props.node)} text={(value, from) => <RevealText value={value} start={textStart() === undefined ? undefined : textStart()! + from} />}>
                  {props.children}
                </MarkdownExternalLinkContent>
              )}
            </Show>
          </a>
        }
      >
        <Match when={citation()}>
          {(cited) => (
            <a href={`/t/${cited().threadId}`}>
              “{cited().text}”{cited().comment ? " (" + cited().comment + ")" : ""}
            </a>
          )}
        </Match>
        <Match when={tockKind() !== undefined && tockId() !== undefined}>
          <Show when={tockKind() === "file"} fallback={<Mention kind={({ thread: "channel", skill: "skill", plugin: "app" } as const)[tockKind() as "thread" | "skill" | "plugin"]} value={tockId()!} />}>
            <MarkdownFileLink id={tockId()!} name={hastPlainTextDeep(props.node)} />
          </Show>
        </Match>
      </Switch>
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

interface TreeMeasure {
  /** Each text node and element by its offset in the block's rendered text, and the text it spans. */
  readonly spans: WeakMap<object, { readonly start: number; readonly length: number }>
  readonly length: number
}
const measures = new WeakMap<Root, TreeMeasure>()

/** A block's rendered text in document order. Trees are shared through the parse cache, so each is measured once. */
function measureTree(tree: Root): TreeMeasure {
  const known = measures.get(tree)
  if (known) return known
  const spans: TreeMeasure["spans"] = new WeakMap()
  let at = 0
  const walk = (nodes: readonly RootContent[]) => {
    for (const node of nodes) {
      if (node.type === "text") {
        spans.set(node, { start: at, length: node.value.length })
        at += node.value.length
      } else if (node.type === "element") {
        const start = at
        // A code block streams through its own line renderer, so its text is no part of the reveal.
        if (node.tagName !== "pre") walk(node.children)
        spans.set(node, { start, length: at - start })
      }
    }
  }
  walk(tree.children)
  const measure = { spans, length: at }
  measures.set(tree, measure)
  return measure
}

/** A reply first seen with more text than this was already on screen somewhere (a reload, another tab): it is not played from its start. */
const FRESH_PLAYOUT_LIMIT = 160
const MAX_REMEMBERED_PLAYOUTS = 200
/** Where each live reply's reveal stood when its row unmounted, so a recycled row picks up there instead of streaming again. */
const playoutMemory = new Map<string, number>()

/**
 * The playout buffer and fog frontier of one streamed reply: a frame loop that moves the reveal front through the
 * rendered text of the reply as received so far (stepPlayout). The markdown is always parsed from everything received,
 * so by the time the front reaches a closing ** or a link's end it is already parsed and nothing re-renders behind it.
 * The loop runs only while there is text to reveal or fog to clear; once drained no span and no filter is left.
 */
export function createStreamPlayout(input: { readonly total: () => number; readonly streaming: () => boolean; readonly id: () => string | undefined; readonly fresh: boolean; readonly host: () => HTMLElement | undefined }) {
  const initialTotal = untrack(input.total)
  const remembered = untrack(() => (input.id() === undefined ? undefined : playoutMemory.get(input.id()!)))
  let engaged = untrack(input.streaming)
  let state: PlayoutState = playoutAt(!engaged ? initialTotal : remembered !== undefined ? Math.min(remembered, initialTotal) : input.fresh && initialTotal <= FRESH_PLAYOUT_LIMIT ? Math.min(initialTotal, 1) : initialTotal)
  const [front, setFront] = createSignal(Math.floor(state.front))
  const [tail, setTail] = createSignal(Math.floor(state.tail))
  const [fog, setFog] = createSignal(1)
  const [live, setLive] = createSignal(engaged)
  let frame = 0
  let last = 0
  const publish = () => {
    setFront(Math.floor(state.front))
    setTail(Math.floor(state.tail))
    setFog(state.resolving ? Math.max(0, state.fog) : 1)
  }
  const tick = (now: number) => {
    frame = 0
    const total = untrack(input.total)
    state = stepPlayout(state, { total, ended: !untrack(input.streaming), reduced: prefersReducedMotion() }, Math.min(64, Math.max(0, now - last)))
    last = now
    publish()
    if (!playoutDone(state, total)) frame = requestAnimationFrame(tick)
    else if (!untrack(input.streaming)) setLive(false)
  }
  createEffect(
    () => [input.total(), input.streaming()] as const,
    ([total, streaming]) => {
      if (!engaged) {
        if (!streaming) return
        // A reply that starts streaming under a mounted block keeps what it already shows.
        engaged = true
        state = playoutAt(total)
        setLive(true)
      }
      // A kept (hidden) chat reveals nothing frame by frame: its text is simply there when the chat is shown.
      if (input.host()?.closest("[data-kept]")) {
        state = playoutAt(total)
        publish()
        if (!streaming) setLive(false)
        return
      }
      if (playoutDone(state, total)) {
        if (!streaming) setLive(false)
        return
      }
      if (frame === 0) {
        last = performance.now()
        frame = requestAnimationFrame(tick)
      }
    },
  )
  createEffect(fog, (strength) => {
    const host = input.host()
    if (!host) return
    if (strength < 1) host.style.setProperty("--tk-fog", strength.toFixed(3))
    else host.style.removeProperty("--tk-fog")
  })
  onCleanup(() => {
    cancelAnimationFrame(frame)
    const id = untrack(input.id)
    if (id === undefined || !engaged) return
    playoutMemory.delete(id)
    if (!untrack(input.streaming) && playoutDone(state, untrack(input.total))) return
    playoutMemory.set(id, state.front)
    if (playoutMemory.size > MAX_REMEMBERED_PLAYOUTS) playoutMemory.delete(playoutMemory.keys().next().value!)
  })
  return { front, tail, live }
}

export interface MarkdownBlock {
  readonly text: string
  readonly markdown: WordsHastOptions
}

interface BlockLayout {
  readonly text: string
  readonly markdown: WordsHastOptions
  readonly tree: Root
  readonly measure: TreeMeasure
  /** The block's offset in the reply's rendered text. */
  readonly base: number
}

function MarkdownSource(props: { layout: BlockLayout; playout: ReturnType<typeof createStreamPlayout> }) {
  const end = () => props.layout.base + props.layout.measure.length
  const active = createMemo(() => props.playout.live() && props.playout.tail() < end())
  const reveal: BlockReveal = {
    active,
    front: props.playout.front,
    tail: props.playout.tail,
    startOf: (node) => {
      const span = props.layout.measure.spans.get(node)
      return span && props.layout.base + span.start
    },
    started: (node) => {
      if (!active()) return true
      const span = props.layout.measure.spans.get(node)
      if (!span) return true
      const start = props.layout.base + span.start
      // An element with text shows once the front is inside it; one without (a rule, an image, a code block) once the front has reached it.
      return span.length > 0 ? props.playout.front() > start : props.playout.front() >= start
    },
  }
  return (
    <ChatMarkdownTextContext value={() => props.layout.text}>
      <BlockRevealContext value={reveal}>
        <HastRevealContext value={reveal}>
          <HastChildren nodes={props.layout.tree.children} components={CHAT_MARKDOWN_COMPONENTS} textComponent={PlainText} />
        </HastRevealContext>
      </BlockRevealContext>
    </ChatMarkdownTextContext>
  )
}

export interface RendererStateInput {
  readonly isStreaming: boolean
  readonly headingLevelOffset: number
  readonly side: "me" | "agent"
  readonly onSend?: (text: string) => void
}

/**
 * The blocks of one message under its renderer state. A block whose text and options did not change keeps its parse and
 * its place, so a streamed delta reparses only the open last block; the playout reveals the blocks' text in order.
 */
export function MarkdownBlocks(props: { state: RendererStateInput; blocks: readonly MarkdownBlock[]; streaming: boolean; streamId?: string; fresh?: boolean; host: () => HTMLElement | undefined }) {
  let previous: readonly BlockLayout[] = []
  const layout = createMemo(() => {
    let base = 0
    const next: BlockLayout[] = []
    for (const [index, block] of props.blocks.entries()) {
      const before = previous[index]
      const same = before !== undefined && before.text === block.text && before.markdown === block.markdown
      const renderer = markdownRenderer(block.markdown)
      const tree = same ? before.tree : renderer.parse(block.text)
      if (!tree) break
      // The open block of a stream changes with every delta, so only settled text is worth the shared cache.
      if (!same && (!props.streaming || index < props.blocks.length - 1)) renderer.remember(block.text, tree)
      const measure = measureTree(tree)
      next.push(same && before.base === base ? before : { text: block.text, markdown: block.markdown, tree, measure, base })
      base += measure.length
    }
    return (previous = next)
  })
  const total = () => {
    const last = layout().at(-1)
    return last ? last.base + last.measure.length : 0
  }
  const playout = createStreamPlayout({ total, streaming: () => props.streaming, id: () => props.streamId, fresh: props.fresh !== false, host: props.host })
  return (
    <ChatMarkdownRendererContext value={props.state}>
      <For each={layout()} keyed={false}>
        {(block) => <MarkdownSource layout={block()} playout={playout} />}
      </For>
    </ChatMarkdownRendererContext>
  )
}
