import { initPush } from "./lib/push"
import { createEffect, createSignal, Show, untrack } from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import { opening } from "./chat/lightbox-state"
import { app, boot } from "./state/app"
import { Centre } from "./shell/centre"
import { loadNotes } from "./state/notes"
import { Sidebar } from "./shell/sidebar"
import { narrow } from "./shell/narrow"
import { Gate } from "./shell/gate"
import { Shortcuts } from "./shell/shortcuts"
import { Toaster } from "~/components/ui/toast"
import { SharedTooltipProvider } from "~/components/ui/shared-tooltip"
import { lazyModule } from "~/lib/lazy"
import { closeOpenedThreadToasts } from "./shell/thread-notifications"
import { useLocation } from "@solidjs/router"
import { Palette } from "./shell/palette"
import { Router } from "./router"
import { Boundary } from "./shell/boundary"
import { HotkeysProvider } from "@tanstack/solid-hotkeys"
import { appHotkeys } from "./shell/hotkeys"

/** The viewer is its own chunk: it loads once the app is idle, or at once if something opens before that. */
const [Viewer, setViewer] = createSignal<() => JSX.Element>()
const loadViewer = lazyModule(() => import("./chat/lightbox").then((module) => void setViewer(() => module.Lightbox)))

function Shell(props: { children?: JSX.Element }) {
  createEffect(opening, (open) => {
    if (open && !untrack(Viewer)) void loadViewer()
  })
  const location = useLocation()
  createEffect(() => location.pathname, closeOpenedThreadToasts)
  return (
    // t3code's root mounts one shared tooltip for every trigger: a tooltip per trigger made opening a chat pay for
    // tooltips nobody hovers (t3code:apps/web/src/routes/__root.tsx:147-151).
    <SharedTooltipProvider>
    <div class="relative flex h-full overflow-hidden bg-background" data-narrow={narrow() ? "" : undefined}>
      <a class="fixed start-3 top-3 z-[150] -translate-x-[200vw] rounded-md bg-popover px-3 py-1.5 text-foreground text-sm no-underline focus-visible:translate-x-0" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())}>
        Skip to chat
      </a>
      <Centre />
      <Boundary surface="sidebar">
        <Sidebar />
      </Boundary>
      {props.children}
      <Shortcuts />
      <Toaster />
      <Palette />
      <Show when={Viewer()}>{(viewer) => <Dynamic component={viewer()} />}</Show>
      <Show when={app.connection === "unauthorized"}>
        <Gate />
      </Show>
    </div>
    </SharedTooltipProvider>
  )
}

export function App() {
  void boot()
  void loadNotes()
  void initPush()
  return (
    <HotkeysProvider appHotkeys={appHotkeys} defaultOptions={{ hotkey: { ignoreDefaultPrevented: true } }}>
      <Router>{(props) => <Shell>{props.children}</Shell>}</Router>
    </HotkeysProvider>
  )
}
