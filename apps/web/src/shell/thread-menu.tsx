import { keysFor } from "./hotkeys"
import { stackedThreadToast, toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { createSignal, Show } from "solid-js"
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemLabel, MenuSeparator, MenuShortcut, MenuSub, MenuSubContent, MenuSubTrigger } from "~/components/ui/menu"
import { useNavigate, useParams } from "@solidjs/router"
import { Icon, type IconName } from "~/components/ui/icon"
import { app, deleteThread, pinThread, refreshSessions, titleOf, updateThread, type Session } from "../state/app"
import { requestConfirmDialog } from "@tock/client/confirmDialog"
import { Input } from "~/components/ui/field"
import { ackOn } from "../lib/ack"
import { DoneItem } from "../chat/done-item"
import { announce } from "./announce"
import { sidebarOpen } from "./sidebar"
import { narrow } from "./narrow"

export const threadMenu = createMenuController<Session>()

const [renaming, setRenaming] = createSignal<string>()
export { renaming, setRenaming }

/** Rows chosen with ⌘/Ctrl or Shift click, for the bulk bar. */
export const [selected, setSelected] = createSignal<readonly string[]>([])
/** Chats deleted in the last ten seconds: hidden now, gone for good when the Undo toast runs out. */
export const [doomed, setDoomed] = createSignal<readonly string[]>([])
export const [moving, setMoving] = createSignal<Session>()

const entering = new Set<string>()
/** True once for a chat coming back into the list (unpin, undo), so its row can grow back in. */
export const takeEntering = (id: string) => entering.delete(id)
const markEntering = (ids: readonly string[]) => ids.forEach((id) => entering.add(id))

type Go = (to: string) => void

const wrapOf = (id: string) => document.querySelector<HTMLElement>(`[data-row-wrap][data-id="${id}"]`)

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

/**
 * t3code's thread undo notice (t3code:hooks/showThreadUndoNotice, sidebar/SidebarThreadUndoNotice): settling, snoozing
 * or deleting acts at once, the row leaves for its new place, and the sidebar footer says what happened with Undo (⌘Z)
 * beside it until the window runs out. Nothing lingers in the list.
 */
export interface UndoNotice {
  readonly action: "Settled" | "Snoozed" | "Deleted"
  readonly count: number
  readonly undo: () => void
}
export const [undoNotice, setUndoNotice] = createSignal<UndoNotice>()
let noticeTimer: ReturnType<typeof setTimeout> | undefined
let noticeExpire: (() => void) | undefined
function notify(notice: UndoNotice, ms: number, expire?: () => void) {
  clearTimeout(noticeTimer)
  noticeExpire?.()
  noticeExpire = expire
  setUndoNotice(notice)
  const said = notice.action + (notice.count > 1 ? " " + notice.count : "")
  announce(said + ". Press Command Z to undo.")
  // With the sidebar hidden its footer can't say it, so a toast does, with the same Undo.
  if (!sidebarOpen() && !narrow()) toast({ id: "undo", type: "info", title: said, duration: ms, action: { label: "Undo", onAction: () => void undoNewestRow() } })
  noticeTimer = setTimeout(() => {
    setUndoNotice(undefined)
    toast.dismiss("undo")
    noticeExpire?.()
    noticeExpire = undefined
  }, ms)
}
/** Undo the latest thread action (the footer's Undo, its toast and ⌘Z). */
export function undoNewestRow(): boolean {
  const notice = undoNotice()
  if (!notice) return false
  clearTimeout(noticeTimer)
  noticeExpire = undefined
  setUndoNotice(undefined)
  toast.dismiss("undo")
  notice.undo()
  return true
}

export function pin(session: Session) {
  leaveList([session.id], () => void pinThread(session.id))
  announce("Pinned " + titleOf(session))
}

export function unpin(session: Session) {
  markEntering([session.id])
  void updateThread(session.id, { pinned: false })
}

const leave = (ids: readonly string[], current: string | undefined, navigate: Go) => {
  if (current && ids.includes(current)) navigate("/")
}

