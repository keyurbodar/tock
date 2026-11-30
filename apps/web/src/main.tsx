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
render(() => <App />, document.getElementById("app")!)
installLiveResize()
reportVitals()
if (import.meta.env.PROD) installServiceWorker()
