import { MAIN_THREAD_ID } from "@tock/protocol"
import { beginResize } from "~/lib/motion"
import { Empty } from "../chat/empty"
import { dropBack, glideFrom, lockAxis, Skeleton } from "~/lib/motion"
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { MenuTrigger } from "~/components/ui/menu"
import { Icon } from "~/components/ui/icon"
import { MorphIcon } from "~/components/ui/morph-icon"
import { Orb } from "~/components/ui/orb"
import { TockIcon } from "~/components/ui/tock-icon"
import { behavior } from "@tock/tokens/cds"
import { Button, IconButton , Pressable } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { TextMorph } from "~/lib/motion"
import { glyphOf } from "../lib/glyph"
import { STATUS_LABEL, statusOf } from "../lib/status"
import { ChannelFilterButton, channelView, filtering } from "./channel-filter"
import { pressable } from "../lib/keys"
import { app, newThreadId, titleOf, updateThread, type Session } from "../state/app"
import { dirOf } from "../lib/dir"
import { minute } from "../lib/clock"
import { archive, doomed, lingering, markRead, pin, remove, renaming, selected, setRenaming, setSelected, takeEntering, threadMenu, ThreadMenu, undoNewestRow, undoNotice } from "./thread-menu"
import { dropping, Pins, setDropping } from "./pins"
import { hidePeek, Peek, peekEnter, peekLeave, peekToggle } from "./peek"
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

type Entry = { kind: "row"; session: Session } | { kind: "archive" } | { kind: "archive-empty" } | { kind: "more"; count: number } | { kind: "group"; label: string }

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
/** One head for the archive: the count beside it rolls in place instead of the head remounting for each new count. */
const ARCHIVE_HEAD: Entry = { kind: "archive" }

const OPEN_KEY = "tock.sidebar.open"
const [sidebarOpen, setOpen] = createSignal(localStorage.getItem(OPEN_KEY) !== "0")

export const toggleSidebar = (next = !untrack(sidebarOpen)) => {
  setOpen(next)
  localStorage.setItem(OPEN_KEY, next ? "1" : "0")
  requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? "[data-sidebar-close]" : ".tds-header-start > .tds-ib")?.focus({ preventScroll: true }))
}
export { sidebarOpen }

/** Sidebar width: dragged on its edge between the token min and max, double-click resets; persisted per browser. */
const WIDTH_KEY = "tock.sidebar.width"
const SB = behavior.sidebar
const clampWidth = (w: number) => Math.round(Math.min(SB.max, Math.max(SB.min, w)))
const [sidebarWidth, setSidebarWidth] = createSignal(clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || SB.width))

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
      class="absolute inset-y-0 right-0 z-[3] w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:right-0 after:w-px after:bg-sidebar-border after:opacity-0 after:transition-opacity hover:after:opacity-100 hover:after:delay-100 focus-visible:after:opacity-100 data-dragging:after:opacity-100 data-dragging:after:delay-0"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SB.min}
      aria-valuemax={SB.max}
      aria-valuenow={sidebarWidth()}
      tabindex="0"
      data-dragging={dragging() ? "" : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        from = e.clientX
        base = untrack(sidebarWidth)
        last = base
        setDragging(true)
        release = beginResize("sidebar")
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
      onDblClick={() => (commit(SB.width), localStorage.setItem(WIDTH_KEY, String(SB.width)))}
      onKeyDown={(e) => {
        const step = e.shiftKey ? SB.bigStep : SB.step
        const next = e.key === "ArrowLeft" ? untrack(sidebarWidth) - step : e.key === "ArrowRight" ? untrack(sidebarWidth) + step : NaN
        if (Number.isNaN(next)) return
        e.preventDefault()
        commit(clampWidth(next))
        localStorage.setItem(WIDTH_KEY, String(last))
      }}
    />
  )
}

