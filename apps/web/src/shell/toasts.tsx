import { createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { Icon, type IconName } from "@tock/ui/icon"
import { MorphIcon } from "@tock/ui/morph-icon"
import { Swap } from "@tock/ui/swap"
import { TextMorph } from "@tock/ui/text-morph"
import { lockAxis, velocityTracker } from "@tock/ui/motion"
import { tokens } from "@tock/tokens"

/**
 * Toasts, ported from t3code's (components/ui/toast.tsx over Base UI's Toast) into Solid and Tock's materials.
 *
 * - A typed toast (success, error, info, warning, loading) with its icon, a title that wraps, and a muted description;
 *   long errors clamp to four lines and offer Copy error.
 * - Actions: a primary, an optional secondary and extra buttons, inline or stacked under the text; an expandable
 *   "Show details" panel.
 * - The stack (top right, under the header): collapsed, each older toast scales down by a tenth and peeks 12px under
 *   the newest at the newest's height with its content hidden; hover or focus fans them out at full size 12px apart.
 *   Past three, the rest fade out until there is room.
 * - Enter slides in from the right edge; close slides back out; a swipe right or up throws it that way.
 * - A dismiss orb on the top-right corner; timers pause while you hover, while the tab is hidden or the window is not
 *   focused, so a toast only times out on time you could see it (t3's dismissAfterVisibleMs, for every toast).
 * - Anchored toasts: a small tooltip-style note above the control you pressed ("Copied").
 *
 * Tock keeps what it had on top: toasts of one group merge and count up ("Archived 3 chats"), a toast updates in place
 * (its icon swaps, its title rolls), Cmd+Z runs the newest Undo and Escape dismisses the newest.
 */

export type ToastType = "success" | "error" | "info" | "warning" | "loading"
/** The tones callers used before the port; each maps to a type. */
export type Tone = "done" | "mono" | "failed" | "working" | "needs" | "rose"
type Glyph = IconName | "spin"

const TONE_TYPE: Record<Tone, ToastType> = { done: "success", rose: "success", mono: "info", failed: "error", working: "loading", needs: "warning" }
const TYPE_ICON: Record<ToastType, Glyph> = { success: "check-circle", error: "warning-circle", info: "bell", warning: "warning-circle", loading: "spin" }

export interface ToastButton {
  readonly label: string
  readonly run: () => void
}

export interface ToastOptions {
  description?: string
  type?: ToastType
  /** The pre-port name for type; still accepted. */
  tone?: Tone
  /** A leading icon that replaces the type's own (t3's leadingIcon). */
  icon?: Glyph
  duration?: number
  action?: ToastButton
  secondary?: ToastButton
  actions?: readonly ToastButton[]
  /** Text behind a "Show details" toggle. */
  details?: string
  /** Actions under the text instead of beside it (t3's stacked-end). */
  stacked?: boolean
  /** Hide Copy error on an error toast. */
  noCopy?: boolean
  id?: string
  /** Toasts of one group merge into one, counting up: "Archived 3 chats". */
  group?: string
  plural?: (count: number) => string
  /** Progress toasts stay until updated with hold: false. */
  hold?: boolean
  onClose?: () => void
}

interface Item {
  readonly key: number
  readonly id: string
  readonly title: string
  readonly description?: string
  readonly type: ToastType
  readonly tone?: Tone
  readonly icon?: Glyph
  readonly action?: ToastButton
  readonly secondary?: ToastButton
  readonly actions: readonly ToastButton[]
  readonly details?: string
  readonly stacked: boolean
  readonly copy: boolean
  readonly group?: string
  readonly plural?: (count: number) => string
  readonly count: number
  readonly hold: boolean
  readonly onClose?: () => void
  readonly phase: "starting" | "open" | "ending"
  readonly swipe?: "right" | "up"
}

interface Clock {
  full: number
  left: number
  at: number
  timer?: ReturnType<typeof setTimeout>
}

const LIMIT = 3
const [items, setItems] = createSignal<Item[]>([])
const [expanded, setExpanded] = createSignal(false)
const paused = { over: false, hidden: false, blurred: false }
const [heights, setHeights] = createSignal<Record<string, number>>({})
const clocks = new Map<string, Clock>()
let serial = 0

const live = () => untrack(items).filter((item) => item.phase !== "ending")
const revisions = new Map<string, number>()
const patch = (id: string, change: (item: Item) => Item) => {
  revisions.set(id, (revisions.get(id) ?? 0) + 1)
  setItems((all) => all.map((item) => (item.id === id ? change(item) : item)))
}
const isPaused = () => paused.over || paused.hidden || paused.blurred

function arm(id: string, full?: number) {
  const clock = clocks.get(id)
  const item = live().find((entry) => entry.id === id)
  if (!clock || !item) return
  clearTimeout(clock.timer)
  if (full !== undefined) clock.full = clock.left = full
  clock.timer = undefined
  clock.at = Date.now()
  if (isPaused() || item.hold || item.type === "loading") return
  clock.timer = setTimeout(() => dismissToast(id), clock.left)
}

function pause(reason: keyof typeof paused, on: boolean) {
  if (paused[reason] === on) return
  const was = isPaused()
  paused[reason] = on
  if (reason === "over") setExpanded(on)
  const now = isPaused()
  if (was === now) return
  for (const [id, clock] of clocks) {
    if (!now) {
      arm(id)
      continue
    }
    if (clock.timer === undefined) continue
    clearTimeout(clock.timer)
    clock.timer = undefined
    clock.left = Math.max(tokens.motion.duration.confirm, clock.left - (Date.now() - clock.at))
  }
}

export const isToastOpen = (id: string) => live().some((item) => item.id === id)

/** Cmd+Z outside text fields runs the newest Undo, so the undo window is reachable from the keyboard. */
export function undoNewest(): boolean {
  const item = live().find((entry) => entry.action?.label === "Undo")
  if (!item?.action) return false
  item.action.run()
  return true
}

export function dismissToast(id: string, swipe?: "right" | "up") {
  const item = live().find((entry) => entry.id === id)
  if (!item) return
  clearTimeout(clocks.get(id)?.timer)
  clocks.delete(id)
  revisions.delete(id)
  serial += 1
  const ghost = id + "~" + serial
  const height = untrack(heights)[id]
  setHeights((all) => ({ ...all, [ghost]: height ?? tokens.size["toast-min"] }))
  setItems((all) => all.map((entry) => (entry.id === id ? { ...entry, id: ghost, phase: "ending", swipe } : entry)))
  item.onClose?.()
  setTimeout(() => {
    setItems((all) => all.filter((entry) => entry.id !== ghost))
    setHeights((all) => {
      const rest = { ...all }
      delete rest[ghost]
      if (!live().some((entry) => entry.id === id)) delete rest[id]
      return rest
    })
  }, tokens.motion.duration["toast-slide"])
}

const typeOf = (options: ToastOptions): ToastType => options.type ?? (options.tone ? TONE_TYPE[options.tone] : options.icon === "spin" ? "loading" : "success")
const fields = (title: string, options: ToastOptions) => ({
  title,
  description: options.description,
  type: typeOf(options),
  tone: options.tone,
  icon: options.icon,
  action: options.action,
  secondary: options.secondary,
  actions: options.actions ?? [],
  details: options.details,
  stacked: options.stacked ?? false,
  copy: !options.noCopy,
  hold: options.hold ?? false,
  onClose: options.onClose,
})
const timeoutOf = (options: ToastOptions) => options.duration ?? (typeOf(options) === "error" ? tokens.motion.toast.error : tokens.motion.toast.default)

/** One toast. Returns its id, for updateToast and dismissToast. */
export function toast(title: string, options: ToastOptions = {}): string {
  const twin = live().find((item) => (options.id && item.id === options.id) || (options.group && item.group === options.group))
  if (twin) {
    const count = options.group && twin.group === options.group ? twin.count + 1 : 1
    patch(twin.id, (item) => ({ ...item, ...fields(count > 1 && options.plural ? options.plural(count) : title, options), count }))
    arm(twin.id, timeoutOf(options))
    return twin.id
  }
  serial += 1
  const id = options.id ?? "toast-" + serial
  const full = timeoutOf(options)
  clocks.set(id, { full, left: full, at: Date.now() })
  setItems((all) => [{ key: serial, id, ...fields(title, options), group: options.group, plural: options.plural, count: 1, phase: "starting" }, ...all])
  // Base UI's starting style: mounted off the edge, released two frames later so the slide in is a transition.
  requestAnimationFrame(() => requestAnimationFrame(() => patch(id, (item) => (item.phase === "starting" ? { ...item, phase: "open" } : item))))
  queueMicrotask(() => arm(id))
  return id
}

/** Turn a toast into its next state: the icon swaps, the title rolls, the timer restarts. */
export function updateToast(id: string, title: string, options: Omit<ToastOptions, "id" | "group" | "plural"> = {}) {
  if (!isToastOpen(id)) return toast(title, options)
  patch(id, (item) => ({ ...item, ...fields(title, options), count: 1 }))
  arm(id, timeoutOf(options))
  return id
}

/** t3's toastManager.promise: a loading toast that becomes the result. */
export function toastPromise<T>(work: Promise<T>, text: { loading: string; success: string | ((value: T) => string); error: string | ((error: unknown) => string); description?: string }) {
  const id = toast(text.loading, { type: "loading", description: text.description, hold: true })
  work.then(
    (value) => updateToast(id, typeof text.success === "function" ? text.success(value) : text.success, { type: "success" }),
    (error: unknown) => updateToast(id, typeof text.error === "function" ? text.error(error) : text.error, { type: "error", description: error instanceof Error ? error.message : undefined }),
  )
  return work
}

/** Port of t3's buildVisibleToastLayout: closing toasts keep their slot so the rest move once, as they go. */
function layoutOf(list: readonly Item[], size: Record<string, number>) {
  let fullIndex = 0
  let fullOffset = 0
  let liveIndex = 0
  let liveOffset = 0
  const placed = new Map<string, { index: number; offset: number }>()
  for (const item of list) {
    const height = size[item.id] ?? tokens.size["toast-min"]
    if (item.phase === "ending") placed.set(item.id, { index: fullIndex, offset: fullOffset })
    else {
      placed.set(item.id, { index: liveIndex, offset: liveOffset })
      liveOffset += height
      liveIndex += 1
    }
    fullOffset += height
    fullIndex += 1
  }
  const front = list.find((item) => item.phase !== "ending")
  return { placed, front: front ? (size[front.id] ?? tokens.size["toast-min"]) : 0 }
}

function CopyError(props: { text: string }) {
  const [copied, setCopied] = createSignal(false)
  return (
    <button
      type="button"
      class="tds-toast-copy tds-press"
      aria-label={copied() ? "Copied error" : "Copy error"}
      data-tip=""
      onClick={() => void navigator.clipboard.writeText(props.text).then(() => (setCopied(true), setTimeout(() => setCopied(false), tokens.motion.toast.anchored)))}
    >
      <MorphIcon name={copied() ? "check" : "copy"} size="chip" />
    </button>
  )
}

function Details(props: { text: string }) {
  const [open, setOpen] = createSignal(false)
  return (
    <div class="tds-toast-details">
      <button type="button" class="tds-toast-more" aria-expanded={open() ? "true" : "false"} onClick={() => setOpen((now) => !now)}>
        <Icon name={open() ? "caret-up" : "caret-down"} size="chip" />
        {open() ? "Hide details" : "Show details"}
      </button>
      <Show when={open()}>
        <div class="tds-toast-panel tds-scroll" data-edge-fade="y">{props.text}</div>
      </Show>
    </div>
  )
}

function Card(props: { item: Item; index: number; offset: number }) {
  let start: { x: number; y: number } | undefined
  let axis: "x" | "y" | undefined
  const flick = velocityTracker()
  const [drag, setDrag] = createSignal({ x: 0, y: 0 })
  const [dragging, setDragging] = createSignal(false)
  const release = () => {
    if (!start) return
    start = undefined
    setDragging(false)
    const { x, y } = untrack(drag)
    const fast = flick.get() > tokens.motion.gesture["toast-flick"]
    if (axis === "x" && x > 0 && (x > tokens.size.swipe || fast)) dismissToast(untrack(() => props.item.id), "right")
    else if (axis === "y" && y < 0 && (-y > tokens.size.swipe || fast)) dismissToast(untrack(() => props.item.id), "up")
    else setDrag({ x: 0, y: 0 })
  }
  const observer = new ResizeObserver(([entry]) => {
    const height = Math.ceil(entry!.borderBoxSize[0]!.blockSize)
    const id = untrack(() => props.item.id)
    if (untrack(() => props.item.phase) !== "ending" && untrack(heights)[id] !== height) setHeights((all) => ({ ...all, [id]: height }))
  })
  onCleanup(() => observer.disconnect())
  const act = (button: ToastButton | undefined) => {
    const id = props.item.id
    const before = revisions.get(id)
    button?.run()
    if (revisions.get(id) === before) dismissToast(id)
  }
  const glyph = () => props.item.icon ?? TYPE_ICON[props.item.type]
  const tint = () => (props.item.tone === "rose" ? "rose" : props.item.type)
  const trailing = () => (props.item.type === "error" && !!props.item.description && props.item.copy) || !!props.item.action || !!props.item.secondary || props.item.actions.length > 0
  const height = () => heights()[props.item.id]
  return (
    <div
      class="tds-toast tds-over"
      role={props.item.type === "error" ? "alert" : "status"}
      data-toast-id={props.item.id}
      data-type={props.item.type}
      data-front={props.index === 0 && props.item.phase !== "ending" ? "" : undefined}
      data-back={props.index > 0 ? "" : undefined}
      data-limited={props.index >= LIMIT && props.item.phase !== "ending" ? "" : undefined}
      data-starting={props.item.phase === "starting" ? "" : undefined}
      data-gone={props.item.phase === "ending" ? "" : undefined}
      data-swipe={props.item.swipe}
      data-swiping={dragging() ? "" : undefined}
      style={{ "--toast-index": props.index, "--toast-offset-y": props.offset + "px", "--toast-height": height() ? height() + "px" : undefined, "--toast-swipe-x": drag().x + "px", "--toast-swipe-y": drag().y + "px" }}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest("button, a, .tds-toast-panel")) return
        start = { x: e.clientX, y: e.clientY }
        axis = undefined
        flick.reset()
      }}
      onPointerMove={(e) => {
        if (!start) return
        const dx = e.clientX - start.x
        const dy = e.clientY - start.y
        axis ??= lockAxis(dx, dy)
        if (!axis) return
        if (!untrack(dragging)) (e.currentTarget.setPointerCapture(e.pointerId), setDragging(true))
        flick.push(axis === "x" ? e.clientX : -e.clientY, e.timeStamp)
        // Toward a dismiss direction it follows the finger; the other way it resists (Base UI's damping).
        setDrag(axis === "x" ? { x: dx > 0 ? dx : dx * tokens.motion.gesture.rubber, y: 0 } : { x: 0, y: dy < 0 ? dy : dy * tokens.motion.gesture.rubber })
      }}
      onPointerUp={() => release()}
      onPointerCancel={() => ((axis = undefined), release())}
    >
      <button type="button" class="tds-toast-close" aria-label="Dismiss notification" onClick={() => dismissToast(props.item.id)}>
        <Icon name="x" size="chip" />
      </button>
      <div ref={(el) => observer.observe(el)} class="tds-toast-content" data-stacked={props.item.stacked ? "" : undefined} data-trailing={trailing() ? "" : undefined}>
        <div class="tds-toast-text">
          <div class="tds-toast-head">
            <span class={"tds-toast-glyph tds-toast-tint-" + tint()}>
              <Swap on={glyph() !== "spin"} a={<span class="tds-spinner" />} b={<MorphIcon name={glyph() === "spin" ? "check" : (glyph() as IconName)} size="toast-glyph" />} />
            </span>
            <b class="tds-toast-title">
              <TextMorph value={props.item.title} mode="calm" />
              <Show when={props.item.count > 1 && !props.item.plural}>
                <span class="tds-toast-count num">
                  {" ×"}
                  <TextMorph value={props.item.count} mode="roll" />
                </span>
              </Show>
            </b>
          </div>
          <Show when={props.item.description}>
            <span class="tds-toast-line" data-clamp={props.item.type === "error" && (props.item.description?.length ?? 0) >= tokens.limit["toast-clamp"] ? "" : undefined} dir="auto">
              {props.item.description}
            </span>
          </Show>
          <Show when={props.item.details}>{(text) => <Details text={text()} />}</Show>
        </div>
        <Show when={trailing()}>
          <div class="tds-toast-actions">
            <Show when={props.item.type === "error" && props.item.copy && props.item.description}>{(text) => <CopyError text={text()} />}</Show>
            <For each={props.item.actions} keyed={false}>
              {(button) => (
                <button type="button" class="tds-toast-action tds-press" data-variant="outline" onClick={() => act(button())}>
                  {button().label}
                </button>
              )}
            </For>
            <Show when={props.item.secondary}>
              {(button) => (
                <button type="button" class="tds-toast-action tds-press" data-variant="outline" onClick={() => act(button())}>
                  {button().label}
                </button>
              )}
            </Show>
            <Show when={props.item.action}>
              {(button) => (
                <button type="button" class="tds-toast-action tds-press" onClick={() => act(button())}>
                  {button().label}
                </button>
              )}
            </Show>
          </div>
        </Show>
      </div>
    </div>
  )
}

