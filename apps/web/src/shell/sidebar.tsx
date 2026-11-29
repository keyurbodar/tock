import { MAIN_THREAD_ID } from "@tock/protocol"
import { beginResize } from "@tock/ui/motion"
import { Empty } from "../chat/empty"
import { animate, lockAxis, Skeleton } from "@tock/ui/motion"
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { MenuTrigger } from "@ui-sdk/solid/menu"
import { Icon } from "@tock/ui/icon"
import { MorphIcon } from "@tock/ui/morph-icon"
import { Orb } from "@tock/ui/orb"
import { TockIcon } from "@tock/ui/tock-icon"
import { tokens } from "@tock/tokens"
import { TextMorph } from "@tock/ui/text-morph"
import { glyphOf } from "../lib/glyph"
import { STATUS_LABEL, statusOf } from "../lib/status"
import { ChannelFilterButton, channelView, filtering } from "./channel-filter"
import { pressable } from "../lib/keys"
import { app, newThreadId, titleOf, updateThread, type Session } from "../state/app"
import { dirOf } from "../lib/dir"
import { minute } from "../lib/clock"
import { archive, doomed, lingering, markRead, pin, remove, renaming, selected, setRenaming, setSelected, takeEntering, threadMenu, ThreadMenu } from "./thread-menu"
import { dropping, Pins, setDropping } from "./pins"
import { hidePeek, Peek, peekEnter, peekLeave, peekToggle } from "./peek"
import { ToastRow } from "./session-stack"
import { MoveDialog } from "./move-dialog"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { appHotkeys, typing } from "./hotkeys"
import { setPaletteOpen } from "./palette"
import { narrow } from "./narrow"
import { setShortcutsOpen } from "./shortcuts"
import { centreOpen, setCentreOpen } from "./centre"
import { unreadNotes } from "../state/notes"

type Entry = { kind: "row"; session: Session } | { kind: "archive" } | { kind: "archive-empty" } | { kind: "group"; label: string }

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
  requestAnimationFrame(() => document.querySelector<HTMLElement>(next ? ".tds-sbt > .tds-ib" : ".tds-header-start > .tds-ib")?.focus({ preventScroll: true }))
}
export { sidebarOpen }

/** Sidebar width: dragged on its edge between the token min and max, double-click resets; persisted per browser. */
const WIDTH_KEY = "tock.sidebar.width"
const clampWidth = (w: number) => Math.round(Math.min(tokens.size["sidebar-max"], Math.max(tokens.size["sidebar-min"], w)))
const [sidebarWidth, setSidebarWidth] = createSignal(clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || tokens.size.sidebar))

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
      class="tds-sb-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={tokens.size["sidebar-min"]}
      aria-valuemax={tokens.size["sidebar-max"]}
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
      onDblClick={() => (commit(tokens.size.sidebar), localStorage.setItem(WIDTH_KEY, String(tokens.size.sidebar)))}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 8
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
    <input
      ref={(el) => queueMicrotask(() => (el.focus(), el.select()))}
      class="tds-row-rename"
      value={titleOf(props.session)}
      aria-label="Channel name"
      onKeyDown={(e) => {
        if (e.key === "Enter") commit(e.currentTarget.value)
        if (e.key === "Escape") ((done = true), setRenaming(undefined))
      }}
      onBlur={(e) => commit(e.currentTarget.value)}
    />
  )
}

