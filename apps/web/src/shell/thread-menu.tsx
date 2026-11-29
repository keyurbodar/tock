import { keysFor } from "./hotkeys"
import { createSignal, Show } from "solid-js"
import { afterLayout, animate } from "@tock/ui/motion"
import { MorphIcon } from "@tock/ui/morph-icon"
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger } from "@ui-sdk/solid/menu"
import { useNavigate, useParams } from "@solidjs/router"
import { Icon, type IconName } from "@tock/ui/icon"
import { tokens } from "@tock/tokens"
import { app, deleteThread, pinThread, titleOf, updateThread, type Session } from "../state/app"
import { ackOn } from "../lib/ack"
import { DoneItem } from "../chat/done-item"
import { announce } from "./announce"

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

let flight: { id: string; from: DOMRect; glyph: string } | undefined
/** Where a pinned chat's glyph flew from, read once by the pin circle it lands in. */
export function takeFlight(id: string) {
  const found = flight?.id === id ? flight : undefined
  if (found) flight = undefined
  return found
}

type Go = (to: string) => void

const wrapOf = (id: string) => document.querySelector<HTMLElement>(`.tds-row-wrap[data-id="${id}"]`)

/**
 * Fade the leaving rows, remove them, then slide the rows below up into the gap (FLIP), as TDS px2 collapse().
 * Heights stay put so the virtual list never measures a folded row.
 */
export function leaveList(ids: readonly string[], then: () => void) {
  const wraps = ids.map(wrapOf).filter((wrap): wrap is HTMLElement => wrap !== null)
  if (!wraps.length) return then()
  const { layout, exit } = tokens.motion.duration
  const before = new Map([...document.querySelectorAll<HTMLElement>(".tds-row-wrap")].map((wrap) => [wrap.dataset.id, wrap.getBoundingClientRect().top]))
  let left = wraps.length
  const order = [...before.keys()]
  const at = Math.min(...ids.map((id) => order.indexOf(id)).filter((index) => index >= 0))
  const neighbours = [...order.slice(at + 1), ...order.slice(0, at).reverse()].filter((id): id is string => id !== undefined && !ids.includes(id))
  /** Focus was on the leaving row (or its menu, whose trigger leaves with it): hand it to the row that takes its place, never to <body>. */
  const keepFocus = () => {
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    for (const id of neighbours) {
      const row = document.querySelector<HTMLElement>(`.tds-row-wrap[data-id="${id}"] .tds-row`)
      if (row) return row.focus({ preventScroll: true })
    }
    document.querySelector<HTMLElement>(".tds-roster")?.focus({ preventScroll: true })
  }
  const done = () => {
    then()
    const settle = () => {
      keepFocus()
      for (const wrap of wraps) {
        wrap.getAnimations().forEach((animation) => animation.cancel())
        wrap.removeAttribute("data-swiping")
        wrap.removeAttribute("data-leaving")
        wrap.dataset.go = ""
        const row = wrap.querySelector<HTMLElement>(".tds-row")
        if (row) Object.assign(row.style, { transform: "", transition: "" })
        wrap.querySelectorAll<HTMLElement>(".tds-swipe-side").forEach((side) => (side.style.width = ""))
      }
      afterLayout(document.querySelector(".tds-row-wrap")?.parentElement ?? document.body, () => {
        const moved = [...document.querySelectorAll<HTMLElement>(".tds-row-wrap")].map((wrap) => {
          const from = before.get(wrap.dataset.id)
          return [wrap, from === undefined ? 0 : from - wrap.getBoundingClientRect().top] as const
        })
        for (const [wrap, delta] of moved) if (delta) animate(wrap, [{ transform: `translateY(${delta}px)` }, { transform: "none" }], { duration: layout, easing: tokens.motion.curve.std })
      })
    }
    requestAnimationFrame(settle)
  }
  for (const wrap of wraps) wrap.setAttribute("data-leaving", "")
  for (const wrap of wraps) animate(wrap, [{ opacity: 1 }, { opacity: 0 }], { duration: exit, easing: tokens.motion.curve.out, fill: "forwards" }).onfinish = () => --left || done()
}

