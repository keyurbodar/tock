import { MAIN_THREAD_ID } from "@tock/protocol"
import { hold, stillKey } from "./resize"
import { Empty } from "../chat/empty"
import { Skeleton } from "~/components/ui/skeleton"
import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { MenuTrigger } from "~/components/ui/menu"
import { Icon, type IconName } from "~/components/ui/icon"
import { ORB, Orb, type OrbStatus } from "~/components/ui/orb"
import { behavior } from "~/lib/behavior"
import { lockAxis } from "~/lib/gesture"
import { ease, speed } from "~/lib/motion"
import { cn } from "~/lib/utils"
import { rubberBand } from "~/components/ui/gesture"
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
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })
/** The owner's initial: the name's first grapheme (an emoji or an accented letter whole), upper-cased. */
const initialOf = (name: string) => graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment.toLocaleUpperCase()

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
  try {
    localStorage.setItem(OPEN_KEY, next ? "1" : "0")
  } catch {}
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

/** t3code sidebar.tsx: a drag writes the width straight onto the sidebar each move and commits it once, on release. Past
 * the minimum or maximum the edge rubber-bands, and the clamped width is what commits. Escape restores the start width. */
function ResizeHandle() {
  const [dragging, setDragging] = createSignal(false)
  let aside: HTMLElement | undefined
  let from = 0
  let base = 0
  let release = () => {}
  const show = (w: number) => aside?.style.setProperty("--sidebar-width", `${w}px`)
  const save = (w: number) => {
    setSidebarWidth(w)
    show(w)
    try {
      localStorage.setItem(WIDTH_KEY, String(w))
    } catch {}
  }
  const stop = () => {
    setDragging(false)
    release()
    release = () => {}
    removeEventListener("keydown", onKey, true)
  }
  onCleanup(stop)
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return
    e.preventDefault()
    e.stopPropagation()
    show(base)
    stop()
  }
  const rubber = (w: number) => {
    const min = MIN_WIDTH
    const max = maxWidth()
    if (w > max) return max + rubberBand(w - max, innerWidth)
    if (w < min) return min - rubberBand(min - w, innerWidth)
    return w
  }
  return (
    <div
      class="absolute inset-y-0 right-0 z-[3] w-2 hit-coarse cursor-col-resize touch-none outline-none after:absolute after:inset-y-2 after:right-0.5 after:w-0.5 after:rounded-rounded after:bg-surface-selected after:opacity-0 after:transition-opacity hover:after:opacity-100 focus-visible:after:opacity-100 data-dragging:after:opacity-100"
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
        aside = e.currentTarget.closest<HTMLElement>("[data-app-sidebar]") ?? undefined
        from = e.clientX
        base = untrack(renderedWidth)
        setDragging(true)
        release = hold("sidebar")
        addEventListener("keydown", onKey, true)
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!untrack(dragging)) return
        show(Math.round(rubber(base + e.clientX - from)))
      }}
      onPointerUp={(e) => {
        if (!untrack(dragging)) return
        stop()
        save(clampWidth(base + e.clientX - from))
      }}
      onPointerCancel={() => {
        if (!untrack(dragging)) return
        show(base)
        stop()
      }}
      onDblClick={() => (localStorage.removeItem(WIDTH_KEY), setSidebarWidth(resolveInitialThreadSidebarWidth(null)))}
      onKeyDown={(e) => {
        const step = e.shiftKey ? SB.bigStep : SB.step
        const next = e.key === "ArrowLeft" ? untrack(renderedWidth) - step : e.key === "ArrowRight" ? untrack(renderedWidth) + step : NaN
        if (Number.isNaN(next)) return
        e.preventDefault()
        save(clampWidth(next))
      }}
    />
  )
}

let suppressClick = false
const swallowClick = () => ((suppressClick = true), requestAnimationFrame(() => requestAnimationFrame(() => (suppressClick = false))))

/** t3code's sidebar row status (Sidebar.logic.ts resolveSidebarRowStatus, SidebarThreadRow topStatus): working and waiting-on-you always show; a failure or a finished run shows until it is seen. An approval waits on you as its own status. */
const orbOf = (session: Session): OrbStatus | undefined => {
  const status = statusOf(session)
  if (status === "needs") return session.needsKind === "approval" ? "approval" : "needs"
  if (status === "working") return status
  if (session.meta.unread) return status === "failed" ? "failed" : "done"
  return undefined
}
const ORB_STATUSES = Object.keys(ORB) as OrbStatus[]

