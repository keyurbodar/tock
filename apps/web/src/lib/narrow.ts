import { createSignal } from "solid-js"
import { behavior } from "./behavior"

const query = typeof matchMedia === "function" ? matchMedia(`(width < ${behavior.narrowPx / 16}em)`) : null
const [narrow, setNarrow] = createSignal(query?.matches ?? false)
query?.addEventListener("change", () => setNarrow(query.matches))

/** Below this width the rail, sidebar and chat cannot all fit, so the shell shows the list on home and the chat alone on a thread. In em, so a larger reader font switches to it too. */
export { narrow }
