import { Panes } from "./shell/panes"
import { createEffect, createSignal, Show, untrack } from "solid-js"
import { Dynamic, type JSX } from "@solidjs/web"
import { opening } from "./chat/lightbox-state"
import { app, boot } from "./state/app"
import { bootWorkspaceFixtures } from "./workspace/boot"
import { Sidebar } from "./shell/sidebar"
import { narrow } from "./lib/narrow"
import { Gate } from "./shell/gate"
import { Shortcuts } from "./shell/shortcuts"
import { Toaster } from "~/components/ui/toast"
import { lazyModule } from "~/lib/lazy"
import { loadMarkdownWords } from "~/components/chat/markdownRenderer"
import { Palette } from "./shell/palette"
import { Router } from "./router"
import { Boundary } from "./shell/boundary"
import { ThreadMenu } from "./shell/thread-menu"
import { ConfirmDialogHost } from "./shell/confirm-dialog"
import { IconPicker } from "./shell/icon-picker"
import { NewChannel } from "./shell/new-channel"
import { Instructions } from "./shell/instructions"

/** The viewer is its own chunk: it loads once the app is idle, or at once if something opens before that. */
const [Viewer, setViewer] = createSignal<() => JSX.Element>()
const loadViewer = lazyModule(() => import("./chat/lightbox").then((module) => void setViewer(() => module.Lightbox)))

// The first chat's markdown renderer and editor load while the app is idle, not on the first click.
const idle = (run: () => void) => (typeof requestIdleCallback === "function" ? requestIdleCallback(run, { timeout: 2000 }) : setTimeout(run, 300)) // lint-tokens-ignore: an idle-callback fallback for background work, not a wait anyone sees
idle(() => {
  void loadMarkdownWords()
  void import("./chat/editor-kit")
})

function Shell(props: { children?: JSX.Element }) {
  createEffect(opening, (open) => {
    if (open && !untrack(Viewer)) void loadViewer()
  })
  return (
    <div class="relative flex h-full overflow-hidden bg-page" data-narrow={narrow() ? "" : undefined}>
      <a class="fixed start-3 top-3 z-20 -translate-x-[200vw] rounded-md bg-surface-panel px-3 py-1.5 text-primary text-body no-underline focus-visible:translate-x-0" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())}>
        Skip to chat
      </a>
      <Boundary surface="sidebar">
        <Sidebar />
      </Boundary>
      {props.children}
      <Panes />
      <Shortcuts />
      <Toaster />
      <Palette />
      {/* The sidebar's menu and dialogs live here, not in its <aside>, which turns inert when it collapses. */}
      <ThreadMenu />
      <IconPicker />
      <NewChannel />
      <Instructions />
      <ConfirmDialogHost />
      <Show when={Viewer()}>{(viewer) => <Dynamic component={viewer()} />}</Show>
      <Show when={app.connection === "unauthorized"}>
        <Gate />
      </Show>
    </div>
  )
}

export function App() {
  void bootWorkspaceFixtures().then(() => boot())
  return <Router>{(props) => <Shell>{props.children}</Shell>}</Router>
}