/**
 * In-place Undo (Keyur: no toast for the click you just made). A row you archive, delete or snooze stays in its slot as
 * a slim strip that says what happened ("Archived") with Undo beside it, for the undo window; then it folds away and
 * the rows below glide up. Undo turns the strip back into the row where it was. Cmd+Z undoes the newest strip.
 */
export interface Linger {
  readonly label: string
  readonly at: number
  readonly undo?: () => void
  /** Delete forever asks in place: the strip offers Delete and Cancel instead of Undo. */
  readonly confirm?: { readonly yes: () => void; readonly no: () => void }
  readonly busy?: boolean
  readonly failed?: boolean
}
export const [lingering, setLingering] = createSignal<ReadonlyMap<string, Linger>>(new Map())
const lingerTimers = new Map<string, ReturnType<typeof setTimeout>>()
const setLinger = (id: string, value: Linger | undefined) =>
  setLingering((all) => {
    const next = new Map(all)
    if (value) next.set(id, value)
    else next.delete(id)
    return next
  })
function linger(id: string, value: Omit<Linger, "at">, ms: number | undefined, done?: () => void) {
  clearTimeout(lingerTimers.get(id))
  setLinger(id, { ...value, at: performance.now() })
  announce(value.label + (value.undo ? ". Press Command Z to undo." : ""))
  if (ms !== undefined) lingerTimers.set(id, setTimeout(() => release(id, done), ms))
}
/** The undo window ran out: the strip folds away (leaveList) and the act becomes final. */
function release(id: string, done?: () => void) {
  clearTimeout(lingerTimers.get(id))
  lingerTimers.delete(id)
  leaveList([id], () => (setLinger(id, undefined), done?.()))
}
/** Undo: the strip becomes the row again, in its slot, and squashes once so you see which. */
function restore(id: string) {
  clearTimeout(lingerTimers.get(id))
  lingerTimers.delete(id)
  setLinger(id, undefined)
  requestAnimationFrame(() => ackOn(wrapOf(id), "Restored"))
}
export function undoNewestRow(): boolean {
  const newest = [...lingering().entries()].filter(([, value]) => value.undo).sort(([, a], [, b]) => b.at - a.at)[0]
  if (!newest) return false
  newest[1].undo!()
  return true
}

export function pin(session: Session, from?: { rect: DOMRect; glyph: string }) {
  const icon = from ? undefined : wrapOf(session.id)?.querySelector(".tds-row-icon")
  const source = from ?? (icon ? { rect: icon.getBoundingClientRect(), glyph: icon.innerHTML } : undefined)
  if (source) flight = { id: session.id, from: source.rect, glyph: source.glyph }
  // The glyph flying into the pinned strip is the confirmation; nothing else appears.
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
  for (const id of ids) {
    void updateThread(id, { archived: true })
    linger(id, { label: "Archived", undo: () => (void updateThread(id, { archived: false }), restore(id)) }, tokens.motion.toast.undo)
  }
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
  for (const id of ids)
    linger(id, { label: "Deleted", undo: () => (setDoomed((list) => list.filter((thread) => thread !== id)), restore(id)) }, tokens.motion.toast.delete, () => finish(id))
}

/** Delete forever confirms in its own row (no dialog): "Delete forever?" with Delete and Cancel, then it goes. */
export function askForever(session: Session) {
  const id = session.id
  const cancel = () => restore(id)
  const yes = () => {
    linger(id, { label: "Deleting…", busy: true }, undefined)
    void Promise.resolve(deleteThread(id)).then(
      () => release(id),
      () => {
        linger(id, { label: "Couldn’t delete", failed: true }, tokens.motion.toast.error)
        requestAnimationFrame(() => ackOn(wrapOf(id), "Couldn’t delete " + titleOf(session), "no"))
      },
    )
  }
  linger(id, { label: "Delete forever?", confirm: { yes, no: cancel } }, tokens.motion.toast.delete, undefined)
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
  linger(session.id, { label: "Snoozed " + pick.label, undo: () => (void updateThread(session.id, { snoozedUntil: null }), restore(session.id)) }, tokens.motion.toast.undo)
}

