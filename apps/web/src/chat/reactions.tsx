import { createEffect, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js"
import { Portal, type JSX } from "@solidjs/web"
import { Icon } from "@tock/ui/icon"
import { MorphIcon } from "@tock/ui/morph-icon"
import { createAck } from "../lib/ack"
import { animate } from "@tock/ui/motion"
import { tokens } from "@tock/tokens"
import { badgesOf, settledSince, setReaction } from "../state/reactions"

/** The bar under the face: Kiko's eight, in its order. */
export const BAR = ["❤️", "👍", "👎", "😂", "‼️", "❓", "😭", "🔥"] as const

const R = tokens.motion.react

export interface ReplyTarget {
  readonly ref: string
  readonly side: "me" | "agent"
  readonly text: string
}

/**
 * The reply feature plugs in here: call setReplyHandler(fn) once and every message's rail shows Reply, which hands fn
 * the message it points at. Until it is set the rail shows only React and the time.
 */
export const [replyHandler, setReplyHandler] = createSignal<((target: ReplyTarget) => void) | undefined>()
/** Opens the message menu (Reply, Copy) under the rail's More button; ReplyActions owns the menu and sets this. */
export const [menuHandler, setMenuHandler] = createSignal<((ref: string, anchor: HTMLElement) => void) | undefined>()
/** Copies a message's text; ReplyActions knows the text and sets this. */
export const [copyHandler, setCopyHandler] = createSignal<((ref: string) => Promise<void>) | undefined>()

const dayOf = (at: number) => new Date(at).toDateString()
/** The rail's stamp, as Duet writes it: "Today 1:03 PM", "Yesterday 9:12 AM", "Nov 24 6:40 PM". */
const timeOf = (at: number) => {
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  const now = Date.now()
  const day = dayOf(at) === dayOf(now) ? "Today" : dayOf(at) === dayOf(now - 86_400_000) ? "Yesterday" : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
  return `${day} ${time}`
}

/**
 * Reactable units: every bubble of a message plus anything inside it marked data-react (code blocks, attachments).
 * Components only mark themselves; Message finds them, gives each a stable ref and owns the one hover bar.
 */
const UNIT = ":scope > .tds-bubble, [data-react]"

interface Unit {
  readonly el: HTMLElement
  readonly ref: string
  readonly label: string
  /** The message's direct child that holds the unit: it makes room above itself while the unit wears a badge. */
  readonly lane: HTMLElement
}

/**
 * A unit's ref is "<message ref>#<key>": key is the file id, or the unit's kind and ordinal ("code2"). The message's
 * last bubble keeps the bare message ref, so reactions made before units existed (and the agent's) stay where they were.
 */
export const messageRef = (ref: string) => ref.split("#", 1)[0]!

const sameUnits = (a: readonly Unit[], b: readonly Unit[]) => a.length === b.length && a.every((unit, i) => unit.el === b[i]!.el && unit.ref === b[i]!.ref && unit.lane === b[i]!.lane)

/** Where the emoji you tapped was, per ref: your new badge flies from there to its corner. */
const flights = new Map<string, DOMRect>()

/** A message in the transcript: its units, the hover rail (React, Reply, time), the bar, and each unit's badges. */
export function Message(props: { sessionId: string; side: "me" | "agent"; target?: string; at: number | null; text: string; children: JSX.Element }) {
  let root!: HTMLDivElement
  let bar: HTMLDivElement | undefined
  const [units, setUnits] = createSignal<readonly Unit[]>([])
  const [active, setActive] = createSignal<Unit>()
  const [spot, setSpot] = createSignal<{ x: number; y: number; mode: "side" | "corner" }>()
  const [held, setHeld] = createSignal(false)
  const [copied, ackCopy] = createAck()
  const [open, setOpen] = createSignal<{ anchor: HTMLButtonElement; unit: Unit }>()

  const laneOf = (el: HTMLElement) => {
    let at = el
    while (at.parentElement && at.parentElement !== root) at = at.parentElement
    return at
  }
  const scan = () => {
    const target = untrack(() => props.target)
    const found = target ? [...root.querySelectorAll<HTMLElement>(UNIT)].filter((el) => el.closest(".tds-msg") === root) : []
    const seen = new Map<string, number>()
    const keyed = found.map((el) => {
      const kind = el.dataset.react ?? "b"
      const n = (seen.get(kind) ?? 0) + 1
      seen.set(kind, n)
      return { el, kind, key: kind.includes(":") ? kind : `${kind}${n}` }
    })
    const main = keyed.findLast((unit) => unit.kind === "b") ?? keyed.at(-1)
    const next = keyed.map(({ el, key }, i): Unit => ({ el, ref: keyed[i] === main ? target! : `${target}#${key}`, label: el.dataset.reactLabel ?? "message", lane: laneOf(el) }))
    if (!sameUnits(next, untrack(units))) setUnits(next)
  }
  let frame = 0
  const observer = new MutationObserver((records) => {
    if (records.every((record) => record.target instanceof Element && record.target.closest(".tds-rx-anchor, .tds-msg-rail"))) return
    frame ||= requestAnimationFrame(() => ((frame = 0), scan()))
  })
  onSettled(() => {
    scan()
    observer.observe(root, { childList: true, subtree: true })
  })
  createEffect(
    () => props.target,
    () => void (frame ||= requestAnimationFrame(() => ((frame = 0), scan()))),
  )
  onCleanup(() => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  })

  const unitAt = (node: EventTarget | null) => {
    const list = untrack(units)
    for (let at = node instanceof Element ? node : null; at && at !== root; at = at.parentElement) {
      const unit = list.find((item) => item.el === at)
      if (unit) return unit
    }
    return undefined
  }
  /**
   * The unit your pointer is level with, wherever it is on the message's row: over the bubble, beside it in the empty
   * column, or between two of its bubbles (the nearest one). Before, the rail only woke over a bubble itself.
   */
  const unitNear = (event: PointerEvent) => {
    if (bar?.contains(event.target as Node)) return untrack(active)
    const hit = unitAt(event.target)
    if (hit) return hit
    let best: Unit | undefined
    let gap = Number.POSITIVE_INFINITY
    for (const unit of untrack(units)) {
      const box = unit.el.getBoundingClientRect()
      const off = event.clientY < box.top ? box.top - event.clientY : event.clientY > box.bottom ? event.clientY - box.bottom : 0
      if (off < gap) (gap = off), (best = unit)
    }
    return best
  }
  let moved = 0
  const track = (event: PointerEvent) => {
    if (event.pointerType === "touch" || moved) return
    moved = requestAnimationFrame(() => {
      moved = 0
      activate(unitNear(event))
    })
  }
  onCleanup(() => cancelAnimationFrame(moved))
  /**
   * Kiko's placement (MessageActions + actionsPlacement): beside the unit, level with its middle, when the column leaves
   * room for the actions and the time; otherwise on the unit's top edge, inside its near corner, on a raised capsule.
   * The room is judged against a fixed width (the capsule plus the time's reserve), never the rail's current width, so
   * hiding the time in the corner can't flip the decision back and forth. Positions come from layout offsets, so a unit
   * still sliding in on its entrance transform already has its final place, and nothing is measured while you move.
   */
  const offsetIn = (el: HTMLElement) => {
    let top = 0
    let left = 0
    for (let at: HTMLElement | null = el; at && at !== root; at = at.offsetParent as HTMLElement | null) {
      top += at.offsetTop
      left += at.offsetLeft
    }
    return { top, left, width: el.offsetWidth, height: el.offsetHeight }
  }
  const activate = (unit: Unit | undefined) => {
    if (!unit || !bar) return
    if (unit === untrack(active) && untrack(spot)) return
    setActive(unit)
    const pill = bar.querySelector<HTMLElement>(".tds-msg-pill")
    const at = offsetIn(unit.el)
    const gap = tokens.space[4] ?? 0
    const w = (pill?.offsetWidth ?? bar.offsetWidth) + (props.at ? tokens.size["rail-time"] : 0)
    const h = pill?.offsetHeight ?? bar.offsetHeight
    const room = props.side === "agent" ? root.clientWidth - (at.left + at.width) : at.left
    const beside = at.top + at.height / 2 - h / 2
    if (room >= w + gap) setSpot(props.side === "agent" ? { x: at.left + at.width + gap, y: beside, mode: "side" } : { x: at.left - gap - w, y: beside, mode: "side" })
    else {
      const inside = tokens.space[4] ?? 0
      const lift = h * tokens.motion["rail-lift"]
      setSpot(props.side === "agent" ? { x: at.left + inside, y: at.top - lift, mode: "corner" } : { x: at.left + at.width - inside - (pill?.offsetWidth ?? 0), y: at.top - lift, mode: "corner" })
    }
  }
  const busy = () => untrack(open) !== undefined || untrack(held)
  const rest = () => {
    if (busy() || root.matches(":hover") || bar?.contains(document.activeElement)) return
    setActive(undefined)
  }

  let press = 0
  const touchDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch") return
    const unit = unitAt(event.target)
    if (!unit) return
    clearTimeout(press)
    press = window.setTimeout(() => (activate(unit), setHeld(true)), tokens.motion.duration["long-press"])
  }
  const cancel = () => clearTimeout(press)
  const outside = (event: PointerEvent) => {
    if (untrack(held) && !root.contains(event.target as Node)) (setHeld(false), setActive(undefined))
  }
  document.addEventListener("pointerdown", outside, true)
  onCleanup(() => (cancel(), document.removeEventListener("pointerdown", outside, true)))

  const closeBar = (refocus: boolean) => {
    const anchor = untrack(open)?.anchor
    setOpen(undefined)
    setHeld(false)
    if (refocus) anchor?.focus()
    else queueMicrotask(rest)
  }
  /** Kiko's tap: the badge leaves the emoji once your old one is mostly gone, and the bar goes a beat later, in one frame (motion.react). */
  const pick = (ref: string, emoji: string, from: DOMRect) => {
    flights.set(ref, from)
    void setReaction(untrack(() => props.sessionId), ref, emoji)
    setTimeout(() => closeBar(false), R["bar-gone"])
  }
  const mainUnit = () => untrack(units).find((unit) => unit.ref === untrack(() => props.target)) ?? untrack(units).at(-1)

  return (
    <div
      ref={root}
      class="tds-msg"
      data-side={props.side}
      data-held={held() || open() ? "" : undefined}
      onPointerOver={(event) => event.pointerType !== "touch" && activate(unitNear(event))}
      onPointerEnter={() => setSpot(undefined)}
      onPointerLeave={rest}
      onPointerDown={touchDown}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerMove={(event) => (cancel(), track(event))}
      onContextMenu={(event) => held() && event.preventDefault()}
      onFocusIn={(event) => activate(unitAt(event.target) ?? (bar?.contains(event.target as Node) ? (untrack(active) ?? mainUnit()) : undefined))}
      onFocusOut={(event) => !root.contains(event.relatedTarget as Node) && queueMicrotask(rest)}
    >
      {props.children}
      <Show when={props.target}>
        <div
          ref={bar}
          class="tds-msg-rail"
          role="toolbar"
          aria-label="Message actions"
          data-on={active() ? "" : undefined}
          data-mode={spot()?.mode}
          style={{ translate: `${spot()?.x ?? 0}px ${spot()?.y ?? 0}px` }}
        >
          <div class="tds-msg-pill">
          <button
            type="button"
            class="tds-msg-action tds-press"
            aria-label="React"
            aria-haspopup="menu"
            aria-expanded={open() ? "true" : "false"}
            data-tip=""
            data-tip-side="top"
            onClick={(event) => {
              const anchor = event.currentTarget
              const unit = untrack(active) ?? mainUnit()
              setOpen((now) => (now || !unit ? undefined : { anchor, unit }))
            }}
          >
            <Icon name="smiley" size="menu" />
          </button>
          <Show when={replyHandler()}>
            {(reply) => (
              <button type="button" class="tds-msg-action tds-press" aria-label="Reply" data-tip="" data-tip-side="top" onClick={() => reply()({ ref: props.target!, side: props.side, text: props.text })}>
                <Icon name="arrow-bend-up-left" size="menu" />
              </button>
            )}
          </Show>
          <Show when={copyHandler()}>
            {(copy) => (
              <button
                type="button"
                class="tds-msg-action tds-press"
                aria-label={copied() ? "Copied" : "Copy"}
                data-tip=""
                data-tip-side="top"
                onClick={(event) => {
                  // One press copies the bubble you are on; the icon morphs to a check right here.
                  const button = event.currentTarget
                  void Promise.resolve(copy()(messageRef((untrack(active) ?? mainUnit())?.ref ?? props.target!))).then(
                    () => ackCopy(button, "yes", "Copied"),
                    () => ackCopy(button, "no", "Could not copy"),
                  )
                }}
              >
                <MorphIcon name={copied() === "yes" ? "check" : "copy"} size="menu" />
              </button>
            )}
          </Show>
          <Show when={menuHandler()}>
            {(menu) => (
              <button type="button" class="tds-msg-action tds-press" aria-label="More" aria-haspopup="menu" data-tip="" data-tip-side="top" onClick={(event) => menu()(messageRef((untrack(active) ?? mainUnit())?.ref ?? props.target!), event.currentTarget)}>
                <Icon name="dots-three" size="menu" />
              </button>
            )}
          </Show>
          </div>
          <Show when={props.at}>{(at) => <time class="tds-msg-time num" datetime={new Date(at()).toISOString()}>{timeOf(at())}</time>}</Show>
        </div>
      </Show>
      <For each={units()} keyed={(unit) => unit.ref}>
        {(unit) => <Badges sessionId={props.sessionId} side={props.side} unit={unit()} root={root} />}
      </For>
      <Show when={open()}>
        {(picking) => <ReactBar anchor={picking().anchor} mine={badgesOf(props.sessionId, picking().unit.ref).me} onPick={(emoji, from) => pick(picking().unit.ref, emoji, from)} onClose={closeBar} />}
      </Show>
    </div>
  )
}

