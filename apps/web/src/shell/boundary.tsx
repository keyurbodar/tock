import { Errored, Show } from "solid-js"
import { Button } from "~/components/ui/button"
import type { JSX } from "@solidjs/web"
import { Icon } from "~/components/ui/icon"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty"

type Surface = "transcript" | "sidebar" | "composer"

/** Where each surface's error state sits: the transcript's and the sidebar's place, or over the composer. */
const PLACE: Record<Surface, string> = {
  transcript: "absolute inset-0 z-20 min-h-0 bg-background",
  sidebar: "w-65 flex-none bg-sidebar",
  composer: "absolute inset-x-0 bottom-0 flex-none py-4",
}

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
export function Boundary(props: { surface: Surface; hidden?: boolean; children: JSX.Element }) {
  return (
    <Errored
      fallback={(error, reset) => (
        console.error("[boundary:" + props.surface + "]", typeof error === "function" ? (error as () => unknown)() : error),
        <Empty size="compact" class={PLACE[props.surface] + (props.hidden ? " hidden" : "")}>
          <div role="alert" data-surface={props.surface} class="contents">
            <EmptyHeader>
              <EmptyMedia>
                <Show when={props.surface === "composer"} fallback={<img class="h-auto w-[150px]" src="/brand/empty/obj-error.svg" alt="" draggable={false} />}>
                  <Icon class="size-4 text-destructive" name="warning-circle" />
                </Show>
              </EmptyMedia>
              <EmptyTitle>{COPY[props.surface].title}</EmptyTitle>
              <EmptyDescription>{COPY[props.surface].body}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button size="sm" variant="secondary" onClick={() => reset()}>
                Try Again
              </Button>
            </EmptyContent>
          </div>
        </Empty>
      )}
    >
      <Fault surface={props.surface} />
      {props.children}
    </Errored>
  )
}
