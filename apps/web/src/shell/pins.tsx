import { For, Show, untrack } from "solid-js"
import { Input } from "~/components/ui/field"
import { Pressable } from "~/components/ui/button"
import { useNavigate, useParams } from "@solidjs/router"
import { createMenuController, Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon } from "~/components/ui/menu"
import { Icon } from "~/components/ui/icon"
import { TockIcon } from "~/components/ui/tock-icon"
import { flyTo, settleIn, shrinkAway, watchLayout } from "~/lib/motion"
import { glyphOf } from "../lib/glyph"
import { dirOf } from "../lib/dir"
import { app, pinnedSessions, preload, titleOf, updateThread, type Session } from "../state/app"
import { takeFlight, unpin } from "./thread-menu"
import { hidePeek, peekEnter, peekLeave } from "./peek"
import { Orb } from "~/components/ui/orb"
import { statusOf } from "../lib/status"

const pinStatus = (session: Session) => {
  const status = statusOf(session)
  return status === "working" || status === "needs" ? status : undefined
}
import { createSignal } from "solid-js"

const pinMenu = createMenuController<Session>()
const [renamingPin, setRenamingPin] = createSignal<string>()
export const [dropping, setDropping] = createSignal<"" | "over" | "near">("")

/** The strip's last height, so a reload reserves it while chats load and the rows below never jump when pins arrive. */
const PINS_HEIGHT = "tock.pins.height"
const reserved = () => Number(localStorage.getItem(PINS_HEIGHT)) || 0

/** The pins wrap into as many columns as the sidebar fits; when pins come, go or the columns change, every tile glides from where it was. */
function flow(box: HTMLElement) {
  // The grid itself (sidebar.css) fits as many columns of at least size.pin-tile-min as the sidebar holds and shares the
  // row live, so a drag of the sidebar edge reflows the tiles instantly, in the same frame. watchLayout only glides
  // tiles when pins come, go or are reordered, and never during a live resize, so nothing chases the pointer.
  watchLayout(box, "[data-pin]")
  const height = new ResizeObserver(() => {
    if (!box.isConnected) {
      if (app.sessionsLoaded && pinnedSessions().length === 0) localStorage.removeItem(PINS_HEIGHT)
      return height.disconnect()
    }
    if (box.querySelector("[data-pin]")) localStorage.setItem(PINS_HEIGHT, String(box.offsetHeight))
  })
  height.observe(box)
}

/** The glyph leaves the row and lands in its circle on the sheet curve, then the circle settles .8 → 1.08 → 1, as TDS px2 pin(). */
function land(circle: HTMLElement, id: string) {
  const flight = takeFlight(id)
  if (!flight) return
  circle.style.opacity = "0"
  requestAnimationFrame(() => {
    const to = circle.getBoundingClientRect()
    const ghost = document.createElement("div")
    ghost.className = "pointer-events-none fixed z-50 grid place-items-center text-foreground"
    ghost.innerHTML = flight.glyph
    Object.assign(ghost.style, { left: `${flight.from.left}px`, top: `${flight.from.top}px`, width: `${flight.from.width}px`, height: `${flight.from.height}px` })
    document.body.append(ghost)
    const dx = to.left + to.width / 2 - (flight.from.left + flight.from.width / 2)
    const dy = to.top + to.height / 2 - (flight.from.top + flight.from.height / 2)
    flyTo(ghost, dx, dy, () => {
      circle.style.opacity = ""
      settleIn(circle)
    })
  })
}

function PinLabel(props: { session: Session }) {
  let done = false
  const commit = (value: string) => {
    if (done) return
    done = true
    setRenamingPin(undefined)
    const title = value.trim()
    if (title && title !== titleOf(props.session)) void updateThread(props.session.id, { title })
  }
  return (
    <Show when={renamingPin() === props.session.id} fallback={<span class="w-full overflow-hidden whitespace-nowrap text-center text-muted-foreground text-xs [mask-image:linear-gradient(to_right,black_calc(100%-(--spacing(3))),transparent)] group-data-active/pin:text-foreground group-data-unread/pin:text-foreground group-hover/pin:text-foreground" dir={dirOf(titleOf(props.session))}>{titleOf(props.session)}</span>}>
      <Input
        bare
        data-rename=""
        class="w-full rounded-sm bg-accent text-center text-foreground text-xs caret-primary outline-none"
        ref={(el: HTMLInputElement) => queueMicrotask(() => (el.focus(), el.select()))}
        defaultValue={titleOf(props.session)}
        aria-label="Pin name"
        onClick={(e: MouseEvent) => e.stopPropagation()}
        onKeyDown={(e: KeyboardEvent) => {
          e.stopPropagation()
          if (e.key === "Enter") commit((e.currentTarget as HTMLInputElement).value)
          if (e.key === "Escape") ((done = true), setRenamingPin(undefined))
        }}
        onBlur={(e: FocusEvent) => commit((e.currentTarget as HTMLInputElement).value)}
      />
    </Show>
  )
}

