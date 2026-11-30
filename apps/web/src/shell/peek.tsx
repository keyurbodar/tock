import { createSignal, For, Show } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { Icon } from "@tock/ui/icon"
import { TockIcon } from "@tock/ui/tock-icon"
import { Orb } from "@tock/ui/orb"
import { createHoverCardController, HoverCard, HoverCardContent } from "@tock/ui/popover"
import { behavior } from "@tock/tokens/cds"
import { glyphOf } from "../lib/glyph"
import { shortTime } from "../lib/time"
import { minute } from "../lib/clock"
import { peekLines, titleOf, type PeekLine, type Session } from "../state/app"

type Place = "side" | "below"

/** One preview card for every sidebar row and pin (Capy's row hover card), opened by the rows through a controller. */
const card = createHoverCardController<Session>()
const [lines, setLines] = createSignal<readonly PeekLine[]>([])
const [open, setOpen] = createSignal(false)
let timer: ReturnType<typeof setTimeout> | undefined
let warm = false
let over = false
let hovered: { session: Session; row: HTMLElement; place: Place } | undefined

async function show(session: Session, row: HTMLElement, place: Place) {
  const loaded = await peekLines(session.id)
  if (hovered?.session.id !== session.id && !open()) return
  setLines(loaded)
  warm = true
  void card.open({ payload: session, anchor: row })
  void place
}

/** Resting on a row shows its preview; once one is open, moving to the next row swaps it in place. */
export function peekEnter(session: Session, row: HTMLElement, place: Place = "side") {
  hovered = { session, row, place }
  clearTimeout(timer)
  timer = setTimeout(() => void show(session, row, place), warm || open() ? behavior.peek.swapMs : behavior.peek.restMs)
}

export function peekLeave() {
  hovered = undefined
  clearTimeout(timer)
  timer = setTimeout(() => !over && hidePeek(), behavior.peek.leaveMs)
}

export function hidePeek() {
  clearTimeout(timer)
  if (!open()) return
  void card.close()
  setTimeout(() => (warm = open()), behavior.peek.coolMs)
}

/** Space toggles the preview for the row under the pointer, or the open chat. */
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
      <HoverCardContent<Session> side="right" align="start" class="flex w-xs flex-col gap-2 p-3" onPointerEnter={() => ((over = true), clearTimeout(timer))} onPointerLeave={() => ((over = false), peekLeave())}>
        {(state: { payload?: Session }) => (
          <Show when={state.payload}>
            {(session) => (
              <div class="flex cursor-pointer flex-col gap-2" role="link" tabindex="0" onClick={() => (navigate("/t/" + session().id), hidePeek())}>
                <div class="flex min-w-0 items-center gap-2 text-sm">
                  <span class={"flex size-icon-base flex-none items-center justify-center " + glyphOf(session()).hue}>
                    <TockIcon name={glyphOf(session()).icon} color={glyphOf(session()).tone} size={16} />
                  </span>
                  <b class="min-w-0 flex-1 truncate font-medium text-foreground">{titleOf(session())}</b>
                  <Show when={session().busy} fallback={<span class="flex-none text-xs text-muted-foreground-2 tabular-nums">{shortTime(session().updatedAt, minute())}</span>}>
                    <Orb status="working" />
                  </Show>
                </div>
                <div class="flex flex-col gap-1.5">
                  <Show when={lines().length > 0} fallback={<span class="text-xs text-muted-foreground-2">No messages yet</span>}>
                    <For each={lines()} keyed={(line) => line.key}>
                      {(line) => (
                        <p dir="auto" class={"line-clamp-3 text-xs " + (line().me ? "text-foreground" : "text-muted-foreground-1")}>
                          <Show when={line().quote}>{(quote) => <span class="mb-0.5 block truncate text-muted-foreground-2">↩ {quote().author}: {quote().excerpt}</span>}</Show>
                          {line().text}
                        </p>
                      )}
                    </For>
                  </Show>
                </div>
                <div class="flex items-center gap-3 border-t border-border-1 pt-2 text-2xs text-muted-foreground-2">
                  <span class="inline-flex items-center gap-1">
                    <Icon name="folder-simple" size="chip" />
                    {session().meta.folder ?? "No folder"}
                  </span>
                  <span class="ml-auto">Click to open</span>
                </div>
              </div>
            )}
          </Show>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
