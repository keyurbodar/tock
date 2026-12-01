import { createSignal } from "solid-js"

const MINUTE = 60_000

/**
 * The app's clock: seconds while the tab is visible, and nothing while it is hidden. It used to be two permanent timers
 * (a 1 Hz interval created at import and a self-rearming minute timer), so every hidden tab kept waking its main thread
 * to rewrite a label nobody could see. One ticker now serves both signals, and visibilitychange re-arms it.
 */
const [now, setNow] = createSignal(Date.now())
const [minute, setMinute] = createSignal(Date.now())

let timer: ReturnType<typeof setTimeout> | undefined

const tick = () => {
  const at = Date.now()
  setNow(at)
  // Relative times ("3m", "2h") only move on the minute, so that signal is written then and not 59 times in between.
  if (at - (at % MINUTE) !== minute() - (minute() % MINUTE)) setMinute(at)
  arm()
}

const arm = () => {
  clearTimeout(timer)
  if (!document.hidden) timer = setTimeout(tick, 1000 - (Date.now() % 1000))
}

document.addEventListener("visibilitychange", () => (document.hidden ? clearTimeout(timer) : tick()))
arm()

export { minute, now }
