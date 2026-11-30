import { createFold } from "./fold"
import { createEffect, createMemo, createSignal, For, Match, onCleanup, onSettled, Show, Switch, untrack } from "solid-js"
import { ack, afterLayout, enter, exit, scrollBehavior, Skeleton } from "@tock/ui/motion"
import { Icon } from "@tock/ui/icon"
import { MorphIcon, TextMorph } from "@tock/ui/motion"
import { tokens } from "@tock/tokens"
import { buildItems, type Item } from "./items"
import { Markdown } from "./markdown"
import { Trail, Typing, type Work } from "./trail"
import { AskCard } from "./ask"
import { ToolCard } from "./cards"
import { Message } from "./reactions"
import { splitFiles } from "./attachments"
import { Attachments } from "./files"
import { LinkMenu, openLinkMenu } from "./link"
import { parseQuote } from "./quote"
import { QuoteChip, ReplyActions } from "./reply"
import { app, isWorking, send, type ThreadState } from "../state/app"
import { cancelIdle, whenIdle } from "../lib/idle"

function Bubble(props: { item: Extract<Item, { kind: "user" | "routine" }>; queued?: boolean; has: (ref: string) => boolean }) {
  const mine = () => props.item.kind === "user"
  const parts = createMemo(() => splitFiles(props.item.text))
  const quoted = createMemo(() => parseQuote(parts().text))
  const fold = createFold(() => (props.item.kind === "user" ? props.item.ref : undefined) ?? props.item.key)
  return (
    <>
      <Show when={parts().files.length > 0}>
        <div class="tds-ref" data-ref={props.item.kind === "user" ? props.item.ref : undefined} data-kind="media" data-side={mine() ? "me" : "agent"} data-queued={props.queued ? "" : undefined}>
          <Attachments files={parts().files} side={mine() ? "me" : "agent"} queued={props.queued} />
        </div>
      </Show>
      <Show when={parts().text}>
        <div ref={(el) => fold.attach(el)} class="tds-bubble" dir="auto" data-side={mine() ? "me" : "agent"} data-ref={props.item.kind === "user" ? props.item.ref : undefined} data-queued={props.queued ? "" : undefined}>
          <Show when={quoted()}>{(quote) => <QuoteChip source={quote().ref} excerpt={quote().excerpt} kind={quote().kind} partial={quote().partial} exists={props.has(quote().ref)} />}</Show>
          <Show when={quoted() ? quoted()!.body.trim() : parts().text}>
            {(body) => (
              <div class="tds-bubble-rich">
                <Markdown text={body()} nested />
              </div>
            )}
          </Show>
          {fold.more()}
        </div>
      </Show>
    </>
  )
}

const WAVE = `M0 6${"q7.5 -6 15 0t15 0".repeat(20)}`

/** One finished exchange in the shapes a chat loads into: drawn as the transcript's bones while its messages load. */
const SAMPLE: readonly Item[] = [
  { kind: "divider", key: "divider", text: "Today" },
  { kind: "user", key: "user", text: "Plan the week ahead with me", images: [], at: null },
  { kind: "work", key: "work", steps: [], active: false, startedAt: 0, endedAt: 2000 },
  { kind: "text", key: "text", text: "Here is a first pass at the week, with the three things worth a look today.", streaming: false, at: null },
]

