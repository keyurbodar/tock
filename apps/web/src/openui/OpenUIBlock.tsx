import { createSignal, Show, untrack } from "solid-js"
import { lazyModule } from "~/lib/lazy"
import { cacheHash, readCachedHeight } from "~/surface/viz-cache"
import type * as OpenUIRendererMod from "./OpenUIRenderer"
import { OpenUICardSkeleton } from "./skeletons"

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
}) {
  void loadOpenUIRenderer().catch(() => setLoadFailed(true))
  // Latch the skeleton id at mount while streaming so skullet never churns intermediate prefix hashes.
  const mountSkeletonId = `openui:${cacheHash(untrack(() => props.code.slice(0, 120)))}`
  const cacheId = () => (props.streaming ? mountSkeletonId : `openui:${cacheHash(props.code.slice(0, 120))}`)
  const reserved = () => readCachedHeight(cacheId())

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
          <OpenUICardSkeleton id={mountSkeletonId} height={reserved()} />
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
            sessionId={props.sessionId}
            onSend={props.onSend}
          />
        )
      }}
    </Show>
  )
}