type Who = "me" | "toast"

/**
 * One unit's reactions as Kiko's discs (TDS ReactionMotion): 27px, a 2px ring in the page colour, centred 9px above the
 * unit and 2px in from its outer corner. toast holds the corner and yours sits 20px inward, on top. The discs are
 * plain DOM driven from the store, so a leaving disc can finish shrinking while its replacement flies in.
 */
function Badges(props: { sessionId: string; side: "me" | "agent"; unit: Unit; root: HTMLElement }) {
  const { sessionId, side, unit, root } = untrack(() => ({ sessionId: props.sessionId, side: props.side, unit: props.unit, root: props.root }))
  let box!: HTMLDivElement
  const discs: { me?: HTMLElement; toast?: HTMLElement } = {}
  let shown: { me?: string; toast?: string } = {}
  let first = true

  /** Layout offsets, not boxes: a bubble still sliding in on its entrance transform already has its final corner. */
  const place = () => {
    let top = 0
    let left = 0
    for (let at: HTMLElement | null = unit.el; at && at !== root; at = at.offsetParent as HTMLElement | null) {
      top += at.offsetTop
      left += at.offsetLeft
    }
    box.style.top = `${top}px`
    box.style.left = `${side === "me" ? left : left + unit.el.offsetWidth}px`
  }
  const slot = (el: HTMLElement, n: number) => el.style.setProperty("--slot", String(n))
  const disc = (who: Who, emoji: string) => {
    const el = document.createElement(who === "me" ? "button" : "span")
    el.className = "tds-rx"
    el.dataset.who = who
    el.textContent = emoji
    if (el instanceof HTMLButtonElement) {
      el.type = "button"
      el.ariaLabel = `Your reaction ${emoji}. Remove it`
      el.addEventListener("click", () => void setReaction(sessionId, unit.ref, el.textContent ?? emoji))
    } else el.ariaLabel = `toast reacted ${emoji}`
    box.append(el)
    return el
  }
  /** Your old badge shrinks where it sits: 100% → 60% → 15% → gone, fading with it (motion.react.out). */
  const leave = (el: HTMLElement) => {
    el.dataset.leaving = ""
    const scale = R["out-scale"]
    const fade = R["out-fade"]
    const done = () => el.remove()
    const run = animate(el, scale.map((s, i) => ({ transform: `scale(${s})`, opacity: fade[i], offset: i / (scale.length - 1) })), { duration: R.out, easing: tokens.motion.curve.linear, fill: "forwards", joy: true })
    if (run) run.onfinish = done
    else done()
  }
  /** Slides a disc that keeps its emoji to its new slot. */
  const slide = (el: HTMLElement, n: number) => {
    const before = el.getBoundingClientRect().left
    slot(el, n)
    const dx = before - el.getBoundingClientRect().left
    if (dx) animate(el, [{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: R.slide, easing: tokens.motion.curve["react-slide"], joy: true })
  }
  /** Yours flies from the emoji you tapped, 4% big, ease-out, landing at 100% with no bounce; a wait hides it until launch. */
  const fly = (el: HTMLElement, from: DOMRect, wait: number) => {
    const at = el.getBoundingClientRect()
    const start = `translate(${from.left + from.width / 2 - (at.left + at.width / 2)}px, ${from.top + from.height / 2 - (at.top + at.height / 2)}px) scale(${R.lift})`
    const total = wait + R.fly
    const lift = wait / total
    const frames: Keyframe[] = wait
      ? [{ transform: start, opacity: 0, offset: 0 }, { transform: start, opacity: 0, offset: lift }, { transform: start, opacity: 1, offset: lift, easing: tokens.motion.curve["react-fly"] }, { transform: "none", opacity: 1, offset: 1 }]
      : [{ transform: start, easing: tokens.motion.curve["react-fly"] }, { transform: "none" }]
    animate(el, frames, { duration: total, easing: tokens.motion.curve.linear, joy: true })
  }
  /** toast has nothing to fly from, so its badge pops in place. */
  const pop = (el: HTMLElement, wait: number) =>
    animate(el, [{ transform: `scale(${R["pop-from"]})`, opacity: 0 }, { transform: `scale(${R["pop-peak"]})`, opacity: 1, offset: 0.6 }, { transform: "none", opacity: 1 }], { duration: R.pop, delay: wait, fill: "backwards", easing: tokens.motion.curve["react-pop"], joy: true })

  const sync = (next: { me?: string; toast?: string }) => {
    const live = !first && settledSince(sessionId)
    first = false
    const ref = unit.ref
    const from = flights.get(ref)
    flights.delete(ref)
    const has = next.me !== undefined || next.toast !== undefined
    if (has || !live) unit.lane.toggleAttribute("data-reacted", has)
    place()
    const slots: Record<Who, number> = next.me && next.toast ? { toast: 0, me: 1 } : { toast: 0, me: 0 }
    const replacing: Record<Who, boolean> = { me: false, toast: false }
    let removed = false
    for (const who of ["toast", "me"] as const) {
      const old = discs[who]
      if (!old || shown[who] === next[who]) continue
      discs[who] = undefined
      replacing[who] = next[who] !== undefined
      removed ||= !replacing[who]
      if (live) leave(old)
      else old.remove()
    }
    const settle = () => {
      if (!has) unit.lane.removeAttribute("data-reacted")
      place()
      for (const who of ["toast", "me"] as const) {
        const el = discs[who]
        if (el && el.style.getPropertyValue("--slot") !== String(slots[who])) live ? slide(el, slots[who]) : slot(el, slots[who])
      }
    }
    if (removed && live) setTimeout(settle, R.out)
    else settle()
    for (const who of ["toast", "me"] as const) {
      const emoji = next[who]
      if (emoji === undefined || discs[who]) continue
      const el = disc(who, emoji)
      slot(el, slots[who])
      discs[who] = el
      if (!live) continue
      const wait = replacing[who] ? R.launch : 0
      if (who === "me" && from) fly(el, from, wait)
      else pop(el, wait)
    }
    shown = { ...next }
  }

  const watch = new ResizeObserver(place)
  onSettled(() => {
    watch.observe(root)
    watch.observe(unit.el)
  })
  createEffect(
    () => {
      const now = badgesOf(sessionId, unit.ref)
      return { me: now.me, toast: now.toast }
    },
    (next) => sync(next),
  )
  onCleanup(() => (watch.disconnect(), unit.lane.removeAttribute("data-reacted")))

  return <div ref={box} class="tds-rx-anchor" data-side={side} role="group" aria-label={`Reactions on ${unit.label}`} />
}

/** The bar above the face (TDS ReactionMotion): centred on it, kept inside the window, the emoji you have tinted. */
function ReactBar(props: { anchor: HTMLElement; mine: string | undefined; onPick: (emoji: string, from: DOMRect) => void; onClose: (refocus: boolean) => void }) {
  let surface!: HTMLDivElement
  const [place, setPlace] = createSignal({ x: 0, y: 0, above: true })
  const items = () => [...surface.querySelectorAll<HTMLElement>("[data-pick]")]
  const measure = () => {
    const box = props.anchor.getBoundingClientRect()
    const gap = tokens.size["react-bar-gap"]
    const half = surface.offsetWidth / 2
    const edge = tokens.space[8] ?? 0
    const above = box.top - gap - surface.offsetHeight >= edge
    const x = Math.min(Math.max(box.left + box.width / 2, edge + half), innerWidth - edge - half)
    setPlace({ x, y: above ? box.top - gap : box.bottom + gap, above })
  }
  onSettled(() => {
    measure()
    animate(surface, [{ opacity: 0, scale: R["bar-from"] }, { opacity: 1, scale: 1 }], { duration: tokens.motion.duration["react-bar-in"], easing: tokens.motion.curve["react-slide"], joy: true })
    items()[0]?.focus({ preventScroll: true })
  })
  const outside = (event: PointerEvent) => {
    if (!surface.contains(event.target as Node) && !props.anchor.contains(event.target as Node)) props.onClose(false)
  }
  const scrolled = (event: Event) => {
    if (!surface.contains(event.target as Node)) props.onClose(false)
  }
  document.addEventListener("pointerdown", outside, true)
  document.addEventListener("scroll", scrolled, true)
  onCleanup(() => (document.removeEventListener("pointerdown", outside, true), document.removeEventListener("scroll", scrolled, true)))
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      return props.onClose(true)
    }
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLElement)
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault()
      return list[event.key === "Home" ? 0 : list.length - 1]?.focus()
    }
    const by = ({ ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[event.key]
    if (by === undefined || at < 0) return
    event.preventDefault()
    list[(at + by + list.length) % list.length]?.focus()
  }
  return (
    <Portal>
      <div ref={surface} class="tds-react-bar" data-material="solid" role="menu" aria-label="React" data-above={place().above ? "" : undefined} style={{ left: `${place().x}px`, top: `${place().y}px` }} onKeyDown={keys}>
        <For each={BAR} keyed={false}>
          {(emoji) => (
            <button type="button" role="menuitem" class="tds-react-emoji" data-pick={emoji()} data-mine={props.mine === emoji() ? "" : undefined} aria-label={emoji()} onClick={(event) => props.onPick(emoji(), event.currentTarget.getBoundingClientRect())}>
              {emoji()}
            </button>
          )}
        </For>
      </div>
    </Portal>
  )
}
