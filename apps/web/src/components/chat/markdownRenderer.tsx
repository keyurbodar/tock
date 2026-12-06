import { lazyModule } from "~/lib/lazy"
import type { Element, Root, RootContent, Text } from "hast"
import { createContext, createMemo, createSignal, For, getOwner, Match, runWithOwner, Show, Switch, useContext } from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import type { WordsHastOptions } from "@tock/client/timeline/markdown/wordsHast"

/**
 * t3code:apps/web/src/components/chat/markdownRenderer.ts on Solid: Words parses once per option set and text, with the
 * same cache, and in place of hast-util-to-jsx-runtime the tree renders through a recursive Dynamic with children by
 * index, so a streaming block that reparses keeps every node whose tag did not change and only its text grows.
 */
export type HastComponent = (props: { node: Element; children: JSX.Element }) => JSX.Element
export type HastComponents = Readonly<Record<string, HastComponent | undefined>>
/**
 * Renders a text run in place of its string (chips in prose, the streaming reveal); mounted once per text slot so deltas
 * never rebuild DOM. `raw` marks text inside code or a link, which is never parsed for chips.
 */
export type HastTextComponent = (props: { value: string; node: Text; raw: boolean }) => JSX.Element

/** Which elements a streaming reveal has reached: one the front has not reached yet is left out, so no room is held ahead of the text. */
export interface HastReveal {
  readonly started: (node: Element) => boolean
}
export const HastRevealContext = createContext<HastReveal>({ started: () => true })

const MAX_CACHED_CHARS = 500_000
const ENTRY_OVERHEAD_CHARS = 200
const entrySize = (key: string) => key.length + ENTRY_OVERHEAD_CHARS
const rendered = new Map<string, Root>()
let cachedChars = 0
let nextRendererId = 0

function remember(key: string, tree: Root) {
  if (entrySize(key) > MAX_CACHED_CHARS / 4) return
  rendered.set(key, tree)
  cachedChars += entrySize(key)
  for (const oldest of rendered.keys()) {
    if (cachedChars <= MAX_CACHED_CHARS) break
    rendered.delete(oldest)
    cachedChars -= entrySize(oldest)
  }
}

/**
 * Words (its WASM, the sanitizer and GitHub's emoji table) is its own chunk, loaded by the first markdown that renders
 * rather than at boot: the home screen never draws a message, so the chat engine no longer competes with the session
 * list for the same 1.6 Mbps pipe (startup.md F5). Until it lands a message shows its source text.
 */
const [words, setWords] = createSignal<typeof import("./markdownWords")>()
export const loadMarkdownWords = lazyModule(() => import("./markdownWords").then((module) => void setWords(() => module)))

/** The loaded Words chunk, for the element renderers and copy serializer that ship with it. */
export const markdownModule = words

/** html-url-attributes' entries for the URL attributes chat markdown can carry. */
const URL_ATTRIBUTES: Record<string, readonly string[] | null> = {
  href: ["a", "area", "base", "link"],
  src: ["audio", "embed", "iframe", "img", "input", "script", "source", "track", "video"],
  poster: ["video"],
  cite: ["blockquote", "del", "ins", "q"],
}

export function createMarkdownRenderer(markdown: WordsHastOptions) {
  loadMarkdownWords()
  const keyPrefix = `${nextRendererId++}\u0000`
  const prepare = (node: Root | Element, urlTransform: (url: string) => string) => {
    for (const child of node.children) {
      if (child.type !== "element") continue
      for (const key in child.properties) {
        if (!Object.hasOwn(URL_ATTRIBUTES, key)) continue
        const tags = URL_ATTRIBUTES[key]
        if (tags === null || tags?.includes(child.tagName)) child.properties[key] = urlTransform(String(child.properties[key] || ""))
      }
      prepare(child, urlTransform)
    }
  }
  return {
    /** A cached tree, or a fresh one that remember can keep. Cached trees are shared, so callers must not change them. */
    parse(text: string): Root | null {
      const key = keyPrefix + text
      const cached = rendered.get(key)
      if (cached !== undefined) {
        rendered.delete(key)
        rendered.set(key, cached)
        return cached
      }
      const loaded = words()
      if (!loaded) return null
      const tree = loaded.wordsHast(text, markdown)
      prepare(tree, loaded.markdownUrlTransform)
      return tree
    },
    remember(text: string, tree: Root) {
      const key = keyPrefix + text
      if (!rendered.has(key)) remember(key, tree)
    },
  }
}

/** An element's properties as DOM attributes, named by property-information (loaded with Words: no tree exists before it). */
export function hastAttributes(node: Element, inSvg = false): Record<string, string> {
  const { find, html, svg } = words()!
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(node.properties)) {
    if (value === undefined || value === null || value === false) continue
    const info = find(inSvg ? svg : html, key)
    out[info.attribute] = value === true ? "" : Array.isArray(value) ? value.join(info.commaSeparated ? ", " : " ") : String(value)
  }
  return out
}

export function HastChildren(props: { nodes: readonly RootContent[]; components: HastComponents; svg?: boolean; textComponent?: HastTextComponent; rawText?: boolean }) {
  const reveal = useContext(HastRevealContext)
  return (
    <For each={props.nodes} keyed={false}>
      {(node) => (
        <Switch>
          <Match when={node().type === "text" && (node() as Text)}>
            {(text) => (
              <Show when={props.textComponent} fallback={text().value}>
                {(Comp) => <Dynamic component={Comp()} value={text().value} node={text()} raw={props.rawText === true} />}
              </Show>
            )}
          </Match>
          <Match when={node().type === "element" && reveal.started(node() as Element) && (node() as Element)}>
            {(element) => <HastElement node={element()} components={props.components} svg={props.svg} textComponent={props.textComponent} rawText={props.rawText} />}
          </Match>
        </Switch>
      )}
    </For>
  )
}

function HastElement(props: { node: Element; components: HastComponents; svg?: boolean; textComponent?: HastTextComponent; rawText?: boolean }) {
  const inSvg = () => props.svg === true || props.node.tagName === "svg"
  const rawText = () => props.rawText === true || props.node.tagName === "code" || props.node.tagName === "a"
  const hasChildren = createMemo(() => props.node.children.length > 0)
  // The children mount once, under this element, however often a component reads them: every streamed delta hands this
  // element a new node, and building the children where they are read tore the subtree down and mounted it again.
  const owner = getOwner()
  let mounted: { readonly children: JSX.Element } | undefined
  const children = () =>
    (mounted ??= runWithOwner(owner, () => ({
      children: (
        <Show when={hasChildren()}>
          <HastChildren nodes={props.node.children} components={props.components} svg={inSvg()} textComponent={props.textComponent} rawText={rawText()} />
        </Show>
      ),
    }))).children
  return (
    <Show when={props.components[props.node.tagName]} fallback={<Dynamic component={props.node.tagName} {...hastAttributes(props.node, inSvg())}>{children()}</Dynamic>}>
      {(component) => <Dynamic component={component()} node={props.node}>{children()}</Dynamic>}
    </Show>
  )
}
