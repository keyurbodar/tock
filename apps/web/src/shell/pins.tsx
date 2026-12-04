import { For, Show, untrack } from "solid-js"
import { Pressable } from "~/components/ui/button"
import { useNavigate, useParams } from "@solidjs/router"
import { createMenuController, Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemLabel } from "~/components/ui/menu"
import { Icon } from "~/components/ui/icon"
import { glyphOf } from "../lib/glyph"
import { dirOf } from "../lib/dir"
import { app, pinnedSessions, preload, titleOf, warmSync, type Session } from "../state/app"
import { RenameField, unpin } from "./thread-menu"
import { hidePeek, peekEnter, peekLeave } from "./peek"
import { Orb } from "~/components/ui/orb"
import { statusOf } from "../lib/status"

const pinStatus = (session: Session) => {
  const status = statusOf(session)
  return status === "working" || status === "needs" ? status : undefined
}
import { createSignal } from "solid-js"
import { cn } from "~/lib/utils"
import { limits } from "~/lib/limits"

const pinMenu = createMenuController<Session>()
const [renamingPin, setRenamingPin] = createSignal<string>()
export const [dropping, setDropping] = createSignal<"" | "over" | "near">("")

/** The strip's last height, so a reload reserves it while chats load and the rows below never jump when pins arrive. */
const PINS_HEIGHT = "tock.pins.height"
const reserved = () => Number(localStorage.getItem(PINS_HEIGHT)) || 0

/** The pins wrap into as many columns as the sidebar fits; the box remembers its height so a reload reserves it. */
function flow(box: HTMLElement) {
  const height = new ResizeObserver(() => {
    if (!box.isConnected) {
      if (app.sessionsLoaded && pinnedSessions().length === 0) localStorage.removeItem(PINS_HEIGHT)
      return height.disconnect()
    }
    if (box.querySelector("[data-pin]")) localStorage.setItem(PINS_HEIGHT, String(box.offsetHeight))
  })
  height.observe(box)
}

function PinLabel(props: { session: Session }) {
  return (
    <Show when={renamingPin() === props.session.id} fallback={<span class="w-full overflow-hidden whitespace-nowrap text-center text-fg-muted text-xs [mask-image:linear-gradient(to_right,black_calc(100%-(--spacing(3))),transparent)] group-data-active/pin:text-fg group-data-unread/pin:text-fg group-hover/pin:text-fg" dir={dirOf(titleOf(props.session))}>{titleOf(props.session)}</span>}>
      <RenameField session={props.session} label="Pin name" class="w-full rounded-4 bg-surface-pressed text-center text-fg text-xs caret-link outline-none" onClose={() => setRenamingPin(undefined)} contained />
    </Show>
  )
}

/** limits pin-cols equal tiles that can shrink, so a long title never widens its column. */
const PIN_COLUMNS = "repeat(" + limits["pin-cols"] + ", minmax(0, 1fr))"

/** Pinned channels as Duet tiles: a four-column grid of 18 icons over 12/16 labels, tinted by the icon colour when open. */
export function Pins(props: { show: boolean }) {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()
  const out = (session: Session, _el: HTMLElement) => unpin(session)
  return (
    <>
    <Show when={props.show && !app.sessionsLoaded && pinnedSessions().length === 0 && reserved() > 0}>
      <div data-pins="" class="mx-(--sidebar-content-inset) mt-2 grid flex-none gap-2 rounded-12" aria-busy="true" aria-label="Loading pinned channels" style={{ height: reserved() + "px", "grid-template-columns": PIN_COLUMNS }} />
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
        <div data-pins="" class="mx-(--sidebar-content-inset) mt-2 grid flex-none gap-2 rounded-12 transition-[background-color] data-drop:bg-accent-tint" style={{ "grid-template-columns": PIN_COLUMNS }} ref={flow} data-drop={dropping() === "over" ? "" : undefined} aria-label="Pinned channels">
          <For each={pinnedSessions()} keyed={(session) => session.id}>
            {(session) => (
              <MenuContextTrigger payload={session()} class="contents">
                <Pressable data-pin="" class={cn("group/pin flex h-16 min-w-0 flex-col items-center gap-1.5 rounded-12 bg-surface-raised px-1 pt-3 pb-2 transition-[background-color,color,scale] hover:bg-surface-pressed active:scale-(--scale-press) data-active:bg-[color-mix(in_srgb,currentColor_17%,var(--color-surface))] data-active:hover:bg-[color-mix(in_srgb,currentColor_22%,var(--color-surface))]", glyphOf(session()).hue)} onPointerEnter={(e) => { const s = untrack(session); peekEnter(s, e.currentTarget, "side"); if (!warmSync(s.id)) preload(s.id) }} onPointerLeave={() => peekLeave()} onPointerDown={() => { hidePeek(); const id = untrack(session).id; if (!warmSync(id)) preload(id) }} data-id={session().id} data-active={params.id === session().id ? "" : undefined} data-unread={session().meta.unread ? "" : undefined} aria-current={params.id === session().id ? "page" : undefined} aria-label={titleOf(session())} onClick={() => { const id = untrack(session).id; warmSync(id); navigate(`/t/${id}`) }}>
                  <i class="relative grid size-5 place-items-center">
                    <Icon name={glyphOf(session()).icon} variant="duet" class="size-4.5" selected={params.id === session().id} />
                    <Show when={pinStatus(session())}>{(status) => <Orb status={status()} size="corner" class="absolute -right-1 -bottom-1" />}</Show>
                  </i>
                  <PinLabel session={session()} />
                </Pressable>
              </MenuContextTrigger>
            )}
          </For>
        </div>
        <MenuContent>
          <MenuItem value="unpin">
            <Icon name="push-pin-slash" />
            <MenuItemLabel>Unpin</MenuItemLabel>
          </MenuItem>
          <MenuItem value="rename">
            <Icon name="pencil-simple" />
            <MenuItemLabel>Rename…</MenuItemLabel>
          </MenuItem>
        </MenuContent>
      </Menu>
    </Show>
    </>
  )
}