function RenameField(props: { session: Session }) {
  let done = false
  const commit = (value: string) => {
    if (done) return
    done = true
    setRenaming(undefined)
    const title = value.trim()
    if (title && title !== titleOf(props.session)) void updateThread(props.session.id, { title })
  }
  return (
    <Input
      bare
      data-rename=""
      class="-mx-1 w-full rounded-sm bg-card px-1 text-foreground caret-primary outline-none"
      ref={(el: HTMLInputElement) => queueMicrotask(() => (el.focus(), el.select()))}
      defaultValue={titleOf(props.session)}
      aria-label="Channel name"
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "Enter") commit((e.currentTarget as HTMLInputElement).value)
        if (e.key === "Escape") ((done = true), setRenaming(undefined))
      }}
      onBlur={(e: FocusEvent) => commit((e.currentTarget as HTMLInputElement).value)}
    />
  )
}

let suppressClick = false
const swallowClick = () => ((suppressClick = true), requestAnimationFrame(() => requestAnimationFrame(() => (suppressClick = false))))

const orbOf = (session: Session) => {
  const status = statusOf(session)
  return status === "working" || status === "needs" ? status : undefined
}

function Row(props: { session: Session; selected: boolean; multi: boolean; current: string | undefined; navigate: (to: string) => void }) {
  const glyph = () => glyphOf(props.session)
  const linger = () => lingering().get(props.session.id)
  let row!: HTMLAnchorElement
  let icon!: HTMLSpanElement
  let start: { x: number; y: number; id: number; mouse: boolean } | undefined
  let dragging = false
  let ghost: HTMLElement | undefined

  const dragStart = (e: PointerEvent) => {
    const box = row.getBoundingClientRect()
    ghost = row.cloneNode(true) as HTMLElement
    ghost.classList.add("fixed", "z-50", "pointer-events-none", "list-none", "bg-sidebar-row-active", "shadow-lg")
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
    if (over) {
      g.remove()
      const session = untrack(() => props.session)
      const from = { rect: icon.getBoundingClientRect(), glyph: icon.innerHTML }
      return pin(session, from)
    }
    dropBack(g, row.getBoundingClientRect().top - parseFloat(g.style.top))
  }

  return (
    <div
      ref={(el) => {
        if (takeEntering(props.session.id)) el.setAttribute("data-entering", "")
      }}
      data-row-wrap=""
      class="group/row relative touch-pan-y scroll-my-6 rounded-(--control-radius) [contain-intrinsic-size:auto_--spacing(8)] [content-visibility:auto] data-entering:transition-[opacity,clip-path] data-entering:duration-200 data-entering:starting:opacity-0 data-entering:starting:[clip-path:inset(0_0_100%_0)]"
      data-id={props.session.id}
      data-lingering={linger() ? "" : undefined}
      data-archived={props.session.meta.archived ? "" : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        hidePeek()
        e.currentTarget.querySelector<HTMLElement>("[data-row-more]")?.click()
      }}
    >
      <a
        ref={row}
        href={`/t/${props.session.id}`}
        data-row=""
        class="flex h-8 w-full min-w-0 cursor-pointer select-none items-center gap-(--sidebar-control-gap) overflow-hidden rounded-(--control-radius) px-(--sidebar-row-content-inset) py-1.5 text-left font-medium text-sm text-sidebar-muted-foreground/80 no-underline outline-hidden [-webkit-user-drag:none] hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-sidebar-row-active active:text-sidebar-foreground data-selected:bg-sidebar-row-selected data-selected:text-sidebar-foreground data-unread:text-sidebar-foreground data-multi:bg-primary/10 data-multi:ring-1 data-multi:ring-inset data-multi:ring-primary/30 group-data-archived/row:text-sidebar-muted-foreground/60 group-has-[[data-row-more][aria-expanded=true]]/row:bg-sidebar-row-hover group-has-[[data-row-more][aria-expanded=true]]/row:text-sidebar-foreground group-data-lingering/row:pointer-events-none group-data-lingering/row:opacity-0 transition-opacity"
        draggable={false}
        data-selected={props.selected ? "" : undefined}
        data-multi={props.multi ? "" : undefined}
        data-status={statusOf(props.session) === "idle" ? undefined : statusOf(props.session)}
        data-unread={props.session.meta.unread ? "" : undefined}
        aria-current={props.selected ? "page" : undefined}
        onPointerEnter={(e) => peekEnter(untrack(() => props.session), e.currentTarget)}
        onPointerLeave={() => peekLeave()}
        onPointerDown={(e) => {
          hidePeek()
          if (e.button !== 0 || renaming() === untrack(() => props.session.id)) return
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
          if (selected().length) setSelected([])
        }}
        onDblClick={(e) => (e.target as HTMLElement).closest("[data-row-title]") && setRenaming(untrack(() => props.session.id))}
      >
        <span data-row-icon="" class={"grid size-4 flex-none place-items-center " + glyph().hue} ref={icon}>
          <TockIcon name={glyph().icon} color={glyph().tone} size={16} selected={props.selected} />
        </span>
        <span data-row-title="" class="min-w-0 flex-1 truncate *:block *:truncate" dir={dirOf(titleOf(props.session))}>
          <Show when={renaming() === props.session.id} fallback={<TextMorph value={titleOf(props.session)} mode="calm" />}>
            <RenameField session={props.session} />
          </Show>
        </span>
        <span class="me-0.5 grid min-w-1.5 flex-none place-items-center transition-opacity empty:hidden group-hover/row:opacity-0 group-has-[[data-row-more][aria-expanded=true]]/row:opacity-0" skullet-ignore="">
          <Show when={orbOf(props.session)} fallback={<Show when={props.session.meta.unread && !props.selected}><i class="block size-1.5 rounded-full bg-primary" role="img" aria-label="Unread" /></Show>}>
            {(status) => <Orb status={status()} />}
          </Show>
        </span>
      </a>
      <Show when={!props.session.meta.archived && !linger()}>
        <Pressable
          data-row-settle=""
          aria-label={"Settle " + titleOf(props.session)}
          class="absolute top-1/2 right-8 inline-flex h-6 -translate-y-1/2 items-center gap-1 rounded-md px-1.5 text-muted-foreground text-xs opacity-0 outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/row:opacity-100"
          onClick={() => archive([untrack(() => props.session)], props.current, props.navigate)}
        >
          <Icon name="check" size="chip" />
          Settle
        </Pressable>
      </Show>
      <MenuTrigger controller={threadMenu} payload={props.session} onPointerDown={() => hidePeek()} data-row-more="" class="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted-foreground opacity-0 outline-none transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring group-hover/row:opacity-100 aria-expanded:bg-accent aria-expanded:text-foreground aria-expanded:opacity-100 group-data-lingering/row:pointer-events-none group-data-lingering/row:opacity-0" aria-label={`Actions for ${titleOf(props.session)}`}>
        <Icon name="dots-three" size="channel" />
      </MenuTrigger>
      <Show when={linger()}>
        {(strip) => (
          <div class="absolute inset-0 flex items-center gap-1 rounded-(--control-radius) bg-sidebar-row-hover ps-3 pe-1 text-muted-foreground text-sm transition-opacity starting:opacity-0 data-failed:text-destructive-foreground" role="group" aria-label={strip().label} data-failed={strip().failed ? "" : undefined}>
            <span class="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden whitespace-nowrap">
              <Show when={strip().busy}>
                <span class="tds-spinner" />
              </Show>
              <TextMorph value={strip().label} mode="calm" />
            </span>
            <Show when={strip().undo}>
              {(undo) => (
                <Button size="xs" variant="ghost-muted" onClick={() => undo()()}>
                  Undo
                </Button>
              )}
            </Show>
            <Show when={strip().confirm}>
              {(ask) => (
                <>
                  <Button size="xs" variant="ghost-muted" onClick={() => ask().no()}>
                    Cancel
                  </Button>
                  <Button size="xs" variant="destructive-outline" onClick={() => ask().yes()}>
                    Delete
                  </Button>
                </>
              )}
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}

export function Sidebar() {
  const params = useParams<{ id?: string }>()
  const navigate = useNavigate()
  let roster!: HTMLDivElement
  // t3code's settled shelf (t3code:components/Sidebar.tsx): collapsed it lists only the open chat; expanded it shows the
  // newest ten and grows by 25 on "Show N more". Open/closed persists per browser, as t3code's does.
  const [archiveOpen, setArchiveOpenRaw] = createSignal(localStorage.getItem("tock.sidebar.settled-expanded") === "1")
  const setArchiveOpen = (next: (open: boolean) => boolean) => setArchiveOpenRaw((open) => (localStorage.setItem("tock.sidebar.settled-expanded", next(open) ? "1" : "0"), next(open)))
  const [settledShown, setSettledShown] = createSignal(10)
  const filterActive = () => filtering()

  // A row with an Undo strip stays where it was until the strip folds away, whatever its state already says.
  const visible = createMemo(() => app.sessions.filter((s) => lingering().has(s.id) || (!doomed().includes(s.id) && !((s.meta.snoozedUntil ?? 0) > minute()))))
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
  const archivedCount = createMemo(() => listed().filter((s) => s.meta.archived && !lingering().has(s.id)).length)
  const entries = createMemo<Entry[]>(() => {
    const v = channelView()
    const order = (list: Session[]) => (v.sort === "name" ? [...list].sort((a, b) => titleOf(a).localeCompare(titleOf(b))) : list)
    const list = order(listed())
    const live = list.filter((s) => !s.meta.archived || lingering().has(s.id))
    let rows: Entry[]
    if (v.group === "none") rows = live.map(rowEntry)
    else {
      const key = (s: Session) => (v.group === "status" ? STATUS_LABEL[statusOf(s)] : dayBucket(s.updatedAt))
      const buckets = new Map<string, Session[]>()
      for (const s of live) buckets.set(key(s), [...(buckets.get(key(s)) ?? []), s])
      const rank = v.group === "status" ? ["Needs you", "Working", "Failed", "Idle"] : ["Today", "Yesterday", "This week", "This month", "Older"]
      rows = [...buckets.entries()].sort(([a], [b]) => rank.indexOf(a) - rank.indexOf(b)).flatMap(([label, items]) => [groupEntry(label === "Idle" ? "Done" : label), ...items.map(rowEntry)])
    }
    if (!v.archived) return rows
    const archived = list.filter((s) => s.meta.archived && !lingering().has(s.id))
    if (archived.length === 0) return archiveOpen() && !filterActive() ? [...rows, ARCHIVE_HEAD, ARCHIVE_EMPTY] : rows
    if (!archiveOpen()) return [...rows, ARCHIVE_HEAD, ...archived.filter((s) => s.id === params.id).map(rowEntry)]
    const shown = archived.slice(0, settledShown())
    const rest = archived.length - shown.length
    return [...rows, ARCHIVE_HEAD, ...shown.map(rowEntry), ...(rest > 0 ? [{ kind: "more", count: rest } as Entry] : [])]
  })

  let shownFor: string | undefined
  createEffect(
    () => ({ id: params.id, index: entries().findIndex((entry) => entry.kind === "row" && entry.session.id === params.id) }),
    ({ id, index }) => {
      if (id === shownFor || index < 0) return
      shownFor = id
      requestAnimationFrame(() => roster?.querySelector(`[data-id="${CSS.escape(id ?? "")}"]`)?.scrollIntoView({ block: "nearest" }))
    },
  )

  // Reorder glide: when new activity lifts a chat, the rows that moved glide from where they were drawn to their new slot,
  // so the eye follows the chat that rose. Where a row was is derived from the previous order and today's row heights
  // (heights never depend on order), so nothing is cached between changes and nothing goes stale. Only rows in view move.
  const keyOf = (entry: Entry) => (entry.kind === "row" ? entry.session.id : entry.kind === "group" ? `group:${entry.label}` : entry.kind)
  let drawnOrder: string[] = []
  createEffect(
    () => entries().map(keyOf),
    (order: string[]) => {
      const before = drawnOrder
      drawnOrder = order
      const children = roster ? ([...roster.children] as HTMLElement[]) : []
      if (!before.length || children.length !== order.length || before.join() === order.join()) return
      const height = new Map<string, number>()
      children.forEach((el, i) => height.set(order[i]!, (children[i + 1]?.offsetTop ?? el.offsetTop + el.offsetHeight) - el.offsetTop))
      const was = new Map<string, number>()
      let y = children[0]!.offsetTop
      for (const key of before) {
        if (!height.has(key)) continue
        was.set(key, y)
        y += height.get(key)!
      }
      const top = roster.scrollTop
      const bottom = top + roster.clientHeight
      children.forEach((el, i) => {
        const from = was.get(order[i]!)
        const at = el.offsetTop
        if (from === undefined || Math.abs(from - at) < 1 || (at + el.offsetHeight < top && from + el.offsetHeight < top) || (at > bottom && from > bottom)) return
        glideFrom(el, from - at)
      })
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
  createHotkey(appHotkeys["sidebar.toggle"], () => toggleSidebar())

  return (
    <aside data-app-sidebar="" class="relative min-h-0 w-(--sb-w) flex-none overflow-hidden border-r border-sidebar-border bg-sidebar surface-grain text-sidebar-foreground transition-[width,opacity] duration-200 ease-out motion-reduce:transition-none data-collapsed:w-0 data-collapsed:opacity-0 in-data-resizing:transition-none in-data-narrow:has-[~[data-pane=thread]]:hidden in-data-narrow:has-[~[data-pane=home]]:w-auto! in-data-narrow:has-[~[data-pane=home]]:min-w-0 in-data-narrow:has-[~[data-pane=home]]:flex-1" style={{ "--sb-w": `${sidebarWidth()}px` }} data-backdrop-layer data-collapsed={sidebarOpen() || narrow() ? undefined : ""} aria-label="Channels" inert={!sidebarOpen() && !narrow()}>
      <div class="relative flex h-full flex-col [contain:layout_paint] in-data-narrow:w-full!" style={{ width: `${sidebarWidth()}px` }}>
        <div class="flex h-(--workspace-topbar-height) flex-none items-center justify-between px-(--sidebar-content-inset)">
          <IconButton data-sidebar-close="" class="in-data-narrow:invisible" label="Close sidebar" side="right" onClick={() => toggleSidebar(false)}>
            <Icon name="sidebar-simple" size="bar" />
          </IconButton>
          <span class="flex items-center gap-0.5">
            <BellButton />
            <IconButton label="Search" side="bottom" class="tds-search" onClick={() => setPaletteOpen(true)}>
              <Icon name="magnifying-glass" size="bar" />
            </IconButton>
          </span>
        </div>

        <ToastRow show />
        <Pins show />

        <div class="mt-3.5 flex h-8 flex-none items-center gap-0.5 ps-5 pe-2.5 font-medium text-sidebar-muted-foreground text-xs">
          <span class="min-w-0 flex-1">Channels</span>
          <IconButton size="icon-xs" label="New channel" side="bottom" onClick={startChat}>
            <Icon name="plus" size="bar" />
          </IconButton>
          <ChannelFilterButton />
        </div>

        <div class="relative min-h-0 flex-1 pt-0.5" onPointerLeave={() => peekLeave()}>
          <Skeleton fill label="Loading channels" loading={!app.sessionsLoaded && entries().length === 0} sample={() => <SampleRows />}>
            <div class="h-full">
              <Show
                when={entries().length > 0}
                fallback={
                  <div class="px-3 py-9">
                    <Empty art={filterActive() ? "search" : "hi"} small class="min-h-0 p-0 md:p-0" />
                  </div>
                }
              >
                <ScrollArea hideScrollbars scrollFade scrollFadePadding={false} viewportRef={(el) => (roster = el)} viewportClass="flex flex-col px-2.5 pb-4 *:flex-none" data-roster="">
                  <For each={entries()}>
                    {(entry) => {
                      if (entry.kind === "group") return <div class="flex h-7 items-end ps-2.5 pe-2 pb-1 font-medium text-sidebar-muted-foreground text-xs not-first:mt-2">{entry.label}</div>
                      if (entry.kind === "archive-empty")
                        return (
                          <div>
                            <Empty art="archive" small class="min-h-0 p-4 md:p-4" />
                          </div>
                        )
                      if (entry.kind === "archive")
                        return (
                          <Button variant="ghost-muted" size="sm" class="mt-3 w-full justify-start gap-1.5 ps-2.5 font-medium text-sidebar-muted-foreground text-xs hover:bg-transparent hover:text-sidebar-foreground" aria-expanded={archiveOpen() ? "true" : "false"} onClick={() => setArchiveOpen((open) => !open)}>
                            <span>Settled</span>
                            <span class="ms-auto tabular-nums">
                              <TextMorph value={archivedCount()} mode="roll" />
                            </span>
                            <MorphIcon name={archiveOpen() ? "chevron-up" : "chevron-down"} size="chip" class="flex-none" />
                          </Button>
                        )
                      if (entry.kind === "more")
                        return (
                          <Button variant="ghost-muted" size="sm" class="w-full justify-start gap-2.5 ps-2.5 font-normal text-sidebar-muted-foreground text-sm" onClick={() => setSettledShown((count) => count + 25)}>
                            <Icon name="caret-down" size="chip" class="flex-none" />
                            <span>Show {entry.count} more</span>
                          </Button>
                        )
                      return <Row session={entry.session} selected={params.id === entry.session.id} multi={selected().includes(entry.session.id)} current={params.id} navigate={navigate} />
                    }}
                  </For>
                </ScrollArea>
              </Show>
            </div>
          </Skeleton>
        </div>

        <div class="pointer-events-none absolute inset-x-3 bottom-3.5 z-20 flex h-10 translate-y-16 items-center gap-1 rounded-full dropdown-glass ps-4 pe-1.5 text-sm opacity-0 transition-[translate,opacity] duration-200 ease-drawer data-open:pointer-events-auto data-open:translate-y-0 data-open:opacity-100" data-open={selected().length > 1 ? "" : undefined} role="toolbar" aria-label="Selected channels" inert={selected().length > 1 ? undefined : true}>
          <b class="min-w-0 flex-1 whitespace-nowrap font-semibold tabular-nums">
            <TextMorph value={`${selected().length} selected`} mode="roll" />
          </b>
          <Button size="xs" variant="ghost-muted" onClick={() => (markRead(chosen()), setSelected([]))}>
            <Icon name="circle" size="menu" />
            Read
          </Button>
          <Button size="xs" variant="ghost-muted" onClick={() => (archive(chosen(), params.id, navigate), setSelected([]))}>
            <Icon name="archive" size="menu" />
            Archive
          </Button>
          <Button size="xs" variant="destructive-outline" onClick={() => (remove(chosen(), params.id, navigate), setSelected([]))}>
            <Icon name="trash" size="menu" />
            Delete
          </Button>
        </div>

        <footer class="flex h-14 flex-none items-center gap-3 ps-5 pe-3 text-sidebar-foreground text-sm">
          <span class="grid size-6 flex-none place-items-center rounded-full bg-muted font-medium text-foreground text-xs" aria-hidden="true">{app.owner?.name.charAt(0) ?? ""}</span>
          <b class="font-medium" title={app.owner?.email}>{app.owner?.name ?? ""}</b>
          {/* t3code's SidebarThreadUndoNotice: fills the footer's free space, never covers the list. */}
          <span data-motion="" class="flex h-6 min-w-0 flex-1 flex-row-reverse flex-wrap justify-start gap-x-1 overflow-hidden whitespace-nowrap text-2xs text-sidebar-muted-foreground leading-6" aria-live="polite">
            <Show when={undoNotice()}>
              {(notice) => (
                <span class="contents transition-opacity duration-200 ease-out starting:opacity-0">
                  <Pressable class="inline-flex min-w-0 shrink cursor-pointer items-center gap-0.5 font-medium text-sidebar-foreground underline-offset-2 hover:underline" onClick={() => undoNewestRow()}>
                    Undo ⌘Z
                  </Pressable>
                  <span>{notice().action + (notice().count > 1 ? " " + notice().count : "") + ","}</span>
                </span>
              )}
            </Show>
          </span>
          <IconButton label="Keyboard shortcuts" onClick={() => setShortcutsOpen(true)}>
            <Icon name="keyboard" size="bar" />
          </IconButton>
          <IconButton label="Settings">
            <Icon name="gear-six" size="bar" />
          </IconButton>
        </footer>
      </div>
      <Show when={!narrow()}>
        <ResizeHandle />
      </Show>
      <ThreadMenu />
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
      <Icon name="bell" size="bar" />
      <Show when={unreadNotes() > 0}>
        <i class="absolute top-1 right-1 size-1.5 rounded-full bg-primary" aria-hidden="true" />
      </Show>
    </IconButton>
  )
}

function SampleRows() {
  return (
    <div class="h-full">
      <For each={Array.from({ length: behavior.skeletonRows })} keyed={false}>
        {() => (
          <div class="flex h-8 items-center gap-(--sidebar-control-gap) px-(--sidebar-row-content-inset) text-sm">
            <span class="grid size-4 flex-none place-items-center">
              <Icon name="hash" size="channel" />
            </span>
            <span class="min-w-0 flex-1 truncate">Planning the week</span>
          </div>
        )}
      </For>
    </div>
  )
}