/** Row actions: shown on hover, always on touch; they appear over --speed-feedback and hide at once. */
const rowAction = "absolute top-1/2 -translate-y-1/2 hit-coarse text-fg-muted opacity-0 outline-none transition-[opacity,background-color,color] duration-(--speed-instant) hover:bg-surface-pressed hover:text-fg focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus group-hover/row:opacity-100 group-hover/row:duration-(--speed-feedback) pointer-coarse:opacity-100"

function Row(props: { session: Session; selected: boolean; multi: boolean; current: string | undefined; navigate: (to: string) => void }) {
  const glyph = () => glyphOf(props.session)
  let wrap!: HTMLDivElement
  let row!: HTMLDivElement
  let start: { x: number; y: number; id: number } | undefined
  let drag: { ghost: HTMLElement; box: DOMRect; pins: DOMRect | undefined; dy: number } | undefined
  let press: ReturnType<typeof setTimeout> | undefined

  const ghostAt = (dy: number) => drag && (drag.ghost.style.transform = `translateY(${dy}px)`)
  const dragStart = () => {
    const box = row.getBoundingClientRect()
    const ghost = row.cloneNode(true) as HTMLElement
    ghost.classList.add("fixed", "z-50", "pointer-events-none", "list-none", "bg-sidebar-row-active", "shadow-medium")
    Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` })
    document.body.append(ghost)
    drag = { ghost, box, pins: document.querySelector("[data-pins]")?.getBoundingClientRect(), dy: 0 }
    row.setAttribute("data-dragging", "")
    setDropping("near")
    hidePeek()
    addEventListener("keydown", onDragKey, true)
  }
  const dragMove = (e: PointerEvent) => {
    if (!drag || !start) return
    drag.dy = e.clientY - start.y
    ghostAt(drag.dy)
    setDropping(drag.pins && e.clientY < drag.pins.bottom ? "over" : "near")
  }
  /** The ghost flies to the pin strip when dropped on it, or back to its row, then leaves. */
  const dragEnd = (commit: boolean) => {
    const current = drag
    if (!current) return
    drag = undefined
    removeEventListener("keydown", onDragKey, true)
    const over = commit && dropping() === "over"
    setDropping("")
    row.removeAttribute("data-dragging")
    const to = over && current.pins ? `translate(${current.pins.left - current.box.left}px, ${current.pins.top - current.box.top}px)` : "translateY(0)"
    const flight = current.ghost.animate([{ transform: current.ghost.style.transform || "none" }, { transform: to, opacity: over ? 0 : 1 }], { duration: speed("feedback"), easing: ease("out-quint") })
    void flight.finished.then(
      () => current.ghost.remove(),
      () => current.ghost.remove(),
    )
    if (over) pin(untrack(() => props.session))
  }
  const onDragKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return
    e.preventDefault()
    e.stopPropagation()
    dragEnd(false)
    start = undefined
    swallowClick()
  }
  const reset = () => {
    clearTimeout(press)
    start = undefined
  }
  /** A touch long-press opens the row's menu, as a right-click does. */
  const longPress = () => {
    reset()
    hidePeek()
    navigator.vibrate?.(8)
    swallowClick()
    wrap.querySelector<HTMLElement>("[data-row-more]")?.click()
  }

  // t3code's shouldRecedeSidebarThread: a chat you are not on recedes (regular weight, 75% ink) while it works, or once it
  // is done and read; one that needs you, failed, or is unread stays medium and full ink.
  const recedes = () => !props.selected && (statusOf(props.session) === "working" || (statusOf(props.session) === "idle" && !props.session.meta.unread))
  return (
    <div
      ref={(el) => {
        wrap = el
        if (takeEntering(props.session.id)) el.setAttribute("data-entering", "")
      }}
      data-row-wrap=""
      class="group/row relative touch-pan-y scroll-my-6 rounded-6 [contain-intrinsic-size:auto_--spacing(9)] [content-visibility:auto] data-entering:transition-[opacity,clip-path] data-entering:duration-(--speed-feedback) data-entering:starting:opacity-0 data-entering:starting:[clip-path:inset(0_0_100%_0)]"
      data-id={props.session.id}
      data-archived={props.session.meta.archived ? "" : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        reset()
        hidePeek()
        e.currentTarget.querySelector<HTMLElement>("[data-row-more]")?.click()
      }}
    >
      <div
        ref={row}
        role="button"
        tabindex="0"
        data-row=""
        class="flex h-9 w-full min-w-0 cursor-pointer select-none items-center gap-2.5 overflow-hidden rounded-8 px-2.5 text-left font-medium text-sm text-fg no-underline outline-hidden transition-[opacity,background-color] duration-(--speed-feedback) [-webkit-touch-callout:none] [-webkit-user-drag:none] data-recede:font-normal data-recede:text-fg-subtle hover:bg-sidebar-row-hover hover:text-fg active:bg-surface-pressed group-data-archived/row:text-fg-subtle focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus data-selected:bg-sidebar-row-active data-selected:text-fg data-multi:bg-sidebar-row-active data-multi:text-fg group-has-[[data-row-more][aria-expanded=true]]/row:bg-sidebar-row-hover group-has-[[data-row-more][aria-expanded=true]]/row:text-fg group-data-acked/row:bg-surface-selected group-data-acked/row:duration-(--speed-instant) data-dragging:opacity-30"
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
            if (!warmSync(session.id, false)) preload(session.id)
          }, limits["preload-intent-ms"])
        }}
        onPointerLeave={() => {
          clearTimeout(intent)
          peekLeave()
        }}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && peekEnter(untrack(() => props.session), e.currentTarget)}
        onBlur={() => peekLeave()}
        onPointerDown={(e) => {
          hidePeek()
          const id = untrack(() => props.session.id)
          if (e.button === 0 && !warmSync(id)) preload(id)
          if (e.button !== 0 || renaming() === id) return
          if (e.pointerType === "touch") {
            start = { x: e.clientX, y: e.clientY, id: e.pointerId }
            press = setTimeout(longPress, behavior.holdMs)
            return
          }
          if (e.pointerType !== "mouse" || untrack(() => props.session.meta.archived)) return
          start = { x: e.clientX, y: e.clientY, id: e.pointerId }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!start) return
          if (drag) return dragMove(e)
          const axis = lockAxis(e.clientX - start.x, e.clientY - start.y)
          if (!axis) return
          if (e.pointerType === "touch" || axis === "x") return reset()
          dragStart()
          dragMove(e)
        }}
        onPointerUp={() => {
          if (drag) {
            swallowClick()
            dragEnd(true)
          }
          reset()
        }}
        onPointerCancel={() => {
          dragEnd(false)
          reset()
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
        <span data-row-icon="" class={cn("grid size-4 flex-none place-items-center", glyph().hue)}>
          <Icon name={glyph().icon} variant="duet" class="size-4" selected={props.selected} />
        </span>
        {/* The title takes the whole row and a status sits after it; the hover actions overlay the row end and fade the lane under them instead of reserving room. */}
        <span class={cn("flex min-w-0 flex-1 items-center gap-2.5 [--row-actions:--spacing(22)] group-data-archived/row:[--row-actions:--spacing(5)] [--row-fade:linear-gradient(to_left,transparent_var(--row-actions),black_calc(var(--row-actions)+--spacing(4)))]", renaming() !== props.session.id && "group-hover/row:[mask-image:var(--row-fade)] group-has-[[data-row-more][aria-expanded=true]]/row:[mask-image:var(--row-fade)] pointer-coarse:[mask-image:var(--row-fade)]")}>
          <span data-row-title="" class="min-w-0 flex-1 truncate *:block *:truncate" dir={dirOf(titleOf(props.session))} title={titleOf(props.session)}>
            <Show when={renaming() === props.session.id} fallback={titleOf(props.session)}>
              <RenameField session={props.session} label="Channel name" class="-mx-1 w-full rounded-4 bg-surface-raised px-1 text-fg caret-link outline-none" onClose={() => setRenaming(undefined)} />
            </Show>
          </span>
          <span class="pointer-events-none flex-none opacity-100 empty:hidden transition-opacity duration-(--speed-feedback) group-hover/row:opacity-0 group-hover/row:duration-(--speed-instant) group-has-[[data-row-more][aria-expanded=true]]/row:opacity-0 pointer-coarse:opacity-0" skullet-ignore="">
            <Show when={orbOf(props.session)}>
              {(status) => (
                <span class={cn("inline-grid text-xs font-medium *:col-start-1 *:row-start-1 *:inline-flex *:items-center *:justify-end *:gap-1", ORB[status()].class)}>
                  <For each={ORB_STATUSES}>
                    {(each) => (
                      <span class={each === status() ? undefined : "invisible"} aria-hidden={each === status() ? undefined : "true"}>
                        <Show when={each === status()}>
                          <Orb status={status()} />
                        </Show>
                        {ORB[each].label}
                      </span>
                    )}
                  </For>
                </span>
              )}
            </Show>
          </span>
        </span>
      </div>
      <Show when={!props.session.meta.archived}>
        <Pressable
          data-row-settle=""
          aria-label={"Settle " + titleOf(props.session)}
          class={cn(rowAction, "right-8 inline-flex h-6 items-center gap-1 rounded-6 px-1.5 text-xs")}
          onClick={() => archive([untrack(() => props.session)], props.current, props.navigate)}
        >
          <Icon class="size-3" name="check" />
          Settle
        </Pressable>
      </Show>
      <MenuTrigger controller={threadMenu} payload={props.session} onPointerDown={() => hidePeek()} data-row-more="" class={cn(rowAction, "right-1 grid size-6 place-items-center rounded-6 aria-expanded:bg-surface-pressed aria-expanded:text-fg aria-expanded:opacity-100")} aria-label={`Actions for ${titleOf(props.session)}`}>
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
    const order = (list: Session[]) => (v.sort === "name" ? [...list].sort((a, b) => byName.compare(titleOf(a), titleOf(b))) : list)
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
    const id = row?.closest<HTMLElement>("[data-row-wrap]")?.dataset.id
    const session = id ? app.sessions.find((item) => item.id === id) : undefined
    if (!row || !session) return
    e.preventDefault()
    peekToggle({ session, row })
  })
  createHotkey(appHotkeys["sidebar.toggle"], stillKey(() => toggleSidebar()))

  return (
    <aside data-app-sidebar="" class="relative min-h-0 w-(--sidebar-width) flex-none overflow-hidden bg-sidebar text-fg data-collapsed:w-0 data-collapsed:opacity-0 in-data-narrow:has-[~[data-pane=thread]]:hidden in-data-narrow:has-[~[data-pane=home]]:w-auto! in-data-narrow:has-[~[data-pane=home]]:min-w-0 in-data-narrow:has-[~[data-pane=home]]:flex-1" style={{ "--sidebar-width": `${renderedWidth()}px` }} data-backdrop-layer data-collapsed={sidebarOpen() || narrow() ? undefined : ""} aria-label="Channels" inert={!sidebarOpen() && !narrow()}>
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
                  <Show when={filterActive()}>
                    <div class="px-3 py-9">
                      <Empty art="search" small class="min-h-0 p-0 md:p-0" />
                    </div>
                  </Show>
                }
              >
                <ScrollArea scrollFade scrollFadePadding={false} viewportRef={(el) => (roster = el)} viewportClass="flex flex-col gap-px p-(--sidebar-content-inset) *:flex-none" viewportProps={{ "data-roster": "" }}>
                  <For each={entries()}>
                    {(entry) => {
                      if (entry.kind === "group")
                        return (
                          <div class="mx-0.5 flex h-8 items-center gap-2 px-2 font-medium text-fg-muted text-xs">
                            <span class="min-w-0 truncate">{entry.label}</span>
                            <span class="h-px min-w-2 flex-1 bg-border-faint" aria-hidden="true" />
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
                          <Pressable class="mx-0.5 flex h-8 cursor-pointer items-center gap-2 rounded-6 px-2 text-left font-medium text-fg-muted text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus" aria-expanded={open() ? "true" : "false"} onClick={() => (settledShelf ? toggleSettled() : toggleSnoozed())}>
                            <span class="min-w-0 truncate">{settledShelf ? "Settled" : "Snoozed"}</span>
                            <span class="invisible h-px min-w-2 flex-1 bg-border-faint" aria-hidden="true" />
                            <span class="font-normal tabular-nums">{settledShelf ? settledCount() : sections().snoozed.length}</span>
                            <Icon name="caret-down" class={cn("size-3 shrink-0 transition-transform", !open() && "-rotate-90")} />
                          </Pressable>
                        )
                      }
                      if (entry.kind === "more")
                        return (
                          <Button variant="ghost-muted" size="sm" class="w-full justify-start gap-2.5 ps-2.5 font-normal text-fg-muted text-sm aria-disabled:cursor-default" aria-disabled={olderSettledPages().status === "pending" ? "true" : undefined} onClick={showMoreSettled}>
                            <Icon name="caret-down" class="size-3 flex-none" />
                            <span class="min-w-0 truncate">{olderSettledPages().status === "pending" ? "Loading" : olderSettledPages().status === "failed" ? "Couldn’t load. Retry" : `Show ${Math.min(entry.count, SETTLED_TAIL_PAGE_COUNT)} more`}</span>
                          </Button>
                        )
                      return <Row session={entry.session} selected={params.id === entry.session.id} multi={selected().includes(entry.session.id)} current={params.id} navigate={navigate} />
                    }}
                  </For>
                </ScrollArea>
              </Show>
            </div>
          </Show>
          </Skeleton>
          <div
            role="toolbar"
            onKeyDown={roveToolbar}
            class="pointer-events-none @container absolute inset-x-3 bottom-2 z-20 flex h-10 translate-y-2 items-center gap-1 rounded-rounded bg-surface-raised ps-4 pe-1.5 text-sm opacity-0 shadow-medium transition-[translate,opacity] duration-(--speed-instant) data-open:pointer-events-auto data-open:translate-y-0 data-open:opacity-100 data-open:duration-(--speed-feedback)"
            data-open={selected().length > 1 ? "" : undefined}
            aria-label="Selected channels"
            inert={selected().length > 1 ? undefined : true}
          >
            <b class="min-w-0 flex-1 truncate font-semibold tabular-nums">{`${selected().length} selected`}</b>
            <For each={bulkActions}>
              {(action, index) => (
                <Button size="xs" variant={action.danger ? "destructive-outline" : "ghost-muted"} tabindex={index() === 0 ? 0 : -1} aria-label={action.label} title={action.label} onClick={() => (action.run(chosen(), params.id, navigate), setSelected([]))}>
                  <Icon class="size-4" name={action.icon} />
                  <span class="@max-[15rem]:sr-only">{action.label}</span>
                </Button>
              )}
            </For>
          </div>
        </div>

        <footer class="flex flex-none items-center gap-1 px-(--sidebar-content-inset) pt-1 pb-(--sidebar-content-inset) text-sm">
          <div class="flex h-8 min-w-0 flex-1 items-center gap-(--sidebar-control-gap) px-(--sidebar-row-content-inset) font-medium text-fg-subtle">
          <Show when={app.owner} fallback={<span class="min-w-16" />}>
            {(owner) => (
              <>
                <span class="grid size-6 flex-none place-items-center rounded-rounded bg-surface-sunken font-medium text-fg text-xs" aria-hidden="true">
                  <Show when={initialOf(owner().name)} fallback={<Icon class="size-3.5" name="users" />}>
                    {(initial) => initial()}
                  </Show>
                </span>
                <b class="min-w-0 truncate font-medium" title={owner().email}>{owner().name}</b>
              </>
            )}
          </Show>
          {/* t3code's SidebarThreadUndoNotice: fills the footer's free space, never covers the list. */}
          <span data-motion="" class="flex h-6 min-w-0 flex-1 flex-row-reverse flex-wrap justify-start gap-x-1 overflow-hidden whitespace-nowrap text-2xs text-fg-muted leading-6" aria-live="polite">
            <Show when={undoNotice()}>
              {(notice) => (
                <span class="contents">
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

/** A toolbar is one tab stop: the arrows, Home and End move between its buttons, and the one you leave on keeps the stop. */
function roveToolbar(event: KeyboardEvent) {
  const buttons = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")]
  const at = buttons.indexOf(document.activeElement as HTMLElement)
  const to = event.key === "ArrowRight" ? at + 1 : event.key === "ArrowLeft" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : NaN
  if (at < 0 || Number.isNaN(to)) return
  event.preventDefault()
  const next = buttons[(to + buttons.length) % buttons.length]!
  for (const button of buttons) button.tabIndex = button === next ? 0 : -1
  next.focus()
}

/** The bulk bar's actions, in t3code's order. */
const bulkActions: readonly { label: string; icon: IconName; danger?: boolean; run: (sessions: readonly Session[], current: string | undefined, navigate: (to: string) => void) => void }[] = [
  { label: "Read", icon: "circle", run: (sessions) => markRead(sessions) },
  { label: "Settle", icon: "check", run: archive },
  { label: "Delete", icon: "trash", danger: true, run: remove },
]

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
          <div class="flex h-9 items-center gap-2.5 px-2.5 text-sm">
            <span class="size-4 shrink-0 rounded-4" skullet-block="" />
            <span>{title()}</span>
          </div>
        )}
      </For>
    </div>
  )
}
