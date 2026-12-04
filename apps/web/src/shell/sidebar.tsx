import { MAIN_THREAD_ID } from "@tock/protocol"
import { hold, stillKey } from "./resize"
import { Empty } from "../chat/empty"
import { Skeleton } from "~/components/ui/skeleton"
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { MenuTrigger } from "~/components/ui/menu"
import { Icon } from "~/components/ui/icon"
import { ORB, Orb, type OrbStatus } from "~/components/ui/orb"
import { behavior } from "~/lib/behavior"
import { limits } from "~/lib/limits"

/** The pending intent preload for the row under the pointer. */
let intent: ReturnType<typeof setTimeout> | undefined
import { Button, IconButton , Pressable } from "~/components/ui/button"
import { glyphOf } from "../lib/glyph"
import { STATUS_LABEL, statusOf } from "../lib/status"
import { ChannelFilterButton, channelView, filtering } from "./channel-filter"
import { pressable } from "../lib/keys"
import { app, newThreadId, preload, titleOf, warmSync, type Session } from "../state/app"
import { dirOf } from "../lib/dir"
import { minute } from "../lib/clock"
import { archive, doomed, markRead, pin, remove, RenameField, renaming, selected, setRenaming, setSelected, takeEntering, threadMenu, ThreadMenu, undoNewestRow, undoNotice } from "./thread-menu"
import { ConfirmDialogHost } from "./confirm-dialog"
import { dropping, Pins, setDropping } from "./pins"
import { hidePeek, Peek, peekEnter, peekLeave, peekToggle } from "./peek"
import { isListedSettledThread, settledShelfFrontier, sortSettledThreads, unloadedOlderSettledCount, wantedOlderSettledPages } from "@tock/client/state/olderSettledThreads"
import { olderSettledPages, readOlderSettledPage, retryOlderSettled } from "../state/older-settled"
import { ToastRow } from "./session-stack"
import { MoveDialog } from "./move-dialog"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { appHotkeys, typing } from "./hotkeys"
import { setPaletteOpen } from "./palette"
import { ScrollArea } from "~/components/ui/scroll-area"
import { narrow } from "./narrow"
import { setShortcutsOpen } from "./shortcuts"
import { centreOpen, setCentreOpen } from "./centre"
import { unreadNotes } from "../state/notes"
import { clampThreadSidebarWidth, resolveInitialThreadSidebarWidth, resolveThreadSidebarMaximumWidth, resolveThreadSidebarMinimumWidth } from "@tock/client/threadSidebarWidth"

/** Axis lock for row swipes: undecided inside a 10px dead zone, then x only for a clearly sideways move (1.4x), y otherwise. */
const lockAxis = (dx: number, dy: number): "x" | "y" | undefined => (Math.hypot(dx, dy) < 10 ? undefined : Math.abs(dx) > Math.abs(dy) * 1.4 ? "x" : "y")

type Shelf = "snoozed" | "settled"
type Entry = { kind: "row"; session: Session } | { kind: "shelf"; shelf: Shelf } | { kind: "archive-empty" } | { kind: "more"; count: number } | { kind: "group"; label: string }

const groupEntries = new Map<string, Entry>()
const groupEntry = (label: string): Entry => {
  let entry = groupEntries.get(label)
  if (!entry) groupEntries.set(label, (entry = { kind: "group", label }))
  return entry
}
const DAY = 86_400_000
const dayBucket = (at: number | null) => {
  const start = new Date().setHours(0, 0, 0, 0)
  if (!at || at >= start) return "Today"
  if (at >= start - DAY) return "Yesterday"
  if (at >= start - 7 * DAY) return "This week"
  if (at >= start - 30 * DAY) return "This month"
  return "Older"
}

const rowEntries = new WeakMap<Session, Entry>()
const rowEntry = (session: Session): Entry => {
  let entry = rowEntries.get(session)
  if (!entry) rowEntries.set(session, (entry = { kind: "row", session }))
  return entry
}
const ARCHIVE_EMPTY: Entry = { kind: "archive-empty" }
/** One head per shelf: the count beside it rolls in place instead of the head remounting for each new count. */
const SHELF_HEAD: Record<Shelf, Entry> = { snoozed: { kind: "shelf", shelf: "snoozed" }, settled: { kind: "shelf", shelf: "settled" } }

