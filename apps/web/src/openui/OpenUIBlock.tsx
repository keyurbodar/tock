import { createMemo, createSignal, Show, untrack } from "solid-js"
import { lazyModule } from "~/lib/lazy"
import { cacheHash, readCachedHeight } from "~/surface/viz-cache"
import type * as OpenUIRendererMod from "./OpenUIRenderer"
import { OpenUICardSkeleton, readOpenUIWide } from "./skeletons"

const [rendererMod, setRendererMod] = createSignal<typeof OpenUIRendererMod>()
const [loadFailed, setLoadFailed] = createSignal(false)
const loadOpenUIRenderer = lazyModule(() =>
  import("./OpenUIRenderer").then((m) => {
    setLoadFailed(false)
    setRendererMod(() => m)
  }),
)

/**
 * Lazy-loaded entry point for ```openui fenced blocks in ChatMarkdown.
 * Keeps @openuidev/lang-core + zod completely out of the initial JS bundle,
 * reserving the cached pixel height via skullet while the chunk loads.
 */
export function OpenUIBlock(props: {
  code: string
  streaming?: boolean
  sessionId?: string
  onSend?: (text: string) => void
  /** The message this block belongs to and its place among the message's segments: the block's stable identity in the chat. */
  messageKey?: string
  segmentIndex?: number
}) {
  void loadOpenUIRenderer().catch(() => setLoadFailed(true))
  // Latch the skeleton id at mount while streaming so skullet never churns intermediate prefix hashes.
  const mountSkeletonId = `openui:${cacheHash(untrack(() => props.code.slice(0, 120)))}`
  /** The card's state identity (its persisted $state is stored under it), unchanged: a 120-character prefix of its source. */
  const cacheId = () => (props.streaming ? mountSkeletonId : `openui:${cacheHash(props.code.slice(0, 120))}`)
  /**
   * Where the card's height and column are cached. Two cards often open with the same 120 characters, so the prefix
   * would hand one card the other's height: the host's (message, segment) is the key, and without it the whole source.
   */
  const layoutKey = createMemo(() => {
    if (props.messageKey !== undefined) return `openui:${props.messageKey}:${props.segmentIndex ?? 0}`
    return props.streaming ? mountSkeletonId : `openui:${cacheHash(props.code)}`
  })
  const reserved = () => readCachedHeight(layoutKey())
  const wide = () => readOpenUIWide(layoutKey()) ?? Boolean(props.streaming)

  return (
    <Show
      when={rendererMod()}
      fallback={
        <Show
          when={!loadFailed()}
          fallback={
            <p class="rounded-xl bg-surface-panel px-3.5 py-2.5 text-caption text-secondary shadow-sm">
              Couldn&apos;t load interactive visual. Refresh the page to retry.
            </p>
          }
        >
          <OpenUICardSkeleton id={mountSkeletonId} height={reserved()} wide={wide()} />
        </Show>
      }
    >
      {(mod) => {
        const Comp = mod().OpenUIRenderer
        return (
          <Comp
            code={props.code}
            streaming={props.streaming}
            cacheId={cacheId()}
            layoutKey={layoutKey()}
            sessionId={props.sessionId}
            onSend={props.onSend}
          />
        )
      }}
    </Show>
  )
}