export function archive(sessions: readonly Session[], current: string | undefined, navigate: Go) {
  const ids = sessions.map((session) => session.id)
  leave(ids, current, navigate)
  for (const id of ids) void updateThread(id, { archived: true })
  notify({ action: "Settled", count: ids.length, undo: () => ids.forEach((id) => void updateThread(id, { archived: false })) }, behavior.linger.undo)
}

export function remove(sessions: readonly Session[], current: string | undefined, navigate: Go) {
  const ids = sessions.map((session) => session.id)
  leave(ids, current, navigate)
  setDoomed((list) => [...list, ...ids])
  const finish = (id: string) => {
    if (!doomed().includes(id)) return
    setDoomed((list) => list.filter((thread) => thread !== id))
    void deleteThread(id)
  }
  notify(
    { action: "Deleted", count: ids.length, undo: () => setDoomed((list) => list.filter((thread) => !ids.includes(thread))) },
    behavior.linger.delete,
    () => ids.forEach(finish),
  )
}

/** Delete forever asks first, through t3code's confirm dialog (t3code hooks/useThreadActions confirmAndDeleteThread). */
export async function askForever(session: Session, current: string | undefined, navigate: Go) {
  const confirmed = await requestConfirmDialog([`Delete thread "${titleOf(session)}"?`, "This permanently clears conversation history for this thread."].join("\n"), { variant: "destructive" })
  if (!confirmed) return
  leave([session.id], current, navigate)
  leaveList([session.id], () => deleteForever(session))
}

