import { Errored, Show } from "solid-js"
import { Button } from "~/components/ui/button"
import type { JSX } from "@solidjs/web"
import { Icon } from "~/components/ui/icon"

type Surface = "transcript" | "sidebar" | "composer"

const COPY: Record<Surface, { title: string; body: string }> = {
  transcript: { title: "That one got burnt", body: "toast couldn’t draw this chat. Your messages are safe. Try again in a moment." },
  sidebar: { title: "Your chats didn’t load", body: "Something broke while drawing the list. Try again." },
  composer: { title: "The composer hit a problem", body: "Your draft is saved. Try again to keep typing." },
}

/** Dev-only: `sessionStorage["tock.fault"] = "<surface>"` makes that surface throw once, so the verify journey can prove its boundary. */
function Fault(props: { surface: Surface }) {
  if (import.meta.env.DEV && sessionStorage.getItem("tock.fault") === props.surface) {
    sessionStorage.removeItem("tock.fault")
    throw new Error(`tock.fault: ${props.surface}`)
  }
  return null
}

/** One surface failing never takes the app with it: it shows a TDS error state with Try again, and the rest keeps working. */
export function Boundary(props: { surface: Surface; children: JSX.Element }) {
  return (
    <Errored
      fallback={(error, reset) => (
        console.error("[boundary:" + props.surface + "]", typeof error === "function" ? (error as () => unknown)() : error),
        <div class="tds-fault" role="alert" data-surface={props.surface}>
          <Show when={props.surface === "composer"} fallback={<img class="mb-1 h-auto w-[150px]" src="/brand/empty/obj-error.svg" alt="" draggable={false} />}>
            <Icon class="size-4" name="warning-circle" />
          </Show>
          <b>{COPY[props.surface].title}</b>
          <span>{COPY[props.surface].body}</span>
          <Button size="sm" variant="secondary" onClick={() => reset()}>
            Try Again
          </Button>
        </div>
      )}
    >
      <Fault surface={props.surface} />
      {props.children}
    </Errored>
  )
}
