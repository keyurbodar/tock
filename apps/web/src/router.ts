import { lazy } from "solid-js"
import { createRouter, intentPreload } from "@solidjs/router"

const loadThreadChunk = () => import("./chat/thread")

/** Lazy-split route components so thread/composer/transcript JS stays out of the initial shell chunk. */
export const HomeRoute = lazy(loadThreadChunk, { export: "Home" })
export const ThreadRoute = lazy(loadThreadChunk, { export: "Thread" })

/** Eagerly prefetch the thread route chunk in parallel with boot so first render and switches stay instant. */
export function prefetchThreadRoute(): Promise<unknown> {
  return ThreadRoute.preload()
}

// No route-level preload: @solidjs/router runs a route's preload on every navigation, not only on intent, and it fetched
// a chat's whole history a second time behind the subscribe that the chat itself issues (t3code's routes load nothing and
// let the thread's own subscription seed the store). Warming a chat before it opens is intent-only, below.
export const Router = createRouter({
  routes: [
    { path: "/", component: HomeRoute },
    { path: "/t/:id", component: ThreadRoute },
  ],
  preloadLinks: intentPreload({ delay: 0 }),
})
