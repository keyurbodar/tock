import "@fontsource-variable/inter"
import "./styles/app.css"
import { render } from "@solidjs/web"
import { installAnimationSync, installEdgeFade, installGrow, installKeyboardInstant, installLiveResize, installTooltips } from "~/lib/motion"
import { App } from "./app"
import { reportVitals } from "./lib/vitals"
import { trackModality } from "./lib/modality"
import { installServiceWorker } from "./lib/update"

trackModality()
render(() => <App />, document.getElementById("app")!)
installGrow()
installEdgeFade()
installTooltips()
installAnimationSync()
installLiveResize()
installKeyboardInstant()
reportVitals()
if (import.meta.env.PROD) installServiceWorker()