const D = tokens.motion.duration
const curve = tokens.motion.curve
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
    ghost.classList.add("tds-row-lift")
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
    const pins = document.querySelector(".tds-pins")?.getBoundingClientRect()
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
    animate(g, [{ translate: "0 0" }, { translate: `0 ${row.getBoundingClientRect().top - parseFloat(g.style.top)}px` }], { duration: D.layout, easing: curve.sheet, fill: "forwards" }).onfinish = () => g.remove()
  }

  return (
    <div
      ref={(el) => {
        if (takeEntering(props.session.id)) el.setAttribute("data-entering", "")
      }}
      class="tds-row-wrap"
      data-id={props.session.id}
      data-lingering={linger() ? "" : undefined}
      data-archived={props.session.meta.archived ? "" : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        hidePeek()
        e.currentTarget.querySelector<HTMLElement>(".tds-row-more")?.click()
      }}
    >
      <a
        ref={row}
        href={`/t/${props.session.id}`}
        class="tds-row"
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
        onDblClick={(e) => (e.target as HTMLElement).closest(".tds-row-title") && setRenaming(untrack(() => props.session.id))}
      >
        <span class={`tds-row-icon ${glyph().hue}`} ref={icon}>
          <TockIcon name={glyph().icon} color={glyph().tone} size={tokens.icon.channel} selected={props.selected} />
        </span>
        <span class="tds-row-title" dir={dirOf(titleOf(props.session))}>
          <Show when={renaming() === props.session.id} fallback={<TextMorph value={titleOf(props.session)} mode="calm" />}>
            <RenameField session={props.session} />
          </Show>
        </span>
        <span class="tds-row-mark" skullet-ignore="">
          <Show when={orbOf(props.session)} fallback={<Show when={props.session.meta.unread && !props.selected}><i class="tds-unread" role="img" aria-label="Unread" /></Show>}>
            {(status) => <Orb status={status()} />}
          </Show>
        </span>
      </a>
      <MenuTrigger controller={threadMenu} payload={props.session} onPointerDown={() => hidePeek()} class="tds-row-more" aria-label={`Actions for ${titleOf(props.session)}`}>
        <Icon name="dots-three" size="channel" />
      </MenuTrigger>
      <Show when={linger()}>
        {(strip) => (
          <div class="tds-row-undo" role="group" aria-label={strip().label} data-failed={strip().failed ? "" : undefined}>
            <span class="tds-row-undo-text">
              <Show when={strip().busy}>
                <span class="tds-spinner" />
              </Show>
              <TextMorph value={strip().label} mode="calm" />
            </span>
            <Show when={strip().undo}>
              {(undo) => (
                <button type="button" class="tds-row-undo-act tds-press" onClick={() => undo()()}>
                  Undo
                </button>
              )}
            </Show>
            <Show when={strip().confirm}>
              {(ask) => (
                <>
                  <button type="button" class="tds-row-undo-act tds-press" onClick={() => ask().no()}>
                    Cancel
                  </button>
                  <button type="button" class="tds-row-undo-act tds-press" data-danger="" onClick={() => ask().yes()}>
                    Delete
                  </button>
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
  const [archiveOpen, setArchiveOpen] = createSignal(false)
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
    return [...rows, ARCHIVE_HEAD, ...(archiveOpen() ? archived.map(rowEntry) : [])]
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
        animate(el, [{ translate: `0 ${from - at}px` }, { translate: "0 0" }], { duration: tokens.motion.duration.layout, easing: tokens.motion.curve.sheet })
      })
    },
  )

  const chosen = () => app.sessions.filter((s) => selected().includes(s.id))
  const startChat = () => navigate(`/t/${newThreadId()}`)

  createHotkey(appHotkeys["chat.peek"], (e) => {
    if (typing(e.target) || pressable(e.target) || e.repeat) return
    const row = document.querySelector<HTMLElement>(".tds-row:hover") ?? document.querySelector<HTMLElement>(".tds-row[aria-current=page]")
    const session = app.sessions.find((item) => row && row.getAttribute("href") === `/t/${item.id}`)
    if (!row || !session) return
    e.preventDefault()
    peekToggle({ session, row })
  })
  createHotkey(appHotkeys["sidebar.toggle"], () => toggleSidebar())

  return (
    <aside class="tds-sidebar" style={{ "--sb-w": `${sidebarWidth()}px` }} data-backdrop-layer data-collapsed={sidebarOpen() || narrow() ? undefined : ""} aria-label="Channels" inert={!sidebarOpen() && !narrow()}>
      <div class="tds-sidebar-inner" style={{ width: `${sidebarWidth()}px` }}>
        <div class="tds-sbt">
          <button type="button" class="tds-ib" aria-label="Close sidebar" aria-expanded="true" data-tip="" data-tip-side="right" onClick={() => toggleSidebar(false)}>
            <Icon name="sidebar-simple" size="bar" />
          </button>
          <span class="tds-sbt-end">
            <BellButton />
            <button type="button" class="tds-ib tds-search" aria-label="Search" data-tip="" data-tip-side="bottom" onClick={() => setPaletteOpen(true)}>
              <Icon name="magnifying-glass" size="bar" />
            </button>
          </span>
        </div>

        <ToastRow show />
        <Pins show />

        <div class="tds-sec">
          <span>Channels</span>
          <button type="button" class="tds-ib" data-size="sec" aria-label="New channel" data-tip="" data-tip-side="bottom" onClick={startChat}>
            <Icon name="plus" size="bar" />
          </button>
          <ChannelFilterButton />
        </div>

        <div class="tds-chs" onPointerLeave={() => peekLeave()}>
          <Skeleton fill label="Loading channels" loading={!app.sessionsLoaded && entries().length === 0} sample={() => <SampleRows />}>
            <div class="h-full">
              <Show
                when={entries().length > 0}
                fallback={
                  <div class="px-12 py-36">
                    <Empty art={filterActive() ? "search" : "hi"} small />
                  </div>
                }
              >
                <div ref={roster} class="tds-roster tds-scroll h-full" tabindex="-1" data-edge-fade="y">
                  <For each={entries()}>
                    {(entry) => {
                      if (entry.kind === "group") return <div class="tds-ch-group">{entry.label}</div>
                      if (entry.kind === "archive-empty")
                        return (
                          <div class="tds-archive-empty">
                            <Empty art="archive" small />
                          </div>
                        )
                      if (entry.kind === "archive")
                        return (
                          <button type="button" class="tds-archive-head" aria-expanded={archiveOpen() ? "true" : "false"} onClick={() => setArchiveOpen((open) => !open)}>
                            <Icon name="archive" size="chip" class="tds-archive-icon" />
                            <span>Archived</span>
                            <span class="tds-archive-count num">
                              <TextMorph value={archivedCount()} mode="roll" />
                            </span>
                            <MorphIcon name={archiveOpen() ? "chevron-down" : "chevron-right"} size="chip" class="tds-archive-caret" />
                          </button>
                        )
                      return <Row session={entry.session} selected={params.id === entry.session.id} multi={selected().includes(entry.session.id)} current={params.id} navigate={navigate} />
                    }}
                  </For>
                </div>
              </Show>
            </div>
          </Skeleton>
        </div>

        <div class="tds-bulk tds-over" data-open={selected().length > 1 ? "" : undefined} role="toolbar" aria-label="Selected channels" inert={selected().length > 1 ? undefined : true}>
          <b class="num">
            <TextMorph value={`${selected().length} selected`} mode="roll" />
          </b>
          <button type="button" class="tds-press" onClick={() => (markRead(chosen()), setSelected([]))}>
            <Icon name="circle" size="menu" />
            Read
          </button>
          <button type="button" class="tds-press" onClick={() => (archive(chosen(), params.id, navigate), setSelected([]))}>
            <Icon name="archive" size="menu" />
            Archive
          </button>
          <button type="button" class="tds-press" data-danger="" onClick={() => (remove(chosen(), params.id, navigate), setSelected([]))}>
            <Icon name="trash" size="menu" />
            Delete
          </button>
        </div>

        <footer class="tds-me">
          <span class="tds-me-initial" aria-hidden="true">{app.owner?.name.charAt(0) ?? ""}</span>
          <b title={app.owner?.email}>{app.owner?.name ?? ""}</b>
          <span class="flex-1" />
          <button type="button" class="tds-ib" data-size="me" aria-label="Keyboard shortcuts" data-tip="" data-tip-side="top" onClick={() => setShortcutsOpen(true)}>
            <Icon name="keyboard" size="bar" />
          </button>
          <button type="button" class="tds-ib" data-size="me" aria-label="Settings" data-tip="" data-tip-side="top">
            <Icon name="gear-six" size="bar" />
          </button>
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
    <button
      type="button"
      class="tds-ib"
      data-bell=""
      aria-label={unreadNotes() ? `Notifications, ${unreadNotes()} new` : "Notifications"}
      aria-pressed={centreOpen() ? "true" : "false"}
      data-tip="Notifications"
      data-tip-side="bottom"
      onClick={() => setCentreOpen((open) => !open)}
    >
      <Icon name="bell" size="bar" />
      <Show when={unreadNotes() > 0}>
        <i class="tds-bd" aria-hidden="true" />
      </Show>
    </button>
  )
}

function SampleRows() {
  return (
    <div class="h-full">
      <For each={Array.from({ length: tokens.limit["skeleton-rows"] })} keyed={false}>
        {() => (
          <div class="tds-row">
            <span class="tds-row-icon">
              <Icon name="hash" size="channel" />
            </span>
            <span class="tds-row-title">Planning the week</span>
          </div>
        )}
      </For>
    </div>
  )
}