export function Toasts() {
  const layout = createMemo(() => layoutOf(items(), heights()))
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented) return
    if ([...document.querySelectorAll('[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]')].some((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getBoundingClientRect().width > 0)) return
    const newest = live()[0]
    if (newest) dismissToast(newest.id)
  }
  const onVisibility = () => pause("hidden", document.hidden)
  const onBlur = () => pause("blurred", true)
  const onFocus = () => pause("blurred", false)
  document.addEventListener("keydown", onKey)
  document.addEventListener("visibilitychange", onVisibility)
  addEventListener("blur", onBlur)
  addEventListener("focus", onFocus)
  onCleanup(() => {
    document.removeEventListener("keydown", onKey)
    document.removeEventListener("visibilitychange", onVisibility)
    removeEventListener("blur", onBlur)
    removeEventListener("focus", onFocus)
  })
  return (
    <>
      <section
        class="tds-toasts"
        aria-live="polite"
        aria-label="Notifications"
        data-expanded={expanded() ? "" : undefined}
        style={{ "--toast-frontmost-height": layout().front + "px" }}
        onMouseEnter={() => pause("over", true)}
        onMouseLeave={(e) => !e.currentTarget.contains(document.activeElement) && pause("over", false)}
        onFocusIn={() => pause("over", true)}
        onFocusOut={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && !e.currentTarget.matches(":hover") && pause("over", false)}
      >
        <For each={items()} keyed={(item) => item.key}>
          {(item) => <Card item={item()} index={layout().placed.get(item().id)?.index ?? 0} offset={layout().placed.get(item().id)?.offset ?? 0} />}
        </For>
      </section>
      <AnchoredToasts />
    </>
  )
}