/** t3code Sidebar.tsx: the settled tail shows ten, and each "Show more" adds 25. */
const SETTLED_TAIL_INITIAL_COUNT = 10
const SETTLED_TAIL_PAGE_COUNT = 25

/** t3code's shelf expansion, persisted per browser: collapsed, a shelf lists only the open chat. */
const shelfOpen = (key: string) => {
  const [open, setOpen] = createSignal(localStorage.getItem(key) === "1")
  const toggle = () => {
    const next = !untrack(open)
    setOpen(next)
    try {
      localStorage.setItem(key, next ? "1" : "0")
    } catch {}
  }
  return [open, toggle] as const
}
const [settledOpen, toggleSettled] = shelfOpen("tock.sidebar.settled-expanded")
const [snoozedOpen, toggleSnoozed] = shelfOpen("tock.sidebar.snoozed-expanded")

/** t3code effectiveSnoozed: a snooze holds until it wakes, or until the chat raises its hand (it needs you). */
const snoozed = (session: Session, at: number) => (session.meta.snoozedUntil ?? 0) > at && !session.needs

const OPEN_KEY = "tock.sidebar.open"
const [sidebarOpen, setOpen] = createSignal(localStorage.getItem(OPEN_KEY) !== "0")

export const toggleSidebar = (next = !untrack(sidebarOpen)) => {
  setOpen(next)
  localStorage.setItem(OPEN_KEY, next ? "1" : "0")
  requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? "[data-sidebar-close]" : "[data-chat-header-start] > button")?.focus({ preventScroll: true }))
}
export { sidebarOpen }

/** Sidebar width, t3code's threadSidebarWidth: 16rem by default, at least 13rem, and never so wide the chat drops under
 * 40rem. The stored width is kept and the rendered one clamped, so a narrow start doesn't shrink it for good. Dragged on
 * its edge, double-click resets; persisted per browser. */
const WIDTH_KEY = "tock.sidebar.width"
const SB = behavior.sidebar
const MIN_WIDTH = resolveThreadSidebarMinimumWidth(0)
const storedWidth = Number(localStorage.getItem(WIDTH_KEY))
const [sidebarWidth, setSidebarWidth] = createSignal(resolveInitialThreadSidebarWidth(storedWidth > 0 ? storedWidth : null))
const [viewportWidth, setViewportWidth] = createSignal(innerWidth)
addEventListener("resize", () => setViewportWidth(innerWidth))
const maxWidth = () => resolveThreadSidebarMaximumWidth(viewportWidth(), MIN_WIDTH)
const clampWidth = (w: number) => Math.round(clampThreadSidebarWidth(w, MIN_WIDTH, maxWidth()))
const renderedWidth = () => clampWidth(sidebarWidth())

function ResizeHandle() {
  const [dragging, setDragging] = createSignal(false)
  let from = 0
  let base = 0
  let last = 0
  let release = () => {}
  const commit = (w: number) => {
    last = w
    setSidebarWidth(w)
  }
  return (
    <div
      class="absolute inset-y-0 right-0 z-[3] w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-border after:opacity-0 after:transition-opacity hover:after:opacity-100 hover:after:delay-(--speed-feedback) focus-visible:after:opacity-100 data-dragging:after:opacity-100 data-dragging:after:delay-(--speed-instant)"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={maxWidth()}
      aria-valuenow={renderedWidth()}
      tabindex="0"
      data-dragging={dragging() ? "" : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        from = e.clientX
        base = untrack(renderedWidth)
        last = base
        setDragging(true)
        release = hold("sidebar")
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!untrack(dragging)) return
        commit(clampWidth(base + e.clientX - from))
      }}
      onPointerUp={() => {
        if (!untrack(dragging)) return
        setDragging(false)
        release()
        localStorage.setItem(WIDTH_KEY, String(last))
      }}
      onPointerCancel={() => (setDragging(false), release())}
      onDblClick={() => (localStorage.removeItem(WIDTH_KEY), commit(resolveInitialThreadSidebarWidth(null)))}
      onKeyDown={(e) => {
        const step = e.shiftKey ? SB.bigStep : SB.step
        const next = e.key === "ArrowLeft" ? untrack(renderedWidth) - step : e.key === "ArrowRight" ? untrack(renderedWidth) + step : NaN
        if (Number.isNaN(next)) return
        e.preventDefault()
        commit(clampWidth(next))
        localStorage.setItem(WIDTH_KEY, String(last))
      }}
    />
  )
}

