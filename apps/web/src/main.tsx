import "@fontsource-variable/inter"
import "./index.css"
import { render } from "@solidjs/web"
import { installLiveResize } from "./shell/resize"
import { App } from "./app"
import { reportVitals } from "./lib/vitals"
import { trackModality } from "./lib/modality"
import { applyContextChipPalette } from "./lib/context-chips"
import { installServiceWorker } from "./lib/update"

trackModality()
applyContextChipPalette()
const root = document.getElementById("app")!
try {
  render(() => <App />, root)
} finally {
  // t3code hands the splash over to the app on the first committed frame; a thrown render drops it too, so the error is visible.
  requestAnimationFrame(() => document.getElementById("boot-shell")?.remove())
}
installLiveResize()
reportVitals()
if (import.meta.env.PROD) installServiceWorker()