interface Anchored {
  readonly key: number
  readonly title: string
  readonly type?: ToastType
  readonly x: number
  readonly y: number
  readonly below: boolean
  readonly phase: "starting" | "open" | "ending"
}
const [anchored, setAnchored] = createSignal<Anchored[]>([])

/**
 * t3's anchored toast: a tooltip-sized note right above the control you pressed ("Copied"), fading and scaling in from
 * .98, gone after a second; below the control when there is no room above it.
 */
export function anchoredToast(anchor: Element, title: string, options: { type?: ToastType; duration?: number } = {}) {
  const box = anchor.getBoundingClientRect()
  const below = box.top < tokens.size["toast-top"]
  const x = box.left + box.width / 2
  const y = below ? box.bottom : box.top
  serial += 1
  const key = serial
  setAnchored((all) => [...all.filter((note) => Math.abs(note.x - x) > 1 || Math.abs(note.y - y) > 1), { key, title, type: options.type, x, y, below, phase: "starting" }])
  const set = (phase: Anchored["phase"]) => setAnchored((all) => all.map((note) => (note.key === key ? { ...note, phase } : note)))
  requestAnimationFrame(() => requestAnimationFrame(() => set("open")))
  setTimeout(() => {
    set("ending")
    setTimeout(() => setAnchored((all) => all.filter((note) => note.key !== key)), tokens.motion.duration["toast-content"])
  }, options.duration ?? tokens.motion.toast.anchored)
}

function AnchoredToasts() {
  return (
    <For each={anchored()} keyed={(note) => note.key}>
      {(note) => (
        <div
          class="tds-toast-anchored tds-over"
          role="status"
          data-type={note().type}
          data-below={note().below ? "" : undefined}
          data-starting={note().phase === "starting" ? "" : undefined}
          data-gone={note().phase === "ending" ? "" : undefined}
          style={{ left: note().x + "px", top: note().y + "px" }}
        >
          {note().title}
        </div>
      )}
    </For>
  )
}
