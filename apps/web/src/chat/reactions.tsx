import { createEffect, createSignal, onCleanup, onSettled, Show, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Icon } from "@tock/ui/icon"
import { MorphIcon } from "@tock/ui/morph-icon"
import { createAck } from "../lib/ack"
import { tokens } from "@tock/tokens"

export interface ReplyTarget {
  readonly ref: string
  readonly side: "me" | "agent"
  readonly text: string
}

/**
 * Each chat's actions (Reply, Copy, More), registered by that chat's ReplyActions and read by its own messages. Kept
 * chats stay mounted side by side, so one global handler was overwritten by the newest and cleared when any one left.
 */
export interface MessageActions {
  readonly reply: (target: ReplyTarget) => void
  readonly copy: (ref: string) => Promise<void>
  readonly menu: (ref: string, anchor: HTMLElement) => void
}
const [actionsBy, setActionsBy] = createSignal<ReadonlyMap<string, MessageActions>>(new Map())
export const registerActions = (sessionId: string, actions: MessageActions) => {
  setActionsBy((now) => new Map(now).set(sessionId, actions))
  return () => setActionsBy((now) => (now.get(sessionId) === actions ? new Map([...now].filter(([id]) => id !== sessionId)) : now))
}

const dayOf = (at: number) => new Date(at).toDateString()
/** The rail's stamp, as Duet writes it: "Today 1:03 PM", "Yesterday 9:12 AM", "Nov 24 6:40 PM". */
const timeOf = (at: number) => {
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  const now = Date.now()
  const day = dayOf(at) === dayOf(now) ? "Today" : dayOf(at) === dayOf(now - 86_400_000) ? "Yesterday" : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })
  // Capy's rail: today reads only the time; other days lead with the day.
  return day === "Today" ? time : `${day} ${time}`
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

/** A message in the transcript: its units, the hover rail (React, Reply, time), the bar, and each unit's badges. */
export function Message(props: { sessionId: string; side: "me" | "agent"; target?: string; at: number | null; text: string; children: JSX.Element }) {
  let root!: HTMLDivElement
  let bar: HTMLDivElement | undefined
  const [units, setUnits] = createSignal<readonly Unit[]>([])
  const [active, setActive] = createSignal<Unit>()
  const [spot, setSpot] = createSignal<{ x: number; y: number; mode: "side" | "corner" }>()
  const [held, setHeld] = createSignal(false)
  const [copied, ackCopy] = createAck()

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
   * Capy's section rail: a hairline capsule (time, Reply, Copy, More) on the top right of the section you are on, just
   * above its first line. Placed from layout offsets once per section, never while you move within it.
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
    const at = offsetIn(unit.el)
    const gap = tokens.space[4] ?? 0
    // Your messages: the rail sits beside the bubble on its left, level with its top, so it never covers the reply line.
    if (props.side === "me") return void setSpot({ x: Math.max(0, at.left - bar.offsetWidth - gap), y: at.top, mode: "side" })
    setSpot({ x: Math.max(0, root.clientWidth - bar.offsetWidth), y: at.top - bar.offsetHeight - gap, mode: "side" })
  }
  const busy = () => untrack(held)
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

  const mainUnit = () => untrack(units).find((unit) => unit.ref === untrack(() => props.target)) ?? untrack(units).at(-1)

  return (
    <div
      ref={root}
      class="tds-msg"
      data-side={props.side}
      data-held={held() ? "" : undefined}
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
          <Show when={actionsBy().get(props.sessionId)?.reply}>
            {(reply) => (
              <button type="button" class="tds-msg-action tds-press" aria-label="Reply" data-tip="" data-tip-side="top" onClick={() => reply()({ ref: props.target!, side: props.side, text: props.text })}>
                <Icon name="arrow-bend-up-left" size="menu" />
              </button>
            )}
          </Show>
          <Show when={actionsBy().get(props.sessionId)?.copy}>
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
          <Show when={actionsBy().get(props.sessionId)?.menu}>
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
    </div>
  )
}