let suppressClick = false
const swallowClick = () => ((suppressClick = true), requestAnimationFrame(() => requestAnimationFrame(() => (suppressClick = false))))

/** t3code's sidebar row status (Sidebar.logic.ts resolveSidebarRowStatus, SidebarThreadRow topStatus): working and waiting-on-you always show; a failure or a finished run shows until it is seen. */
const orbOf = (session: Session): OrbStatus | undefined => {
  const status = statusOf(session)
  if (status === "working" || status === "needs") return status
  if (session.meta.unread) return status === "failed" ? "failed" : "done"
  return undefined
}

function Row(props: { session: Session; selected: boolean; multi: boolean; current: string | undefined; navigate: (to: string) => void }) {
  const glyph = () => glyphOf(props.session)
  let row!: HTMLDivElement
  let start: { x: number; y: number; id: number; mouse: boolean } | undefined
  let dragging = false
  let ghost: HTMLElement | undefined

  const dragStart = (e: PointerEvent) => {
    const box = row.getBoundingClientRect()
    ghost = row.cloneNode(true) as HTMLElement
    ghost.classList.add("fixed", "z-50", "pointer-events-none", "list-none", "bg-sidebar-row-active", "shadow-medium")
    Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` })
    ghost.dataset.y = String(box.top - e.clientY)
    document.body.append(ghost)
    row.style.opacity = ".3"
    setDropping("near")
    hidePeek()
  }
  const dragMove = (e: PointerEvent) => {
    if (!ghost) return
    ghost.style.top = `${e.clientY + Number(ghost.dataset.y)}px`
    const pins = document.querySelector("[data-pins]")?.getBoundingClientRect()
    setDropping(pins && e.clientY < pins.bottom ? "over" : "near")
  }
  const dragEnd = () => {
    const over = dropping() === "over"
    setDropping("")
    row.style.opacity = ""
    const g = ghost
    ghost = undefined
    if (!g) return
    g.remove()
    if (over) pin(untrack(() => props.session))
  }

  // t3code's shouldRecedeSidebarThread: a chat you are not on recedes (regular weight, 75% ink) while it works, or once it
  // is done and read; one that needs you, failed, or is unread stays medium and full ink.
  const recedes = () => !props.selected && (statusOf(props.session) === "working" || (statusOf(props.session) === "idle" && !props.session.meta.unread))
  return (
    <div
      ref={(el) => {
        if (takeEntering(props.session.id)) el.setAttribute("data-entering", "")
      }}
      data-row-wrap=""
      class="group/row relative touch-pan-y scroll-my-6 rounded-6 [contain-intrinsic-size:auto_--spacing(9)] [content-visibility:auto] data-entering:transition-[opacity,clip-path] data-entering:duration-(--speed-feedback) data-entering:starting:opacity-0 data-entering:starting:[clip-path:inset(0_0_100%_0)]"
      data-id={props.session.id}
      data-archived={props.session.meta.archived ? "" : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        hidePeek()
        e.currentTarget.querySelector<HTMLElement>("[data-row-more]")?.click()
      }}
    >
      <div
        ref={row}
        role="button"
        tabindex="0"
        data-row=""
        class="flex h-9 w-full min-w-0 cursor-pointer select-none items-center gap-2.5 overflow-hidden rounded-8 px-2.5 text-left font-medium text-sm text-fg no-underline data-recede:font-normal data-recede:text-fg-muted/75 outline-hidden [-webkit-user-drag:none] hover:bg-sidebar-row-hover hover:text-fg group-hover/row:pe-24 group-data-archived/row:group-hover/row:pe-9 group-has-[[data-row-more][aria-expanded=true]]/row:pe-24 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus data-selected:bg-sidebar-row-active data-selected:text-fg light:data-selected:ring-1 light:data-selected:ring-inset light:data-selected:ring-border/70 data-multi:bg-sidebar-row-active data-multi:text-fg light:data-multi:ring-1 light:data-multi:ring-inset light:data-multi:ring-border/70 group-data-archived/row:text-fg-muted/60 group-has-[[data-row-more][aria-expanded=true]]/row:bg-sidebar-row-hover group-has-[[data-row-more][aria-expanded=true]]/row:text-fg transition-opacity"
        draggable={false}
        data-selected={props.selected ? "" : undefined}
        data-multi={props.multi ? "" : undefined}
        data-status={statusOf(props.session) === "idle" ? undefined : statusOf(props.session)}
        data-unread={props.session.meta.unread ? "" : undefined}
        data-recede={recedes() ? "" : undefined}
        aria-current={props.selected ? "page" : undefined}
        onPointerEnter={(e) => {
          const session = untrack(() => props.session)
          peekEnter(session, e.currentTarget)
          // TanStack Router's intent preload: after 50ms on the row, cancelled if the pointer leaves first.
          clearTimeout(intent)
          intent = setTimeout(() => {
            if (!warmSync(session.id, false)) void preload(session.id)
          }, limits["preload-intent-ms"])
        }}
        onPointerLeave={() => {
          clearTimeout(intent)
          peekLeave()
        }}
        onPointerDown={(e) => {
          hidePeek()
          const id = untrack(() => props.session.id)
          if (e.button === 0 && !warmSync(id)) void preload(id)
          if (e.button !== 0 || renaming() === id) return
          if (e.pointerType !== "mouse" || untrack(() => props.session.meta.archived)) return
          start = { x: e.clientX, y: e.clientY, id: e.pointerId, mouse: true }
          dragging = false
        }}
        onPointerMove={(e) => {
          if (!start) return
          if (!dragging) {
            const axis = lockAxis(e.clientX - start.x, e.clientY - start.y)
            if (!axis) return
            if (axis === "y") {
              dragging = true
              dragStart(e)
              try {
                e.currentTarget.setPointerCapture(start.id)
              } catch {}
            } else {
              start = undefined
              return
            }
          }
          dragMove(e)
        }}
        onPointerUp={() => {
          if (dragging) {
            swallowClick()
            dragEnd()
          }
          start = undefined
          dragging = false
        }}
        onPointerCancel={() => {
          if (dragging) dragEnd()
          start = undefined
          dragging = false
        }}
        onClick={(e) => {
          if (suppressClick) return e.preventDefault()
          const id = untrack(() => props.session.id)
          if (e.metaKey || e.ctrlKey || e.shiftKey) {
            e.preventDefault()
            setSelected((list) => {
              const base = list.length === 0 && props.current && props.current !== id ? [props.current] : list
              return base.includes(id) ? base.filter((item) => item !== id) : [...base, id]
            })
            return
          }
          if (e.altKey || e.button !== 0) return
          e.preventDefault()
          if (selected().length) setSelected([])
          warmSync(id)
          props.navigate(`/t/${id}`)
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            if (renaming() === untrack(() => props.session.id)) return
            e.preventDefault()
            const id = untrack(() => props.session.id)
            warmSync(id)
            props.navigate(`/t/${id}`)
          }
        }}
        onDblClick={(e) => (e.target as HTMLElement).closest("[data-row-title]") && setRenaming(untrack(() => props.session.id))}
      >
        <span data-row-icon="" class={"grid size-4 flex-none place-items-center " + glyph().hue}>
          <Icon name={glyph().icon} variant="duet" class="size-4" selected={props.selected} />
        </span>
        <span data-row-title="" class="min-w-0 flex-1 truncate *:block *:truncate" dir={dirOf(titleOf(props.session))}>
          <Show when={renaming() === props.session.id} fallback={titleOf(props.session)}>
            <RenameField session={props.session} label="Channel name" class="-mx-1 w-full rounded-4 bg-surface-raised px-1 text-fg caret-link outline-none" onClose={() => setRenaming(undefined)} />
          </Show>
        </span>
        <span class="me-0.5 grid min-w-1.5 flex-none place-items-center transition-opacity empty:hidden group-hover/row:opacity-0 group-has-[[data-row-more][aria-expanded=true]]/row:opacity-0" skullet-ignore="">
          <Show when={orbOf(props.session)}>
            {(status) => (
              <span class={"inline-flex items-center gap-1 text-xs font-medium " + ORB[status()].class}>
                <Orb status={status()} />
                {ORB[status()].label}
              </span>
            )}
          </Show>
        </span>
      </div>
      <Show when={!props.session.meta.archived}>
        <Pressable
          data-row-settle=""
          aria-label={"Settle " + titleOf(props.session)}
          class="absolute top-1/2 right-8 inline-flex h-6 -translate-y-1/2 items-center gap-1 rounded-6 px-1.5 text-fg-muted text-xs opacity-0 outline-none transition-[opacity,background-color,color] hover:bg-surface-pressed/80 hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus group-hover/row:opacity-100"
          onClick={() => archive([untrack(() => props.session)], props.current, props.navigate)}
        >
          <Icon class="size-3" name="check" />
          Settle
        </Pressable>
      </Show>
      <MenuTrigger controller={threadMenu} payload={props.session} onPointerDown={() => hidePeek()} data-row-more="" class="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-6 text-fg-muted opacity-0 outline-none transition-[opacity,background-color,color] hover:bg-surface-pressed/80 hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus group-hover/row:opacity-100 aria-expanded:bg-surface-pressed aria-expanded:text-fg aria-expanded:opacity-100" aria-label={`Actions for ${titleOf(props.session)}`}>
        <Icon class="size-4" name="dots-three" />
      </MenuTrigger>
    </div>
  )
}

export function Sidebar() {
  const params = useParams<{ id?: string }>()
  const navigate = useNavigate()
  let roster!: HTMLDivElement
  // t3code's sections (t3code:apps/web/src/components/Sidebar.tsx useSidebarThreads, partitionSidebarThreads): pinned
  // chats are the pin strip; the list is the active chats, then the Snoozed and Settled shelves. A collapsed shelf lists
  // only the open chat; the settled tail shows ten and grows by 25, and older settled chats load from the server in
  // pages as the tail needs them (t3code olderSettledShelf).
  const [settledShown, setSettledShown] = createSignal(SETTLED_TAIL_INITIAL_COUNT)
  const filterActive = () => filtering()

  const visible = createMemo(() => app.sessions.filter((s) => !doomed().includes(s.id)))
  const listed = createMemo(() => {
    const v = channelView()
    const since = v.activity === "all" ? 0 : new Date().setHours(0, 0, 0, 0) - (v.activity === "today" ? 0 : v.activity === "week" ? 6 : 29) * DAY
    const matches = (s: Session) => {
      if (s.id === MAIN_THREAD_ID) return false
      const st = statusOf(s)
      if (v.status === "unread" && !s.meta.unread) return false
      if (v.status === "working" && st !== "working") return false
      if (v.status === "needs" && st !== "needs") return false
      if (v.status === "done" && (st !== "idle" || s.meta.unread)) return false
      if (since && (s.updatedAt ?? 0) < since) return false
      return true
    }
    return visible().filter((s) => (!s.meta.pinned || s.meta.archived) && matches(s))
  })
  const sections = createMemo(() => {
    const at = minute()
    const active: Session[] = []
    const snoozedList: Session[] = []
    const settled: Session[] = []
    for (const s of listed()) (s.meta.archived ? settled : snoozed(s, at) ? snoozedList : active).push(s)
    return { active, snoozed: snoozedList.sort((a, b) => (a.meta.snoozedUntil ?? 0) - (b.meta.snoozedUntil ?? 0)), settled: sortSettledThreads(settled) }
  })
  const settledFrontier = createMemo(() => settledShelfFrontier(app.olderSettled, olderSettledPages()))
  const listedSettled = createMemo(() => sections().settled.filter((s) => isListedSettledThread(s, settledFrontier())))
  const settledCount = createMemo(() => sections().settled.length + unloadedOlderSettledCount(app.olderSettled, app.sessions))
  // t3code useOlderSettledShelfGrowth: reads the next page while the open shelf lists fewer rows than it shows.
  createEffect(
    () => wantedOlderSettledPages({ older: app.olderSettled, pages: olderSettledPages(), listedCount: listedSettled().length, visibleCount: settledOpen() && channelView().archived ? settledShown() : 0 }),
    (wanted) => void (wanted > untrack(olderSettledPages).requested && readOlderSettledPage()),
  )
  const routeOnly = (list: readonly Session[]) => list.filter((s) => s.id === params.id)
  const entries = createMemo<Entry[]>(() => {
    const v = channelView()
    const order = (list: Session[]) => (v.sort === "name" ? [...list].sort((a, b) => titleOf(a).localeCompare(titleOf(b))) : list)
    const { active, snoozed: snoozedList } = sections()
    const live = order(active)
    let rows: Entry[]
    if (v.group === "none") rows = live.map(rowEntry)
    else {
      const key = (s: Session) => (v.group === "status" ? STATUS_LABEL[statusOf(s)] : dayBucket(s.updatedAt))
      const buckets = new Map<string, Session[]>()
      for (const s of live) buckets.set(key(s), [...(buckets.get(key(s)) ?? []), s])
      const rank = v.group === "status" ? ["Needs you", "Working", "Failed", "Idle"] : ["Today", "Yesterday", "This week", "This month", "Older"]
      rows = [...buckets.entries()].sort(([a], [b]) => rank.indexOf(a) - rank.indexOf(b)).flatMap(([label, items]) => [groupEntry(label === "Idle" ? "Done" : label), ...items.map(rowEntry)])
    }
    if (snoozedList.length > 0) rows = [...rows, SHELF_HEAD.snoozed, ...(snoozedOpen() ? snoozedList : routeOnly(snoozedList)).map(rowEntry)]
    if (!v.archived) return rows
    if (settledCount() === 0) return settledOpen() && !filterActive() ? [...rows, SHELF_HEAD.settled, ARCHIVE_EMPTY] : rows
    if (!settledOpen()) return [...rows, SHELF_HEAD.settled, ...routeOnly(sections().settled).map(rowEntry)]
    const shown = listedSettled().slice(0, settledShown())
    const route = shown.some((s) => s.id === params.id) ? [] : routeOnly(sections().settled)
    const hidden = Math.max(0, settledCount() - shown.length - route.length)
    return [...rows, SHELF_HEAD.settled, ...[...shown, ...route].map(rowEntry), ...(hidden > 0 ? [{ kind: "more", count: hidden } as Entry] : [])]
  })
  const showMoreSettled = () => {
    if (olderSettledPages().status === "pending") return
    retryOlderSettled()
    setSettledShown((count) => count + SETTLED_TAIL_PAGE_COUNT)
  }

  let shownFor: string | undefined
  createEffect(
    () => ({ id: params.id, index: entries().findIndex((entry) => entry.kind === "row" && entry.session.id === params.id) }),
    ({ id, index }) => {
      if (id === shownFor || index < 0) return
      shownFor = id
      requestAnimationFrame(() => roster?.querySelector(`[data-id="${CSS.escape(id ?? "")}"]`)?.scrollIntoView({ block: "nearest" }))
    },
  )

  const chosen = () => app.sessions.filter((s) => selected().includes(s.id))
  const startChat = () => navigate(`/t/${newThreadId()}`)

  createHotkey(appHotkeys["chat.peek"], (e) => {
    if (typing(e.target) || pressable(e.target) || e.repeat) return
    const row = document.querySelector<HTMLElement>("[data-row]:hover") ?? document.querySelector<HTMLElement>("[data-row][aria-current=page]")
    const session = app.sessions.find((item) => row && row.getAttribute("href") === `/t/${item.id}`)
    if (!row || !session) return
    e.preventDefault()
    peekToggle({ session, row })
  })
  createHotkey(appHotkeys["sidebar.toggle"], stillKey(() => toggleSidebar()))

  return (
    <aside data-app-sidebar="" class="relative min-h-0 w-(--sidebar-width) flex-none overflow-hidden border-r border-sidebar-border bg-sidebar text-fg transition-[width,opacity] duration-(--speed-feedback) ease-out-quad motion-reduce:transition-none data-collapsed:w-0 data-collapsed:opacity-0 in-data-resizing:transition-none in-data-narrow:has-[~[data-pane=thread]]:hidden in-data-narrow:has-[~[data-pane=home]]:w-auto! in-data-narrow:has-[~[data-pane=home]]:min-w-0 in-data-narrow:has-[~[data-pane=home]]:flex-1" style={{ "--sidebar-width": `${renderedWidth()}px` }} data-backdrop-layer data-collapsed={sidebarOpen() || narrow() ? undefined : ""} aria-label="Channels" inert={!sidebarOpen() && !narrow()}>
      <div class="relative flex h-full flex-col [contain:layout_paint] in-data-narrow:w-full!" style={{ width: "var(--sidebar-width)" }}>
        <div class="flex h-(--workspace-topbar-height) flex-none items-center justify-between px-(--sidebar-content-inset)">
          <IconButton data-sidebar-close="" class="in-data-narrow:invisible" label="Close sidebar" side="right" onClick={() => toggleSidebar(false)}>
            <Icon class="size-4" name="sidebar-simple" />
          </IconButton>
          <span class="flex items-center gap-1">
            <BellButton />
            <IconButton label="Search" side="bottom" onClick={() => setPaletteOpen(true)}>
              <Icon class="size-4" name="magnifying-glass" />
            </IconButton>
          </span>
        </div>

        <ToastRow show />
        <Pins show />

        <div class="mt-2 flex h-8 flex-none items-center gap-1 px-(--sidebar-content-inset) font-medium text-fg-muted text-xs">
          <span class="mx-0.5 min-w-0 flex-1 truncate px-2">Channels</span>
          <IconButton label="New channel" side="bottom" onClick={startChat}>
            <Icon class="size-4" name="plus" />
          </IconButton>
          <ChannelFilterButton />
        </div>

        <div class="relative min-h-0 flex-1" onPointerLeave={() => peekLeave()}>
          <Skeleton loading={!(app.sessionsLoaded || entries().length > 0)} id="sidebar-channels" label="Loading channels" class="h-full *:h-full" contentClass="h-full">
          <Show when={app.sessionsLoaded || entries().length > 0} fallback={<SampleRows />}>
            <div class="h-full">
              <Show
                when={entries().length > 0}
                fallback={
                  <div class="px-3 py-9">
                    <Empty art={filterActive() ? "search" : "hi"} small class="min-h-0 p-0 md:p-0" />
                  </div>
                }
              >
                <ScrollArea scrollFade scrollFadePadding={false} viewportRef={(el) => (roster = el)} viewportClass="flex flex-col gap-px p-(--sidebar-content-inset) *:flex-none" viewportProps={{ "data-roster": "" }}>
                  <For each={entries()}>
                    {(entry) => {
                      if (entry.kind === "group")
                        return (
                          <div class="mx-0.5 flex h-8 items-center gap-2 px-2 font-medium text-fg-muted text-xs">
                            <span class="min-w-0 truncate">{entry.label}</span>
                            <span class="h-px min-w-2 flex-1 bg-border/50" aria-hidden="true" />
                          </div>
                        )
                      if (entry.kind === "archive-empty")
                        return (
                          <div>
                            <Empty art="archive" small class="min-h-0 p-4 md:p-4" />
                          </div>
                        )
                      if (entry.kind === "shelf") {
                        const settledShelf = entry.shelf === "settled"
                        const open = () => (settledShelf ? settledOpen() : snoozedOpen())
                        return (
                          <Pressable class="mx-0.5 flex h-8 cursor-pointer items-center gap-2 rounded-6 px-2 text-left font-medium text-fg-muted text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus/70" aria-expanded={open() ? "true" : "false"} onClick={() => (settledShelf ? toggleSettled() : toggleSnoozed())}>
                            <span class="min-w-0 truncate">{settledShelf ? "Settled" : "Snoozed"}</span>
                            <span class="invisible h-px min-w-2 flex-1 bg-border/50" aria-hidden="true" />
                            <span class="font-normal tabular-nums">{settledShelf ? settledCount() : sections().snoozed.length}</span>
                            <Icon name="caret-down" class={"size-3 shrink-0 transition-transform" + (open() ? "" : " -rotate-90")} />
                          </Pressable>
                        )
                      }
                      if (entry.kind === "more")
                        return (
                          <Button variant="ghost-muted" size="sm" class="w-full justify-start gap-2.5 ps-2.5 font-normal text-fg-muted text-sm aria-disabled:cursor-default" aria-disabled={olderSettledPages().status === "pending" ? "true" : undefined} onClick={showMoreSettled}>
                            <Icon name="caret-down" class="size-3 flex-none" />
                            <span>{olderSettledPages().status === "pending" ? "Loading" : olderSettledPages().status === "failed" ? "Could not load older threads. Retry" : `Show ${Math.min(entry.count, SETTLED_TAIL_PAGE_COUNT)} more`}</span>
                          </Button>
                        )
                      return (
                        <div class="[content-visibility:auto] [contain-intrinsic-size:auto_32px]">
                          <Row session={entry.session} selected={params.id === entry.session.id} multi={selected().includes(entry.session.id)} current={params.id} navigate={navigate} />
                        </div>
                      )
                    }}
                  </For>
                </ScrollArea>
              </Show>
            </div>
          </Show>
          </Skeleton>
        </div>

        <div class="pointer-events-none absolute inset-x-3 bottom-3.5 z-20 flex h-10 translate-y-16 items-center gap-1 rounded-rounded bg-surface-raised border border-border ps-4 pe-1.5 text-sm opacity-0 transition-[translate,opacity] duration-(--speed-feedback) ease-out-quint data-open:pointer-events-auto data-open:translate-y-0 data-open:opacity-100" data-open={selected().length > 1 ? "" : undefined} role="toolbar" aria-label="Selected channels" inert={selected().length > 1 ? undefined : true}>
          <b class="min-w-0 flex-1 whitespace-nowrap font-semibold tabular-nums">
            {`${selected().length} selected`}
          </b>
          <Button size="xs" variant="ghost-muted" onClick={() => (markRead(chosen()), setSelected([]))}>
            <Icon class="size-4" name="circle" />
            Read
          </Button>
          <Button size="xs" variant="ghost-muted" onClick={() => (archive(chosen(), params.id, navigate), setSelected([]))}>
            <Icon class="size-4" name="check" />
            Settle
          </Button>
          <Button size="xs" variant="destructive-outline" onClick={() => (remove(chosen(), params.id, navigate), setSelected([]))}>
            <Icon class="size-4" name="trash" />
            Delete
          </Button>
        </div>

        <footer class="flex flex-none items-center gap-1 px-(--sidebar-content-inset) pt-1 pb-(--sidebar-content-inset) text-sm">
          <div class="flex h-8 min-w-0 flex-1 items-center gap-(--sidebar-control-gap) px-(--sidebar-row-content-inset) font-medium text-fg-muted/80">
          <span class="grid size-6 flex-none place-items-center rounded-rounded bg-surface-sunken font-medium text-fg text-xs" aria-hidden="true">{app.owner?.name.charAt(0) ?? ""}</span>
          <b class="font-medium" title={app.owner?.email}>{app.owner?.name ?? ""}</b>
          {/* t3code's SidebarThreadUndoNotice: fills the footer's free space, never covers the list. */}
          <span data-motion="" class="flex h-6 min-w-0 flex-1 flex-row-reverse flex-wrap justify-start gap-x-1 overflow-hidden whitespace-nowrap text-2xs text-fg-muted leading-6" aria-live="polite">
            <Show when={undoNotice()}>
              {(notice) => (
                <span class="contents transition-opacity duration-(--speed-feedback) ease-out-quad starting:opacity-0">
                  <Pressable class="inline-flex min-w-0 shrink cursor-pointer items-center gap-0.5 font-medium text-fg underline-offset-2 hover:underline" onClick={() => undoNewestRow()}>
                    Undo ⌘Z
                  </Pressable>
                  <span>{notice().action + (notice().count > 1 ? " " + notice().count : "") + ","}</span>
                </span>
              )}
            </Show>
          </span>
          </div>
          <IconButton size="icon" label="Keyboard shortcuts" onClick={() => setShortcutsOpen(true)}>
            <Icon class="size-4" name="keyboard" />
          </IconButton>
          <IconButton size="icon" label="Settings">
            <Icon class="size-4" name="gear-six" />
          </IconButton>
        </footer>
      </div>
      <Show when={!narrow()}>
        <ResizeHandle />
      </Show>
      <ThreadMenu />
      <ConfirmDialogHost />
      <MoveDialog />
      <Peek />
    </aside>
  )
}

function BellButton() {
  return (
    <IconButton
      label={unreadNotes() ? "Notifications, " + unreadNotes() + " new" : "Notifications"}
      side="bottom"
      class="relative"
      data-bell=""
      aria-pressed={centreOpen() ? "true" : "false"}
      onClick={() => setCentreOpen((open) => !open)}
    >
      <Icon class="size-4" name="bell" />
      <Show when={unreadNotes() > 0}>
        <i class="absolute top-1 right-1 size-1.5 rounded-rounded bg-accent" aria-hidden="true" />
      </Show>
    </IconButton>
  )
}

/** Channel rows as they look, for skullet to measure while the list loads; nobody ever sees this text. */
const SAMPLE_TITLES = ["Propose a plan", "Fix the login loop", "Weekly digest", "Draw a diagram", "Review the deploy", "Rate my work", "Two questions please", "New chat"]
function SampleRows() {
  return (
    <div class="flex h-full flex-col gap-px p-(--sidebar-content-inset)">
      <For each={SAMPLE_TITLES.slice(0, behavior.skeletonRows)} keyed={false}>
        {(title) => (
          <div class="flex h-8 items-center gap-2.5 px-2.5 text-sm">
            <span class="size-4 shrink-0 rounded-4" skullet-block="" />
            <span>{title()}</span>
          </div>
        )}
      </For>
    </div>
  )
}
