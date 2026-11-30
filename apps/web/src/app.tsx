import { initPush } from "./lib/push"
import { createEffect, createSignal, Show, untrack } from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import { opening } from "./chat/lightbox-state"
import { injectIconSprite } from "~/components/ui/icon"
import { app, boot } from "./state/app"
import { Centre } from "./shell/centre"
import { loadNotes } from "./state/notes"
import { Sidebar } from "./shell/sidebar"
import { narrow } from "./shell/narrow"
import { Gate } from "./shell/gate"
import { Shortcuts } from "./shell/shortcuts"
import { Toaster } from "~/components/ui/toast"
import { closeOpenedThreadToasts } from "./shell/thread-notifications"
import { useLocation } from "@solidjs/router"
import { Palette } from "./shell/palette"
import { Router } from "./router"
import { Boundary } from "./shell/boundary"
import { whenIdle } from "./lib/idle"
import { HotkeysProvider } from "@tanstack/solid-hotkeys"
import { appHotkeys } from "./shell/hotkeys"

/** The viewer is its own chunk: it loads once the app is idle, or at once if something opens before that. */
const [Viewer, setViewer] = createSignal<() => JSX.Element>()
const loadViewer = () => void import("./chat/lightbox").then((module) => setViewer(() => module.Lightbox))

function Shell(props: { children?: JSX.Element }) {
  whenIdle(loadViewer)
  createEffect(opening, (open) => {
    if (open && !untrack(Viewer)) loadViewer()
  })
  const location = useLocation()
  createEffect(() => location.pathname, closeOpenedThreadToasts)
  return (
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
  )
}

export function App() {
  injectIconSprite()
  void boot()
  void loadNotes()
  void initPush()
  return (
    <HotkeysProvider appHotkeys={appHotkeys} defaultOptions={{ hotkey: { ignoreDefaultPrevented: true } }}>
      <Router>{(props) => <Shell>{props.children}</Shell>}</Router>
    </HotkeysProvider>
  )
}