/** Rename, pin, unread, archive and copy link: shared by the row menu, swipes and the keyboard shortcuts. */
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
    // The row whose link it is says so (a ring and a squash), not a toast in the corner.
    void navigator.clipboard.writeText(url).then(
      () => ackOn(wrapOf(session.id), "Link copied"),
      () => ackOn(wrapOf(session.id), "Couldn’t copy the link", "no"),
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
    <MenuItem value={props.value} class="tds-menu-item" data-danger={props.danger ? "" : undefined}>
      <Show when={props.icon}>
        {(icon) => (
          <MenuItemIcon class="tds-menu-icon">
            <MorphIcon name={icon()} size="menu" />
          </MenuItemIcon>
        )}
      </Show>
      {props.label}
      <Show when={props.keys}>
        <span class="tds-menu-keys">{props.keys}</span>
      </Show>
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
    if (action === "forever") return askForever(session)
    threadAction(action, session, params.id, navigate)
  }

  return (
    <>
      <Menu controller={threadMenu} onAction={(value) => run(String(value))}>
        <MenuContent<Session> class="tds-menu tds-over" data-edge-fade="y" align="start" sideOffset={tokens.size["menu-offset"]}>
          {(state) => (
            <Show when={state.payload}>
              {(session) => (
                <Show
                  when={!bulk(session())}
                  fallback={
                    <>
                      <Item value="bulk:archive" icon="archive" label={`Archive ${selected().length} Chats`} />
                      <Item value="bulk:read" icon="circle" label="Mark as Read" />
                      <MenuSeparator class="tds-menu-sep" />
                      <Item value="bulk:delete" icon="trash" label={`Delete ${selected().length} Chats`} danger />
                    </>
                  }
                >
                  <Show
                    when={!session().meta.archived}
                    fallback={
                      <>
                        <Item value="archive" icon="arrow-counter-clockwise" label="Unarchive" />
                        <MenuSeparator class="tds-menu-sep" />
                        <Item value="forever" icon="trash" label="Delete Forever" danger />
                      </>
                    }
                  >
                    <Item value="rename" icon="pencil-simple" label="Rename…" keys="↵" />
                    <Item value="pin" icon={session().meta.pinned ? "push-pin-slash" : "push-pin"} label={session().meta.pinned ? "Unpin" : "Pin"} />
                    <Item value="unread" icon="circle" label={session().meta.unread ? "Mark as Read" : "Mark as Unread"} keys={keyText(["chat.unread"])} />
                    <MenuSub delay={tokens.motion.duration["submenu-rest"]}>
                      <MenuSubTrigger class="tds-menu-item tds-menu-sub">
                        <span class="tds-menu-icon">
                          <Icon name="bell-slash" size="menu" />
                        </span>
                        Snooze
                        <Icon name="caret-right" size="chip" class="tds-menu-caret" />
                      </MenuSubTrigger>
                      <MenuSubContent class="tds-menu tds-menu-subcontent tds-over" data-edge-fade="y">
                        <Item value="snooze:hour" label="1 Hour" />
                        <Item value="snooze:tonight" label="Tonight" />
                        <Item value="snooze:tomorrow" label="Tomorrow" />
                        <Item value="snooze:week" label="Next Week" />
                      </MenuSubContent>
                    </MenuSub>
                    <Item value="move" icon="folder-simple" label="Move to…" />
                    <DoneItem value="link" icon="link-simple" label="Copy Link" done="Link copied" failed="Couldn’t copy" run={() => navigator.clipboard.writeText(`${location.origin}/t/${session().id}`)} close={() => void threadMenu.close()} />
                    <MenuSeparator class="tds-menu-sep" />
                    <Item value="archive" icon="archive" label="Archive" keys={keyText(["chat.archive"])} />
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