/** t3code Sidebar.tsx: a failed delete keeps the thread and says why in a stacked error toast, with Retry. */
function deleteForever(session: Session) {
  void deleteThread(session.id).then((error) => {
    if (!error) return refreshSessions()
    toast(
      stackedThreadToast({
        type: "error",
        title: "Couldn’t delete channel",
        description: `${titleOf(session)} is still here. Check your connection and try again.`,
        data: { detail: error.message },
        action: { label: "Retry", onAction: () => deleteForever(session) },
      }),
    )
  })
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

export const markRead = (sessions: readonly Session[]) => sessions.forEach((session) => void updateThread(session.id, { unread: false }))

const HOUR = 3_600_000
const snoozes: Record<string, { label: string; until: () => number }> = {
  hour: { label: "for an hour", until: () => Date.now() + HOUR },
  tonight: {
    label: "until tonight",
    until: () => {
      const at = new Date()
      at.setHours(19, 0, 0, 0)
      return at.getTime() > Date.now() ? at.getTime() : at.getTime() + 24 * HOUR
    },
  },
  tomorrow: {
    label: "until tomorrow",
    until: () => {
      const at = new Date(Date.now() + 24 * HOUR)
      at.setHours(9, 0, 0, 0)
      return at.getTime()
    },
  },
  week: {
    label: "until next week",
    until: () => {
      const at = new Date()
      at.setDate(at.getDate() + ((8 - at.getDay()) % 7 || 7))
      at.setHours(9, 0, 0, 0)
      return at.getTime()
    },
  },
}

export function snooze(session: Session, which: string, current: string | undefined, navigate: Go) {
  const pick = snoozes[which]
  if (!pick) return
  leave([session.id], current, navigate)
  void updateThread(session.id, { snoozedUntil: pick.until() })
  notify({ action: "Snoozed", count: 1, undo: () => void updateThread(session.id, { snoozedUntil: null }) }, behavior.linger.undo)
}

/** Rename, pin, unread, archive and copy link: shared by the row menu, the pins and the keyboard shortcuts. */
export function threadAction(action: string, session: Session, current: string | undefined, navigate: Go) {
  if (action === "rename") setRenaming(session.id)
  if (action === "pin") session.meta.pinned ? unpin(session) : pin(session)
  if (action === "unread") void updateThread(session.id, { unread: !session.meta.unread })
  if (action === "archive") session.meta.archived ? (markEntering([session.id]), void updateThread(session.id, { archived: false })) : archive([session], current, navigate)
  if (action === "delete") remove([session], current, navigate)
  if (action === "move") setMoving(session)
  if (action.startsWith("snooze:")) snooze(session, action.slice("snooze:".length), current, navigate)
  if (action === "link") {
    const url = `${location.origin}/t/${session.id}`
    // The row whose link it is says so (a ring and a squash); a failure is t3code's copyThreadReference toast.
    void navigator.clipboard.writeText(url).then(
      () => ackOn(wrapOf(session.id), "Link copied"),
      (error: unknown) => toast(stackedThreadToast({ type: "error", title: "Couldn’t copy link", description: "Your browser didn’t allow copying. Try again.", data: error instanceof Error ? { detail: error.message } : {} })),
    )
  }
}

/** Menu key hints come from the one hotkey registry, so they read ⌘U on a Mac and Ctrl+U elsewhere and never drift from the binding. */
const keyText = (ids: Parameters<typeof keysFor>[0]) => {
  const parts = keysFor(ids)
  return parts.every((part) => part.length === 1) ? parts.join("") : parts.join("+")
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

const bulk = (session: Session) => selected().length > 1 && selected().includes(session.id)
const chosen = () => app.sessions.filter((session) => selected().includes(session.id))

export function ThreadMenu() {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()

  const run = (action: string) => {
    const session = threadMenu.getPayload()
    if (!session) return
    if (action === "bulk:archive") return archive(chosen(), params.id, navigate), setSelected([])
    if (action === "bulk:read") return markRead(chosen()), setSelected([])
    if (action === "bulk:delete") return remove(chosen(), params.id, navigate), setSelected([])
    if (action === "forever") return void askForever(session, params.id, navigate)
    threadAction(action, session, params.id, navigate)
  }

  return (
    <>
      <Menu controller={threadMenu} onAction={(value) => run(String(value))}>
        <MenuContent<Session> align="start">
          {(state) => (
            <Show when={state.payload}>
              {(session) => (
                <Show
                  when={!bulk(session())}
                  fallback={
                    <>
                      <Item value="bulk:archive" icon="archive" label={`Settle ${selected().length} Chats`} />
                      <Item value="bulk:read" icon="circle" label="Mark as Read" />
                      <MenuSeparator />
                      <Item value="bulk:delete" icon="trash" label={`Delete ${selected().length} Chats`} danger />
                    </>
                  }
                >
                  <Show
                    when={!session().meta.archived}
                    fallback={
                      <>
                        <Item value="archive" icon="arrow-counter-clockwise" label="Un-settle" />
                        <MenuSeparator />
                        <Item value="forever" icon="trash" label="Delete Forever" danger />
                      </>
                    }
                  >
                    <Item value="rename" icon="pencil-simple" label="Rename…" keys="↵" />
                    <Item value="pin" icon={session().meta.pinned ? "push-pin-slash" : "push-pin"} label={session().meta.pinned ? "Unpin" : "Pin"} />
                    <Item value="unread" icon="circle" label={session().meta.unread ? "Mark as Read" : "Mark as Unread"} keys={keyText(["chat.unread"])} />
                    <MenuSub delay={behavior.submenuRestMs}>
                      <MenuSubTrigger>
                        <Icon name="bell-slash" />
                        <MenuItemLabel>Snooze</MenuItemLabel>
                      </MenuSubTrigger>
                      <MenuSubContent>
                        <Item value="snooze:hour" label="1 Hour" />
                        <Item value="snooze:tonight" label="Tonight" />
                        <Item value="snooze:tomorrow" label="Tomorrow" />
                        <Item value="snooze:week" label="Next Week" />
                      </MenuSubContent>
                    </MenuSub>
                    <Item value="move" icon="folder-simple" label="Move to…" />
                    <DoneItem value="link" icon="link-simple" label="Copy Link" done="Link copied" failed="Couldn’t copy" run={() => navigator.clipboard.writeText(`${location.origin}/t/${session().id}`)} close={() => void threadMenu.close()} />
                    <MenuSeparator />
                    <Item value="archive" icon="check" label="Settle" keys={keyText(["chat.archive"])} />
                    <Item value="delete" icon="trash" label="Delete" danger />
                  </Show>
                </Show>
              )}
            </Show>
          )}
        </MenuContent>
      </Menu>

    </>
  )
}
