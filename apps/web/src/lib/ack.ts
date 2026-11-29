import { createSignal, onCleanup, type Accessor } from "solid-js"
import { ack } from "@tock/ui/motion"
import { tokens } from "@tock/tokens"
import { announce } from "../shell/announce"

/**
 * The control answers for itself (Keyur: morph the thing you pressed, add no layer). An ack is a short-lived state on the
 * control: while it is on, the control shows its done form (Copy turns into a check and "Copied", Download into
 * "Saved"), the press gets a physical answer (ack.yes or ack.no), and a screen reader hears the same words a toast would
 * have said. Firing again restarts the hold, so double copies never flicker.
 */
export function createAck(hold = tokens.motion.duration["ack-hold"]): readonly [Accessor<"yes" | "no" | undefined>, (el: Element | null | undefined, result: "yes" | "no", spoken?: string) => void] {
  const [state, setState] = createSignal<"yes" | "no">()
  let timer = 0
  onCleanup(() => clearTimeout(timer))
  const fire = (el: Element | null | undefined, result: "yes" | "no", spoken?: string) => {
    setState(result)
    if (el) ack[result](el)
    if (spoken) announce(spoken)
    clearTimeout(timer)
    timer = window.setTimeout(() => setState(undefined), hold)
  }
  return [state, fire] as const
}

/**
 * For a press that left no control to answer on (a menu item, gone as it closes): the thing the menu was about answers
 * instead. The link, bubble or row you right-clicked takes a soft accent ring for a beat and squashes once, and a screen
 * reader hears what happened.
 */
export function ackOn(el: Element | null | undefined, spoken: string, result: "yes" | "no" = "yes") {
  announce(spoken)
  if (!el) return
  el.setAttribute("data-acked", result)
  ack[result](el)
  setTimeout(() => el.getAttribute("data-acked") === result && el.removeAttribute("data-acked"), tokens.motion.duration["ack-hold"])
}
