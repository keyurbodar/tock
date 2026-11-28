import "./styles/app.css"
import { render } from "@solidjs/web"
import { installEdgeFade, installFluidHover, installGrow, installKeyboardInstant, installLiveResize, installScrollbar, installTooltips } from "@tock/ui/motion"
import { App } from "./app"
import { reportVitals } from "./lib/vitals"
import { trackModality } from "./lib/modality"
import { installServiceWorker } from "./lib/update"

trackModality()
render(() => <App />, document.getElementById("app")!)
installFluidHover()
installGrow()
installEdgeFade()
installTooltips()
installScrollbar()
installLiveResize()
installKeyboardInstant()
reportVitals()
if (import.meta.env.PROD) installServiceWorker()