export function Transcript(props: { state: ThreadState | undefined; sessionId: string; kept?: boolean }) {
  let scroller!: HTMLDivElement
  let column!: HTMLDivElement
  let following = true
  let held = false
  let baseline = { top: 0, height: 0 }
  const [away, setAway] = createSignal(false)
  /** Entrances play only for what arrives after a chat's first paint, so opening or switching chats shows the history at rest. */
  const [ready, setReady] = createSignal(false)
  const distance = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  const toEnd = (smooth = false) => {
    following = true
    setAway(false)
    const height = scroller.scrollHeight
    const top = smooth ? scroller.scrollTop : Math.max(0, height - scroller.clientHeight)
    scroller.scrollTo({ top: height, behavior: smooth ? scrollBehavior() : "instant" })
    baseline = { top, height }
  }
  /** The scrollTop the follow glide last wrote: its own scroll events skip the reader-intent checks and their layout reads. */
  let ours = -1
  const onScroll = () => {
    if (ours >= 0 && Math.abs(scroller.scrollTop - ours) < 1) {
      ours = -1
      return
    }
    ours = -1
    if (scroller.scrollTop < tokens.limit["transcript-edge"] && untrack(depth) < untrack(items).length) {
      const pinnedTop = scroller.scrollTop < 1
      const fromEnd = pinnedTop ? scroller.scrollHeight : 0
      setDepth((now) => now + tokens.limit["transcript-step"])
      if (pinnedTop) requestAnimationFrame(() => (scroller.scrollTop = scroller.scrollHeight - fromEnd))
    }
    const next = { top: scroller.scrollTop, height: scroller.scrollHeight }
    const upward = next.height >= baseline.height && next.top < baseline.top - 1
    baseline = next
    if (upward) takeOver()
    if (!held && distance() <= tokens.size["column-bottom"]) following = true
    setAway(!following && distance() > tokens.size["column-bottom"])
  }
  /**
   * The one scroll owner while a reply grows (t3code's follow, ClaudeDevs "Now"): each frame glides scrollTop a share of
   * the way to the end (motion.stream.follow), so the newest line rises steadily instead of jumping a line per chunk. A
   * jump bigger than follow-snap (a sent message, a whole block at once) lands at once. It only runs while a reply is
   * streaming and you are following; anything that grows the chat at rest (follow-ups, the composer) still snaps.
   */
  let glide = 0
  const step = () => {
    glide = 0
    if (!following) return
    const gap = distance()
    if (gap <= 1) return
    if (gap > tokens.motion.stream["follow-snap"]) return toEnd()
    ours = scroller.scrollTop + Math.max(1, Math.round(gap * tokens.motion.stream.follow))
    scroller.scrollTop = ours
    baseline = { top: ours, height: baseline.height }
    glide = requestAnimationFrame(step)
  }
  const follow = () => {
    if (!glide) glide = requestAnimationFrame(step)
  }
  /**
   * A box that glides to its content's height (fit: the streaming bubble, the work-log pane) reports each frame's change;
   * while you follow the end, the chat moves by exactly that much in the same frame, so the newest line holds a steady
   * distance above the composer and nothing below it ever jumps.
   */
  const onFit = (e: Event) => {
    if (!following || held) return
    ours = scroller.scrollTop + (e as CustomEvent<number>).detail
    scroller.scrollTop = ours
    baseline = { top: ours, height: baseline.height }
  }
  onCleanup(() => cancelAnimationFrame(glide))
  /** The reader takes over the moment they wheel, touch, press, drag or select in the chat; following resumes only when they come back to the end themselves. */
  const takeOver = () => {
    following = false
    cancelAnimationFrame(glide)
    glide = 0
  }
  const press = () => {
    held = true
    takeOver()
  }
  const release = () => {
    if (!held) return
    held = false
    const selected = document.getSelection()
    if (distance() <= tokens.size["column-bottom"] && (!selected || selected.isCollapsed || !scroller.contains(selected.anchorNode))) following = true
  }
  const onSelect = () => {
    const selected = document.getSelection()
    if (selected && !selected.isCollapsed && scroller.contains(selected.anchorNode)) takeOver()
  }
  addEventListener("pointerup", release)
  addEventListener("pointercancel", release)
  addEventListener("touchend", release)
  document.addEventListener("selectionchange", onSelect)
  onCleanup(() => {
    removeEventListener("pointerup", release)
    removeEventListener("pointercancel", release)
    removeEventListener("touchend", release)
    document.removeEventListener("selectionchange", onSelect)
  })
  /**
   * Growth while you follow always glides (follow snaps only jumps past follow-snap). Snapping at rest closed the gap the
   * glide still trailed when a reply ended in one frame: the jump Keyur saw at the very end of a stream.
   */
  const grow = new ResizeObserver(() => {
    if (following) follow()
    else setAway(distance() > tokens.size["column-bottom"])
  })
  /** Show more and Show less hold the reader's place: the bubble they opened stays put instead of the chat chasing its end, unless a reply is streaming there. */
  const hold = () => {
    if (!isWorking(untrack(() => props.state))) following = false
  }
  onSettled(() => {
    scroller.addEventListener("tds-hold", hold)
    scroller.addEventListener("tds-fit", onFit)
    // border-box: the column's bottom padding is the composer and follow-up reserve; when it grows (chips arrive, the
    // composer gets taller) the chat must keep following the end, and a content-box observer never sees padding change.
    grow.observe(column, { box: "border-box" })
    toEnd()
  })
  onCleanup(() => grow.disconnect())
  const built = createMemo(() => (props.state ? buildItems(props.state.entries, props.state.live, props.state.pending, app.connection === "open" || app.connection === "connecting", Date.now(), props.state.steps, props.state.parting) : []))
  /** Every message's text by its ref, for replies: what a quote of the whole message says, and whether a quote's source is still here. */
  const refs = createMemo(() => new Map(built().flatMap((item) => (item.kind === "user" || item.kind === "text") && item.ref ? [[item.ref, item.kind === "user" ? (parseQuote(splitFiles(item.text).text)?.body ?? splitFiles(item.text).text) : item.text] as const] : [])))
  const groupOf = (item: Item) => (item.kind === "text" ? item.key.replace(/:\d+$/, "") : item.kind === "user" ? item.key : undefined)
  /** TDS CxDividersTime "New": a rose "N new" divider where the messages that arrived while you were scrolled up start; it stays until you send. */
  const [seen, setSeen] = createSignal<ReadonlySet<string>>()
  let jump: HTMLButtonElement | undefined
  let jumpShown = false
  createEffect(away, (on) => {
    if (on === jumpShown || !jump) return
    jumpShown = on
    if (on) enter.menu(jump)
    else exit.menu(jump)
  })
  createEffect(away, (on) => {
    if (on && !untrack(seen)) setSeen(new Set(untrack(built).flatMap((item) => groupOf(item) ?? [])))
    if (!on && !untrack(items).some((item) => item.key === "divider:new")) setSeen(undefined)
  })
  createEffect(
    () => props.sessionId,
    () => void setSeen(undefined),
  )
  createEffect(
    () => props.state?.pending.at(-1)?.id,
    (sent) => void (sent && setSeen(undefined)),
  )
  /** Opening an unread chat starts the divider at the server's read cursor: the replies after it are the "N new". */
  createEffect(
    () => (props.state?.fresh ? props.state.readFrom : null),
    (from) => {
      if (from === null || from === undefined || untrack(seen)) return
      setSeen(new Set(untrack(built).flatMap((item) => ((item.kind === "user" || item.kind === "text") && (item.at === null || item.at <= from) ? (groupOf(item) ?? []) : []))))
    },
  )
  const items = createMemo(() => {
    const all = built()
    const known = seen()
    if (!known) return all
    const at = all.findIndex((item) => groupOf(item) !== undefined && !known.has(groupOf(item)!))
    if (at < 0) return all
    const count = new Set(all.slice(at).flatMap((item) => groupOf(item) ?? [])).size
    return [...all.slice(0, at), { kind: "divider", key: "divider:new", text: `${count} new`, tone: "new" } as const, ...all.slice(at)]
  })
  const [depth, setDepth] = createSignal<number>(tokens.limit["transcript-window"])
  /** Long chats mount their newest items first and the rest as you scroll up (overflow-anchor keeps your place), so opening a 500-message chat costs what opening a short one does. */
  const shown = createMemo(() => {
    const all = items()
    return all.length > depth() ? all.slice(all.length - depth()) : all
  })
  createEffect(
    () => props.sessionId,
    () => void setDepth(tokens.limit["transcript-window"]),
  )
  /** The rest of a long chat mounts above the fold in idle slices right after it opens, so scrolling back later never waits on a mount. */
  let idle = 0
  const fill = () => {
    cancelIdle(idle)
    if (untrack(depth) >= untrack(items).length) return
    idle = whenIdle(() => {
      setDepth((now) => now + tokens.limit["transcript-step"])
      fill()
    })
  }
  createEffect(
    () => [props.sessionId, items().length] as const,
    () => fill(),
  )
  onCleanup(() => cancelIdle(idle))
  /** Messages that arrived while you were scrolled up: counted from the moment the pill appears. */
  const messages = createMemo(() => new Set(items().flatMap((item) => (item.kind === "text" ? [item.key.replace(/:\d+$/, "")] : item.kind === "user" ? [item.key] : []))).size)
  const [mark, setMark] = createSignal(0)
  createEffect(away, (on) => void (on && setMark(untrack(messages))))
  const unseen = () => (away() ? Math.max(0, messages() - mark()) : 0)
  const all = () => setDepth(Number.POSITIVE_INFINITY)
  addEventListener("tds-transcript-all", all)
  onCleanup(() => removeEventListener("tds-transcript-all", all))
  createEffect(
    () => props.state?.pending.at(-1)?.id,
    (sent) => {
      if (sent) requestAnimationFrame(() => toEnd())
    },
  )
  createEffect(
    () => props.sessionId,
    () => {
      requestAnimationFrame(() => toEnd())
    },
  )
  createEffect(
    () => (props.state?.phase !== "loading" && items().length > 0 ? props.sessionId : undefined),
    (painted) => {
      setReady(false)
      if (painted) return afterLayout(scroller, () => requestAnimationFrame(() => setReady(true)))
    },
  )
  const view = (item: () => Item) => (
    <Switch>
      <Match when={item().kind === "text"}>
        <Message sessionId={props.sessionId} side="agent" target={(item() as Extract<Item, { kind: "text" }>).ref} at={(item() as Extract<Item, { kind: "text" }>).at} text={(item() as Extract<Item, { kind: "text" }>).text}>
          <Markdown text={(item() as Extract<Item, { kind: "text" }>).text} streaming={(item() as Extract<Item, { kind: "text" }>).streaming} address={(item() as Extract<Item, { kind: "text" }>).ref} />
        </Message>
      </Match>
      <Match when={item().kind === "user" || item().kind === "routine"}>
        <Message sessionId={props.sessionId} side={item().kind === "user" ? "me" : "agent"} target={(item() as { ref?: string }).ref} at={(item() as Extract<Item, { kind: "user" | "routine" }>).at} text={(item() as Extract<Item, { kind: "user" | "routine" }>).text}>
          <Bubble item={item() as Extract<Item, { kind: "user" | "routine" }>} queued={(item() as { queued?: boolean }).queued === true} has={(ref) => refs().has(ref)} />
        </Message>
      </Match>
      <Match when={item().kind === "work"}>
        <Trail work={item() as Work} sessionId={props.sessionId} />
      </Match>
      <Match when={item().kind === "ask" && (item() as Extract<Item, { kind: "ask" }>)}>
        {(ask) => <AskCard sessionId={props.sessionId} ask={ask().ask} answer={ask().answer} pending={ask().pending} />}
      </Match>
      <Match when={item().kind === "card" && (item() as Extract<Item, { kind: "card" }>)}>
        {(card) => (
          // Cards and visuals are messages too: the same hover rail (react, reply, copy, more) wakes anywhere on their row.
          <Message sessionId={props.sessionId} side="agent" target={card().ref} at={card().at} text={"title" in card().card ? String((card().card as { title: string }).title) : ""}>
            <ToolCard sessionId={props.sessionId} card={card().card} />
          </Message>
        )}
      </Match>
      <Match when={item().kind === "typing"}>
        <Typing />
      </Match>
      <Match when={item().kind === "caption"}>
        <span class="tds-caption" data-side={(item() as Extract<Item, { kind: "caption" }>).side}>{(item() as Extract<Item, { kind: "caption" }>).text}</span>
      </Match>
      <Match when={item().kind === "divider"}>
        <div class="tds-divider" role="separator" data-tone={(item() as Extract<Item, { kind: "divider" }>).tone}>
          <Show when={(item() as Extract<Item, { kind: "divider" }>).tone === "passed"} fallback={<span class="tds-divider-rule" />}>
            <span class="tds-divider-wave"><svg viewBox="0 0 600 12" aria-hidden="true"><path d={WAVE} /></svg></span>
          </Show>
          <span class="tds-divider-text">{(item() as Extract<Item, { kind: "divider" }>).text}</span>
          <Show when={(item() as Extract<Item, { kind: "divider" }>).tone === "passed"} fallback={<span class="tds-divider-rule" />}>
            <span class="tds-divider-wave" data-end=""><svg viewBox="0 0 600 12" aria-hidden="true"><path d={WAVE} /></svg></span>
          </Show>
        </div>
      </Match>
      <Match when={item().kind === "error" && (item() as Extract<Item, { kind: "error" }>)}>
        {(error) => (
          <div class="tds-alert tds-raise-1" role="status">
            <span class="tds-tint tds-tint-failed size-toast-icon"><Icon name="warning-circle" size="toast" /></span>
            <span class="min-w-0">
              <b class="block text-body">{error().title}</b>
              <span class="text-caption text-muted">{error().detail}</span>
            </span>
            <Show when={error().retry}>
              {(text) => (
                <RetryButton onRetry={() => send(props.sessionId, text())} />
              )}
            </Show>
          </div>
        )}
      </Match>
    </Switch>
  )
  return (
    <>
    <div ref={scroller} class="tds-transcript tds-scroll" data-kept={props.kept ? "" : undefined} inert={props.kept} aria-hidden={props.kept ? "true" : undefined} data-away={away() ? "" : undefined} data-ready={ready() ? "" : undefined} onContextMenu={openLinkMenu} onScroll={onScroll} onWheel={(e) => e.deltaY < 0 && takeOver()} onPointerDown={press} onTouchStart={press}>
      <Skeleton
        fill
        id={`transcript:${props.sessionId}`}
        label="Loading messages"
        loading={props.state?.phase === "loading" && items().length === 0}
        sample={() => <div class="tds-column">{SAMPLE.map((item) => view(() => item))}</div>}
      >
        <div ref={column} class="tds-column">
          <For each={shown()} keyed={(item) => item.key}>
            {(item) => view(item)}
          </For>
        </div>
      </Skeleton>
    </div>
    {/* The edge fades are a painted overlay, not a mask on the scroller: a mask made every scrolled frame repaint and re-layerize the whole chat. */}
    <div class="tds-fade" data-kept={props.kept ? "" : undefined} data-away={away() ? "" : undefined} aria-hidden="true" />
    <button ref={jump} type="button" class="tds-press tds-jump tds-glass tds-raise-glass" data-on={away() ? "" : undefined} data-count={unseen() ? "" : undefined} tabindex={away() ? 0 : -1} aria-hidden={away() ? undefined : "true"} aria-label={unseen() ? `Scroll to end, ${unseen()} new` : "Scroll to end"} onClick={() => toEnd(true)}>
      <MorphIcon name="chevron-down" size="send" weight={tokens.icon["stroke-crisp"]} />
      <span class="tds-jump-count num"><TextMorph value={unseen() ? String(unseen()) : ""} mode="roll" /></span>
    </button>
    <ReplyActions sessionId={props.sessionId} scroller={() => scroller} text={(ref) => refs().get(ref)} />
    <LinkMenu />
    </>
  )
}

/** Retry answers on itself: it rolls to Retrying with a spinner while the send goes out (the card leaves when the run restarts). */
function RetryButton(props: { onRetry: () => Promise<unknown> | unknown }) {
  const [busy, setBusy] = createSignal(false)
  return (
    <button
      type="button"
      class="tds-wbtn tds-alert-retry"
      data-primary=""
      aria-busy={busy() ? "true" : undefined}
      onClick={(event) => {
        if (busy()) return
        setBusy(true)
        ack.yes(event.currentTarget)
        void Promise.resolve(props.onRetry()).catch(() => setBusy(false))
      }}
    >
      <Show when={busy()}>
        <span class="tds-spinner" />
      </Show>
      <TextMorph value={busy() ? "Retrying" : "Retry"} mode="calm" />
    </button>
  )
}
