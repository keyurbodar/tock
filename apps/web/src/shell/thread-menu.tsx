import { createSignal, Show } from "solid-js"
import { setInstructing } from "./instructions"
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemLabel, MenuSeparator, MenuShortcut } from "~/components/ui/menu"
import { useNavigate, useParams } from "@solidjs/router"
import { Icon, type IconName } from "~/components/ui/icon"
import {  deleteThread, refreshSessions, titleOf, updateThread, type Session } from "../state/app"
import { Input } from "~/components/ui/field"

export const threadMenu = createMenuController<Session>()

const [renaming, setRenaming] = createSignal<string>()
export { renaming, setRenaming }

/** Rows chosen with ⌘/Ctrl or Shift click, for the bulk bar. */
export const [selected, setSelected] = createSignal<readonly string[]>([])
export const [moving, setMoving] = createSignal<Session>()
/** The channel whose icon and colour are being picked. */
export const [picking, setPicking] = createSignal<Session>()

type Go = (to: string) => void

/**
 * Rows leave the list at once (t3code removes a settled or deleted row without a transition). Focus on a leaving row,
 * or on its menu, moves to the row that takes its place, never to <body>.
 */
export function leaveList(ids: readonly string[], then: () => void) {
  const order = [...document.querySelectorAll<HTMLElement>("[data-row-wrap]")].map((wrap) => wrap.dataset.id)
  const at = Math.min(...ids.map((id) => order.indexOf(id)).filter((index) => index >= 0))
  const neighbours = [...order.slice(at + 1), ...order.slice(0, at).reverse()].filter((id): id is string => id !== undefined && !ids.includes(id))
  then()
  requestAnimationFrame(() => {
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    for (const id of neighbours) {
      const row = document.querySelector<HTMLElement>(`[data-row-wrap][data-id="${id}"] [data-row]`)
      if (row) return row.focus({ preventScroll: true })
    }
    document.querySelector<HTMLElement>("[data-roster]")?.focus({ preventScroll: true })
  })
}

const leave = (ids: readonly string[], current: string | undefined, navigate: Go) => {
  if (current && ids.includes(current)) navigate("/")
}

export function remove(sessions: readonly Session[], current: string | undefined, navigate: Go) {
  const ids = sessions.map((session) => session.id)
  leave(ids, current, navigate)
  leaveList(ids, () => ids.forEach((id) => void deleteThread(id).then(() => refreshSessions())))
}

/** The inline rename of a row or a pin: Enter or leaving the field renames, Escape cancels; an unchanged or empty title is kept. */
export function RenameField(props: { session: Session; label: string; class: string; onClose: () => void; contained?: boolean }) {
  let done = false
  const commit = (value: string | undefined) => {
    if (done) return
    done = true
    props.onClose()
    const title = value?.trim()
    if (title && title !== titleOf(props.session)) void updateThread(props.session.id, { title })
  }
  return (
    <Input
      bare
      data-rename=""
      maxlength={200}
      class={props.class}
      ref={(el: HTMLInputElement) => queueMicrotask(() => (el.focus(), el.select()))}
      defaultValue={titleOf(props.session)}
      aria-label={props.label}
      onClick={(e: MouseEvent) => props.contained && e.stopPropagation()}
      onKeyDown={(e: KeyboardEvent) => {
        if (props.contained) e.stopPropagation()
        if (e.key === "Enter") commit((e.currentTarget as HTMLInputElement).value)
        if (e.key === "Escape") commit(undefined)
      }}
      onBlur={(e: FocusEvent) => commit((e.currentTarget as HTMLInputElement).value)}
    />
  )
}

/** Rename, instructions, icon, move and delete: shared by the row menu and the keyboard shortcuts. */
export function threadAction(action: string, session: Session, current: string | undefined, navigate: Go) {
  if (action === "rename") setRenaming(session.id)
  if (action === "delete") remove([session], current, navigate)
  if (action === "move") setMoving(session)
  if (action === "icon") setPicking(session)
  if (action === "instructions") setInstructing(session)
}

function Item(props: { value: string; icon?: IconName; label: string; danger?: boolean; keys?: string }) {
  return (
    <MenuItem value={props.value} variant={props.danger ? "destructive" : "default"}>
      <Show when={props.icon}>{(icon) => <Icon name={icon()} />}</Show>
      <MenuItemLabel>{props.label}</MenuItemLabel>
      <Show when={props.keys}>{(keys) => <MenuShortcut>{keys()}</MenuShortcut>}</Show>
    </MenuItem>
  )
}

export function ThreadMenu() {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()

  const run = (action: string) => {
    const session = threadMenu.getPayload()
    if (session) threadAction(action, session, params.id, navigate)
  }

  return (
    <>
      <Menu controller={threadMenu} onAction={(value) => run(String(value))}>
        <MenuContent<Session> align="start">
          {(state) => (
            <Show when={state.payload}>
                <>
                  <Item value="rename" icon="pencil-simple" label="Rename" />
                  <Item value="instructions" icon="note-pencil" label="Instructions" />
                  <Item value="icon" icon="palette" label="Change icon" />
                  <Item value="move" icon="folder-simple" label="Move to group" />
                  <MenuSeparator />
                  <Item value="delete" icon="trash" label="Delete" danger />
                </>
            </Show>
          )}
        </MenuContent>
      </Menu>

    </>
  )
}
