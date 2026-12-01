import { createSignal, Show } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { Icon } from "~/components/ui/icon"
import { TockIcon } from "~/components/ui/tock-icon"
import { Orb } from "~/components/ui/orb"
import { createHoverCardController, HoverCard, HoverCardContent } from "~/components/ui/popover"
import { PeekBody, peekCard } from "~/components/ui/peek"
import { behavior } from "~/lib/behavior"
import { glyphOf } from "../lib/glyph"
import { shortTime } from "../lib/time"
import { minute } from "../lib/clock"
import { peekLines, titleOf, type PeekLine, type Session } from "../state/app"

/** side: beside the sidebar, level with a roster row. below: under a pin, over the roster. */
type Place = "side" | "below"

/** One peek for every sidebar row and pin, opened by the rows through a controller and kept up while moving between them. */
const card = createHoverCardController<Session>()
const [lines, setLines] = createSignal<readonly PeekLine[]>([])
const [open, setOpen] = createSignal(false)
const [place, setPlace] = createSignal<Place>("side")
let timer: ReturnType<typeof setTimeout> | undefined
let warm = false
let over = false
let shownId: string | undefined
let hovered: { session: Session; row: HTMLElement; place: Place } | undefined

async function show(session: Session, row: HTMLElement, where: Place) {
  const loaded = await peekLines(session.id)
  if (hovered?.session.id !== session.id && !open()) return
  const swapping = open() && shownId !== undefined && shownId !== session.id
  setLines(loaded)
  setPlace(where)
  shownId = session.id
  warm = true
  void card.open({ payload: session, anchor: row })
  // Peek keeps its own swap (a Tock feature the user kept): the new chat's lines come up out of a 2px blur in 220ms.
  if (swapping) queueMicrotask(() => document.querySelector("[data-slot=peek-body]")?.animate([{ opacity: 0.35, filter: "blur(2px)" }, { opacity: 1, filter: "blur(0px)" }], { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }))
}

/** Resting on a row shows its peek; once one is open, moving to the next row swaps it in place. */
export function peekEnter(session: Session, row: HTMLElement, where: Place = "side") {
  hovered = { session, row, place: where }
  clearTimeout(timer)
  timer = setTimeout(() => void show(session, row, where), warm || open() ? behavior.peek.swapMs : behavior.peek.restMs)
}

export function peekLeave() {
  hovered = undefined
  clearTimeout(timer)
  timer = setTimeout(() => !over && hidePeek(), behavior.peek.leaveMs)
}

export function hidePeek() {
  clearTimeout(timer)
  if (!open()) return
  shownId = undefined
  void card.close()
  setTimeout(() => (warm = open()), behavior.peek.coolMs)
}

/** Space toggles the peek for the row under the pointer, or the open chat. */
export function peekToggle(fallback: { session: Session; row: HTMLElement } | undefined) {
  if (open()) return hidePeek()
  const target = hovered ?? fallback
  if (target) void show(target.session, target.row, hovered?.place ?? "side")
}

export const peeking = () => open()

export function Peek() {
  const navigate = useNavigate()
  return (
    <HoverCard controller={card} onOpenChange={setOpen}>
      <HoverCardContent<Session>
        side={place() === "below" ? "bottom" : "right"}
        align="start"
        class={peekCard}
        data-peek=""
        onPointerEnter={() => ((over = true), clearTimeout(timer))}
        onPointerLeave={() => ((over = false), peekLeave())}
      >
        {(state: { payload?: Session }) => (
          <Show when={state.payload}>
            {(session) => (
              <PeekBody
                icon={
                  <span class={"grid size-4 place-items-center " + glyphOf(session()).hue}>
                    <TockIcon name={glyphOf(session()).icon} color={glyphOf(session()).tone} size={16} />
                  </span>
                }
                title={titleOf(session())}
                meta={
                  <Show when={session().busy} fallback={shortTime(session().updatedAt, minute())}>
                    <Orb status="working" />
                    Working
                  </Show>
                }
                lines={lines()}
                foot={
                  <>
                    <span>
                      <Icon class="size-3" name="folder-simple" />
                      {session().meta.folder ?? "No folder"}
                    </span>
                    <span>
                      <Icon class="size-3" name="cloud" />
                      In the cloud
                    </span>
                    <span class="ml-auto">Click to open</span>
                  </>
                }
                onOpen={() => (navigate("/t/" + session().id), hidePeek())}
              />
            )}
          </Show>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
