import { createRouter, intentPreload } from "@solidjs/router"
import { Home, Thread } from "./chat/thread"

// No route-level preload: @solidjs/router runs a route's preload on every navigation, not only on intent, and it fetched
// a chat's whole history a second time behind the subscribe that the chat itself issues (t3code's routes load nothing and
// let the thread's own subscription seed the store). Warming a chat before it opens is intent-only, below.
export const Router = createRouter({
  routes: [
    { path: "/", component: Home },
    { path: "/t/:id", component: Thread },
  ],
  preloadLinks: intentPreload({ delay: 0 }),
})
