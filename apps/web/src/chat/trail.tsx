import { createEffect, createMemo, createSignal, For, Match, onCleanup, onSettled, Show, Switch, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Icon } from "@tock/ui/icon"
import { Orb } from "@tock/ui/orb"
import { TextMorph } from "@tock/ui/text-morph"
import { animate, fit, prefersReducedMotion, type Fit } from "@tock/ui/motion"
import { Portal } from "@solidjs/web"
import { tokens } from "@tock/tokens"
import { ASK_TOOLS, type Item, type Step } from "./items"
import { presentStep, stepLabel, summarize, type StepLabel } from "./steps"
import { createReveal } from "./stream"
import { fileKind } from "./file-kind"
import { MentionChip } from "./mention"
import { elapsed } from "../lib/time"
import { now } from "../lib/clock"

export type Work = Extract<Item, { kind: "work" }>
type Tool = Extract<Step, { kind: "tool" }>
type Status = "running" | "done" | "failed" | "cancelled" | "needs"

const FILE = /^[\w.@/-]+\.[a-z0-9]{1,8}$/i
const pad = (n: number) => String(n).padStart(2, "0")
/** The exact wall-clock time a step started, the only thing its hover tip says. */
const clock = (at: number | null) => {
  if (at === null) return undefined
  const d = new Date(at)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
const spent = (ms: number | undefined) => (ms === undefined ? "" : ms < 100 ? "0.1s" : ms < 10_000 ? `${Math.round(ms / 100) / 10}s` : elapsed(ms))
const msOf = (step: Step) => (step.startedAt !== null && step.endedAt !== null ? step.endedAt - step.startedAt : undefined)
const asking = (step: Step | undefined) => step?.kind === "tool" && ASK_TOOLS.has(step.call.name) && !step.result && step.status !== "cancelled"
const statusOf = (step: Step): Status => (asking(step) ? "needs" : step.kind === "thinking" ? (step.active ? "running" : "done") : step.status)
const labelOf = (step: Step): StepLabel => (step.kind === "thinking" ? { kind: "think", verb: "Thought", live: "Thinking", failed: "Thought", stopped: "Stopped thinking" } : stepLabel(step.call))
const resultText = (step: Tool) => (step.result?.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n").trim()
const inputOf = (step: Tool) => {
  const args = step.call.arguments
  const source = args.code ?? args.command
  if (typeof source === "string") return { text: source.trim(), command: true }
  return Object.keys(args).length ? { text: JSON.stringify(args, null, 2), command: false } : undefined
}
/** What a command step ran, for telling a repeat apart from a different command. */
const commandOf = (step: Step) => (step.kind === "tool" ? String(step.call.arguments.command ?? step.call.arguments.code ?? step.call.name) : "")
const needs = (work: Work) => asking(work.steps.at(-1))
const failed = (work: Work) => !work.active && work.steps.length > 0 && statusOf(work.steps.at(-1)!) === "failed"
const took = (work: Work, at: number) => elapsed((work.active ? at : (work.endedAt ?? at)) - (work.startedAt ?? at))

export function Typing() {
  return (
    <div class="tds-typing" role="status" aria-label="toast is typing">
      <i />
      <i />
      <i />
    </div>
  )
}

/** One label that morphs (torph) from what the step is doing ("Searching memory for rain") to what it did ("Searched memory for"), its object following once it is done. */
function Label(props: { label: StepLabel; live?: boolean }) {
  return (
    <>
      <span class="tds-step-verb"><TextMorph value={props.live ? props.label.live : props.label.verb} mode="morph" /></span>
      <Show when={!props.live && props.label.object}>
        {(object) => (
          <Show when={FILE.test(object())} fallback={<span class="tds-step-object"> {object()}</span>}>
            {" "}
            <MentionChip view={{ look: "file", kind: "file", value: object(), label: object(), lead: { type: "icon", icon: fileKind(object()).icon } }} card={false} class="tds-ws-file" title={object()} />
          </Show>
        )}
      </Show>
    </>
  )
}

/** The trailing status mark: CDS only marks what needs a look (failed, waiting on you); running reads from the shimmer. */
function Mark(props: { status: Status }) {
  return (
    <Switch>
      <Match when={props.status === "failed"}>
        <Orb status="failed" />
      </Match>
      <Match when={props.status === "needs"}>
        <Orb status="needs" />
      </Match>
      <Match when={props.status === "cancelled"}>
        <span class="tds-ws-note">stopped</span>
      </Match>
    </Switch>
  )
}

/** A CDS step row: the sentence, its time, a mark when it needs a look, and a caret when there is more. Opens in place, in the same frame. */
function StepRow(props: { step: Step; live: boolean; sessionId: string; nested?: boolean }) {
  const [open, setOpen] = createSignal(false)
  const status = () => statusOf(props.step)
  const thinkingLive = () => props.step.kind === "thinking" && props.live && status() === "running"
  const shown = () => open()

  const running = () => props.live && status() === "running"
  /** The step's sentence and detail from its own call and result (presentStep in @tock/protocol, t3code's approach). */
  const presented = createMemo(() => (props.step.kind === "tool" ? presentStep(props.step.call, props.step.result, status()) : undefined))
  const label = createMemo((): StepLabel => {
    const base = labelOf(props.step)
    const shown = presented()
    if (shown && (status() === "failed" || status() === "cancelled")) return { ...base, verb: shown.sentence, object: undefined }
    if (props.step.kind !== "thinking") return base
    const time = spent(msOf(props.step))
    return { ...base, verb: time ? `Thought for ${time}` : "Thought" }
  })
  const time = () => (props.step.kind === "tool" && status() !== "running" ? spent(msOf(props.step)) : "")
  const body = createMemo(() => {
    const step = props.step
    if (step.kind === "thinking") return step.text.trim() ? ({ kind: "think", text: step.text.trim() } as const) : undefined
    const output = step.status === "running" ? (step.output ?? "").trim() : resultText(step)
    const input = inputOf(step)
    return input || output ? ({ kind: "io", input, output, bad: step.status === "failed" } as const) : undefined
  })
  const thought = () => {
    const shown = body()
    return shown?.kind === "think" ? shown.text : undefined
  }
  const io = () => {
    const shown = body()
    return shown?.kind === "io" ? shown : undefined
  }
  return (
    <div class="tds-ws" data-key={props.step.key} data-kind={props.step.kind} data-status={status()} data-ms={msOf(props.step)} data-nested={props.nested ? "" : undefined} data-open={open() ? "" : undefined}>
      <button
        type="button"
        class="tds-ws-line"
        data-time={clock(props.step.startedAt)}
        aria-disabled={body() ? undefined : "true"}
        aria-expanded={body() ? (open() ? "true" : "false") : undefined}
        onClick={(e) => {
          if (!body()) return
          const line = e.currentTarget
          line.dispatchEvent(new Event("tds-instant", { bubbles: true }))
          setOpen((on) => !on)
          // An opened row is pulled into view inside the pane (Keyur's board): only as far as it takes to show all of it.
          if (untrack(open)) requestAnimationFrame(() => line.closest(".tds-ws")?.scrollIntoView({ block: "nearest" }))
        }}
      >
        <span class="tds-ws-label" data-shimmer={running() ? "" : undefined}>
          <Label label={label()} live={running()} />
        </span>
        <Show when={presented()?.detail}>{(detail) => <span class="tds-ws-detail"><TextMorph value={detail()} mode="calm" /></span>}</Show>
        <Show when={time()}>{(text) => <span class="tds-ws-dur num"><TextMorph value={text()} mode="calm" /></span>}</Show>
        <Mark status={status()} />
        <Show when={body()}>
          <span class="tds-ws-caret">
            <Icon name="caret-down" size="chip" />
          </span>
        </Show>
      </button>
      {/* One stream per thought: the live window while it is closed, the full thought (following its newest line) once
          you open it. Both at once was the doubled reasoning, the old text frozen under the new. */}
      <Show when={thinkingLive() && !open() && props.step.kind === "thinking" ? props.step : undefined}>
        {(step) => <ThoughtLive text={step().text} live={thinkingLive()} />}
      </Show>
      <Show when={shown() && body()}>
        <Switch>
          <Match when={thought()}>
            <Thought text={thought()!} live={thinkingLive()} />
          </Match>
          <Match when={io()}>
            <div class="tds-ws-card">
              <Show when={io()?.input}>
                <pre class="tds-ws-pre" data-edge-fade="y" data-command={io()?.input?.command ? "" : undefined}>
                  {io()?.input?.text}
                </pre>
              </Show>
              <Show when={io()?.output}>
                <pre class="tds-ws-pre tds-ws-out" data-edge-fade="y" data-bad={io()?.bad ? "" : undefined}>
                  {io()?.output}
                </pre>
              </Show>
              <div class="tds-ws-foot">
                <span class="tds-ws-state" data-running={status() === "running" ? "" : undefined} data-bad={io()?.bad ? "" : undefined}>{status() === "running" ? "running" : io()?.bad ? "failed" : status() === "cancelled" ? "stopped" : "done"}</span>
                <span class="num">{time()}</span>
              </div>
            </div>
          </Match>
        </Switch>
      </Show>
    </div>
  )
}

/** Consecutive tool calls fold into one sentence ("Read AGENTS.md, wrote notes.md and ran code"); open it to see each call. */
function GroupRow(props: { steps: readonly Step[]; live: boolean; children: JSX.Element }) {
  const [open, setOpen] = createSignal(false)
  const label = createMemo(() => {
    const first = props.steps[0]
    // The same command again counts up instead of adding a row (Keyur's board, "The same command counts up").
    if (first && labelOf(first).kind === "run" && props.steps.every((step) => commandOf(step) === commandOf(first))) {
      const base = labelOf(first)
      return `${base.verb}${base.object ? ` ${base.object}` : ""} ×${props.steps.length}`
    }
    return summarize(props.steps.flatMap((step) => (step.kind === "tool" ? [step.call] : [])))
  })
  const running = () => props.live && props.steps.some((step) => statusOf(step) === "running")
  const live = () => {
    const step = props.steps.findLast((s) => statusOf(s) === "running")
    return step ? labelOf(step).live : label()
  }
  const status = (): Status => (props.steps.some((step) => statusOf(step) === "failed") ? "failed" : "done")
  const time = () => {
    const first = props.steps[0]?.startedAt ?? null
    const last = props.steps.at(-1)?.endedAt ?? null
    return running() || first === null || last === null ? "" : spent(last - first)
  }
  return (
    <div class="tds-ws" data-key={`g:${props.steps[0]?.key}`} data-fold="" data-kind="group" data-status={running() ? "running" : status()} data-open={open() ? "" : undefined}>
      <button type="button" class="tds-ws-line" data-time={clock(props.steps[0]?.startedAt ?? null)} aria-expanded={open() ? "true" : "false"} onClick={(e) => (e.currentTarget.dispatchEvent(new Event("tds-instant", { bubbles: true })), setOpen((on) => !on))}>
        <span class="tds-ws-label" data-shimmer={running() ? "" : undefined}><TextMorph value={running() ? live() : label()} mode="morph" /></span>
        <Show when={time()}>{(text) => <span class="tds-ws-dur num"><TextMorph value={text()} mode="calm" /></span>}</Show>
        <Mark status={running() ? "running" : status()} />
        <span class="tds-ws-caret">
          <Icon name="caret-down" size="chip" />
        </span>
      </button>
      <Show when={open()}>
        <div class="tds-ws-group">{props.children}</div>
      </Show>
    </div>
  )
}

type Row = { readonly kind: "step" | "group"; readonly key: string }

/**
 * The work log, inline under the turn the way CDS draws it: a text-only "Worked for" line and, for a turn you watched
 * run or once you open it, one row per step. Rows key on the step's stable id, so streaming only appends (earlier rows never
 * re-render), and opening anything mounts it in the same frame with no tween.
 */
export function Trail(props: { work: Work; sessionId: string }) {
  const [chosen, setChosen] = createSignal<boolean>()
  /** A trail you watched run stays open when its turn lands (folding it then would pull the reply up under you); history opens folded. */
  const [watched, setWatched] = createSignal(untrack(() => props.work.active))
  createEffect(
    () => props.work.active,
    (active) => void (active && setWatched(true)),
  )
  // Floating (Keyur): the pane opens when you ask for it and floats over the turn instead of pushing the reply down.
  // It also opens by itself when a step needs your answer, so a question is never hidden behind the line.
  const open = () => chosen() ?? false
  void watched
  // The sheet floats over the chat (Keyur's reference): the chat column's width, from under the header to just above the
  // composer, fixed while the chat scrolls under it. Placed from the column's box when it opens and on resize.
  const [frame, setFrame] = createSignal<Frame>({ top: 0, left: 0, max: 0, wide: 0 })
  let host!: HTMLDivElement
  let pane: HTMLDivElement | undefined
  /**
   * Docked on the right of the chat (Keyur): under the header, clear of the composer, its right edge a gutter in from the
   * chat's. It sizes to what it holds: as wide as its longest row (between pane-min and pane-width, never wider than
   * the chat leaves), as tall as its rows up to the room there is, then it scrolls. Docked, it never follows the chat as
   * it scrolls, so nothing lags behind a frame.
   */
  const place = () => {
    const main = (host.closest("[data-pane=thread]") ?? document.body).getBoundingClientRect()
    const gap = tokens.size["pane-gap"]
    const roof = (document.querySelector(".tds-header")?.getBoundingClientRect().bottom ?? main.top) + gap
    const floor = (document.querySelector(".tds-composer-wrap")?.getBoundingClientRect().top ?? innerHeight) - gap
    const inset = tokens.size["pane-inset"]
    // Keyur's reference (screenshot 55): one steady sheet from under the header down to the composer, starting at the
    // chat column's left, as wide as the column allows. It opens at its full size, so it never pops up as a thin strip
    // and then jumps as steps arrive; the steps scroll inside it.
    const line = host.getBoundingClientRect()
    const left = Math.max(main.left + inset, line.left - inset)
    const next = { top: Math.round(roof), left: Math.round(left), max: Math.round(Math.max(tokens.size["pane-row"] * 4 + tokens.size["pane-chrome"], floor - roof)), wide: Math.round(Math.min(tokens.size["pane-width"], main.right - inset - left)) }
    const cur = untrack(frame)
    if (cur.top !== next.top || cur.left !== next.left || cur.max !== next.max || cur.wide !== next.wide) setFrame(next)
  }
  addEventListener("resize", () => untrack(open) && place())
  const outside = (e: PointerEvent) => !host.contains(e.target as Node) && !pane?.contains(e.target as Node) && !(e.target as Element).closest?.(".tds-menu, [role=menu]") && setChosen(false)
  const escape = (e: KeyboardEvent) => e.key === "Escape" && untrack(open) && (e.stopPropagation(), setChosen(false))
  createEffect(open, (on) => {
    if (!on) return
    place()
    document.addEventListener("pointerdown", outside, true)
    document.addEventListener("keydown", escape, true)
    return () => (document.removeEventListener("pointerdown", outside, true), document.removeEventListener("keydown", escape, true))
  })
  const [arrive, setArrive] = createSignal(false)
  const state = () => (needs(props.work) ? "needs" : props.work.active ? "live" : failed(props.work) ? "failed" : "done")
  const headline = () => {
    const step = props.work.steps.at(-1)
    if (step?.kind === "tool" && needs(props.work)) return "Needs you"
    return undefined
  }
  const rows = new Map<string, Row>()
  // A run keeps its first step's key whether it shows one step or a folded group, so a read joining the read before it
  // turns that row into "Read 2 files" in place (Keyur's board, "Reads fold into one line") instead of replacing it.
  const row = (kind: Row["kind"], key: string) => {
    const old = rows.get(key)
    const known = old && old.kind === kind ? old : { kind, key }
    rows.set(key, known)
    return known
  }
  const grouped = createMemo(() => {
    const groups = new Map<string, Step[]>()
    const order: Row[] = []
    let run: Step[] = []
    const flush = () => {
      if (run.length > 1) {
        const key = run[0]!.key
        groups.set(key, run)
        order.push(row("group", key))
      } else for (const step of run) order.push(row("step", step.key))
      run = []
    }
    for (const step of props.work.steps) {
      // Same-kind reads, searches and fetches fold into one counting row; a command only folds with the very same
      // command run again ("Ran pnpm test ×3"), so different commands always stay their own rows.
      const kind = step.kind === "tool" && !asking(step) ? labelOf(step).kind : undefined
      const head = run[0]
      const joins = (a: Step, b: Step) => labelOf(a).kind === labelOf(b).kind && (labelOf(b).kind !== "run" || commandOf(a) === commandOf(b))
      if (kind && (!head || joins(head, step))) {
        run.push(step)
        continue
      }
      if (kind) {
        flush()
        run.push(step)
        continue
      }
      flush()
      order.push(row("step", step.key))
    }
    flush()
    return { groups, order }
  })
  const byKey = createMemo(() => new Map(props.work.steps.map((step) => [step.key, step])))
  const last = () => props.work.steps.at(-1)?.key
  const stepRow = (key: string, nested?: boolean) => (
    <Show when={byKey().get(key)}>{(step) => <StepRow step={step()} nested={nested} sessionId={props.sessionId} live={props.work.active && key === last()} />}</Show>
  )
  return (
    <div ref={host} class="tds-trail" data-state={state()} data-open={open() && props.work.steps.length > 0 ? "" : undefined}>
      <div class="tds-act" data-state={state()}>
        <button
          type="button"
          class="tds-act-button"
          aria-expanded={open() ? "true" : "false"}
          aria-label={open() ? "Hide the work log" : "Show the work log"}
          onClick={() => {
            setArrive(false)
            if (!untrack(open)) place()
            setChosen(!untrack(open))
            requestAnimationFrame(() => setArrive(true))
          }}
        >
          <span class="tds-act-text" data-shimmer={state() === "live" ? "" : undefined}>
            <Show when={headline()} fallback={<>{props.work.active ? "Working for " : state() === "failed" ? "Failed after " : "Worked for "}<TextMorph value={took(props.work, props.work.active ? now() : Date.now())} mode="swap" /></>}>
              {headline()}
            </Show>
          </span>
          <span class="tds-act-caret">
            <Icon name="caret-down" size="chip" />
          </span>
        </button>
      </div>
      <Show when={open() && props.work.steps.length > 0}>
        <Portal>
        <PaneBody
          ref={(el) => (pane = el)}
          from={() => host.querySelector(".tds-act-button")}
          frame={frame()}
          onClose={() => setChosen(false)}
          title={<>{props.work.active ? "Working for " : state() === "failed" ? "Failed after " : "Worked for "}<TextMorph value={took(props.work, props.work.active ? now() : Date.now())} mode="swap" /></>}
          summary={summarize(props.work.steps.flatMap((step) => (step.kind === "tool" ? [step.call] : [])))}
          live={props.work.active}
        >
        <div class="tds-ws-list" ref={() => requestAnimationFrame(() => setArrive(true))} data-arrive={arrive() ? "" : undefined}>
          <For each={grouped().order} keyed={(item) => item.key}>
            {(item) => (
              <div class="tds-wrow">
                <Show when={item().kind === "group" ? grouped().groups.get(item().key) : undefined} fallback={stepRow(item().key)}>
                  {(members) => (
                    <GroupRow steps={members()} live={props.work.active}>
                      <For each={members()} keyed={(step) => step.key}>
                        {(step) => stepRow(untrack(step).key, true)}
                      </For>
                    </GroupRow>
                  )}
                </Show>
              </div>
            )}
          </For>
        </div>
        </PaneBody>
        </Portal>
      </Show>
    </div>
  )
}

type Frame = { top: number; left: number; max: number; wide: number }

/**
 * The floating pane (Option A of Keyur's board), portaled over the chat so nothing in the transcript can paint over it.
 * It opens at a steady floor height and grows with its steps (fit) up to the room under the header, then scrolls inside. The header names the run and gains a hairline once you scroll. While the run is live
 * it stays pinned to the newest step; scroll up and it leaves you there, with a Latest pill to come back.
 */
function PaneBody(props: { children: JSX.Element; frame: Frame; onClose: () => void; title: JSX.Element; summary: string; live: boolean; ref: (el: HTMLDivElement) => void; from: () => Element | null }) {
  let body!: HTMLDivElement
  let list!: HTMLDivElement
  let sized: Fit | undefined
  const [stuck, setStuck] = createSignal(true)
  const [scrolled, setScrolled] = createSignal(false)
  const follow = new ResizeObserver(() => {
    if (untrack(stuck)) body.scrollTop = body.scrollHeight
  })
  onSettled(() => {
    // Kat's sheet: it opens at a steady floor (never a thin strip) and glides taller as steps arrive, up to the room
    // under the header, then scrolls inside.
    sized = fit(body, list, { max: () => props.frame.max - tokens.size["pane-chrome"] })
    follow.observe(list)
  })
  onCleanup(() => (sized?.stop(), follow.disconnect()))
  const release = () => setStuck(false)
  const latest = () => {
    setStuck(true)
    body.scrollTop = body.scrollHeight
  }
  return (
    <>
      <div
        ref={(el) => {
          props.ref(el)
          // It grows out of its "Worked for" line into the dock: a FLIP from the line's box, in the frame it opens.
          requestAnimationFrame(() => {
            const line = props.from()?.getBoundingClientRect()
            if (!line || prefersReducedMotion()) return
            const box = el.getBoundingClientRect()
            const sx = Math.max(line.width / box.width, tokens.motion["pane-from"])
            const sy = Math.max(line.height / box.height, tokens.motion["pane-from"])
            animate(el, [{ transformOrigin: "0 0", transform: "translate(" + (line.left - box.left) + "px, " + (line.top - box.top) + "px) scale(" + sx + ", " + sy + ")", opacity: 0 }, { transformOrigin: "0 0", transform: "none", opacity: 1 }], { duration: tokens.motion.duration["pane-open"], easing: tokens.motion.curve.sheet })
          })
        }}
        class="tds-pane-view"
        data-material="solid"
        role="dialog"
        aria-label="Work log"
        data-scrolled={scrolled() ? "" : undefined}
        style={{ top: props.frame.top + "px", left: props.frame.left + "px", width: props.frame.wide + "px", "max-height": props.frame.max + "px" }}
      >
        <div class="tds-pane-head">
          <span class="tds-pane-title">{props.title}</span>
          <span class="tds-pane-summary">{props.summary}</span>
          <button type="button" class="tds-ib tds-pane-close" aria-label="Close the work log" onClick={() => props.onClose()}>
            <Icon name="x" size="menu" />
          </button>
        </div>
        <div
          ref={body}
          class="tds-pane-body"
          data-edge-fade="y"
          onWheel={(e) => e.deltaY < 0 && release()}
          onTouchStart={release}
          onScroll={() => {
            setScrolled(body.scrollTop > 0)
            setStuck(body.scrollHeight - body.scrollTop - body.clientHeight <= tokens.size["pane-stick"])
          }}
        >
          <div ref={list} class="tds-pane-list">{props.children}</div>
        </div>
        <Show when={props.live && !stuck()}>
          <button type="button" class="tds-pane-latest tds-glass" onClick={latest}>
            Latest
            <Icon name="arrow-down" size="chip" />
          </button>
        </Show>
      </div>
    </>
  )
}

/** A thought's prose: capped while it runs, scrolling itself so its newest line stays in view (a reader who scrolls it up keeps their place). */
function Thought(props: { text: string; live: boolean }) {
  let box!: HTMLDivElement
  let stick = true
  const keep = new MutationObserver(() => props.live && stick && (box.scrollTop = box.scrollHeight))
  onSettled(() => keep.observe(box, { childList: true, subtree: true, characterData: true }))
  onCleanup(() => keep.disconnect())
  return (
    <div
      ref={box}
      class="tds-ws-thought"
      data-edge-fade="y"
      data-live={props.live ? "" : undefined}
      onScroll={() => (stick = box.scrollHeight - box.scrollTop - box.clientHeight <= tokens.size["pane-stick"])}
    >
      <For each={props.text.split(/\n{2,}/)} keyed={false}>
        {(para) => <p>{para()}</p>}
      </For>
    </div>
  )
}

/**
 * Thinking while it runs, streamed exactly like a reply: the same reveal (Synara's pacing) releases word groups that
 * blur in (tds-word), appended once and never rebuilt, in a short window that keeps its newest line in view and fades
 * its top edge. It never grows the pane past its cap; when the thought ends the row reads "Thought for Ns".
 */
function ThoughtLive(props: { text: string; live: boolean }) {
  let box!: HTMLDivElement
  let shown = 0
  const reveal = createReveal(() => props.text, () => props.live)
  const words = createMemo(() => props.text.match(/\S+\s*/g) ?? [])
  let written = ""
  createEffect(
    // Only whole words go out while the thought streams: a word still arriving ("Proto" of "Proto-Sinaitic") would be
    // frozen half-written and glued to the next one.
    () => Math.min(reveal.shown(), props.live && !/\s$/.test(props.text) ? words().length - 1 : words().length),
    (count) => {
      const n = Number.isFinite(count) ? count : words().length
      if (!box) return
      // A thought rewritten under us (not a pure append) starts again instead of splicing old and new text.
      if (!props.text.startsWith(written)) {
        box.textContent = ""
        shown = 0
        written = ""
      }
      if (n <= shown) return
      const span = document.createElement("span")
      span.className = "tds-word"
      span.textContent = words().slice(shown, n).join("")
      box.append(span)
      written += span.textContent
      shown = n
      box.scrollTop = box.scrollHeight
    },
  )
  return <div ref={box} class="tds-ws-stream" data-edge-fade="y" aria-live="off" />
}