/** Pinned channels as Duet tiles: a four-column grid of 18 icons over 12/16 labels, tinted by the icon colour when open. */
export function Pins(props: { show: boolean }) {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()
  const out = (session: Session, el: HTMLElement) => {
    shrinkAway(el, () => unpin(session))
  }
  return (
    <>
    <Show when={props.show && !app.sessionsLoaded && pinnedSessions().length === 0 && reserved() > 0}>
      <div data-pins="" class="mx-2.5 mt-2 grid flex-none grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2 rounded-xl" aria-busy="true" aria-label="Loading pinned channels" style={{ height: reserved() + "px" }} />
    </Show>
    <Show when={props.show && (pinnedSessions().length > 0 || dropping() !== "")}>
      <Menu
        controller={pinMenu}
        onAction={(value) => {
          const session = pinMenu.getPayload()
          if (!session) return
          if (value === "unpin") {
            const el = document.querySelector<HTMLElement>(`[data-pin][data-id="${session.id}"]`)
            return el ? out(session, el) : unpin(session)
          }
          if (value === "rename") setRenamingPin(session.id)
        }}
      >
        <div data-pins="" class="mx-2.5 mt-2 grid flex-none grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2 rounded-xl transition-[background-color,box-shadow] data-drop:bg-primary/6 data-drop:ring-1 data-drop:ring-inset data-drop:ring-primary/30" ref={flow} data-drop={dropping() === "over" ? "" : undefined} aria-label="Pinned channels">
          <For each={pinnedSessions()} keyed={(session) => session.id}>
            {(session) => (
              <MenuContextTrigger payload={session()} class="contents">
                <Pressable data-pin="" class={"group/pin flex h-16 min-w-0 flex-col items-center gap-1.5 rounded-xl bg-card px-1 pt-3 pb-2 transition-colors hover:bg-accent data-active:bg-[color-mix(in_srgb,currentColor_17%,var(--background))] data-active:hover:bg-[color-mix(in_srgb,currentColor_22%,var(--background))] " + glyphOf(session()).hue} onPointerEnter={(e) => (peekEnter(untrack(session), e.currentTarget, "side"), void preload(untrack(session).id))} onPointerLeave={() => peekLeave()} onPointerDown={() => hidePeek()} data-id={session().id} data-active={params.id === session().id ? "" : undefined} data-unread={session().meta.unread ? "" : undefined} aria-current={params.id === session().id ? "page" : undefined} aria-label={titleOf(session())} onClick={() => navigate(`/t/${session().id}`)}>
                  <i class="relative grid size-5 place-items-center" ref={(el) => land(el, session().id)}>
                    <TockIcon name={glyphOf(session()).icon} color={glyphOf(session()).tone} size={18} selected={params.id === session().id} />
                    <Show when={pinStatus(session())}>{(status) => <Orb status={status()} size="corner" class="absolute -right-1 -bottom-1" />}</Show>
                  </i>
                  <PinLabel session={session()} />
                </Pressable>
              </MenuContextTrigger>
            )}
          </For>
        </div>
        <MenuContent data-edge-fade="y">
          <MenuItem value="unpin">
            <MenuItemIcon>
              <Icon class="size-4" name="push-pin-slash" />
            </MenuItemIcon>
            Unpin
          </MenuItem>
          <MenuItem value="rename">
            <MenuItemIcon>
              <Icon class="size-4" name="pencil-simple" />
            </MenuItemIcon>
            Rename…
          </MenuItem>
        </MenuContent>
      </Menu>
    </Show>
    </>
  )
}
