import { createMemo, createSignal, For, Show, untrack } from "solid-js"
import { MentionChip } from "./mention"
import { TextMorph } from "~/lib/motion"
import { StepIO, StepRow, ThoughtText, WorkLog, type StepStatus, type WorkState } from "~/components/chat/work-log"
import { ASK_TOOLS, type Item, type Step } from "./items"
import { presentStep, stepLabel, summarize, type StepLabel } from "./steps"
import { fileKind } from "./file-kind"
import { elapsed } from "../lib/time"
import { now } from "../lib/clock"

export { Typing } from "~/components/chat/work-log"
export type Work = Extract<Item, { kind: "work" }>
type Tool = Extract<Step, { kind: "tool" }>

const FILE = /^[\w.@/-]+\.[a-z0-9]{1,8}$/i
const pad = (n: number) => String(n).padStart(2, "0")
/** The exact wall-clock time a step started, the only thing its hover tip says. */
const clock = (at: number | null) => {
  if (at === null) return undefined
  const d = new Date(at)
  return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds())
}
const spent = (ms: number | undefined) => (ms === undefined ? "" : ms < 100 ? "0.1s" : ms < 10_000 ? Math.round(ms / 100) / 10 + "s" : elapsed(ms))
const msOf = (step: Step) => (step.startedAt !== null && step.endedAt !== null ? step.endedAt - step.startedAt : undefined)
const asking = (step: Step | undefined) => step?.kind === "tool" && ASK_TOOLS.has(step.call.name) && !step.result && step.status !== "cancelled"
const statusOf = (step: Step): StepStatus => (asking(step) ? "needs" : step.kind === "thinking" ? (step.active ? "running" : "done") : step.status)
const labelOf = (step: Step): StepLabel => (step.kind === "thinking" ? { kind: "think", verb: "Thought", live: "Thinking", failed: "Thought", stopped: "Stopped thinking" } : stepLabel(step.call))
const resultText = (step: Tool) => (step.result?.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n").trim()
/** What a call was given, as a person reads it: the command or code itself, else one "key: value" line per argument. */
const inputOf = (step: Tool) => {
  const args = step.call.arguments
  const source = args.code ?? args.command
  if (typeof source === "string") return { text: source.trim(), command: true }
  const lines = Object.entries(args).map(([key, value]) => key + ": " + (typeof value === "string" ? value : JSON.stringify(value)))
  return lines.length ? { text: lines.join("\n"), command: false } : undefined
}
/** What a command step ran, for telling a repeat apart from a different command. */
const commandOf = (step: Step) => (step.kind === "tool" ? String(step.call.arguments.command ?? step.call.arguments.code ?? step.call.name) : "")
const needs = (work: Work) => asking(work.steps.at(-1))
const failed = (work: Work) => !work.active && work.steps.length > 0 && statusOf(work.steps.at(-1)!) === "failed"
const took = (work: Work, at: number) => elapsed((work.active ? at : (work.endedAt ?? at)) - (work.startedAt ?? at))

/** A step's sentence: what it is doing while it runs, what it did once done, its file as a chip. */
function Sentence(props: { label: StepLabel; live: boolean }) {
  return (
    <>
      <TextMorph value={props.live ? props.label.live : props.label.verb} mode="morph" />
      <Show when={!props.live && props.label.object}>
        {(object) => (
          <Show when={FILE.test(object())} fallback={<span class="text-muted-foreground-2"> {object()}</span>}>
            {" "}
            <MentionChip view={{ look: "file", kind: "file", value: object(), label: object(), lead: { type: "icon", icon: fileKind(object()).icon } }} card={false} title={object()} />
          </Show>
        )}
      </Show>
    </>
  )
}

function Step(props: { step: Step; live: boolean; nested?: boolean }) {
  const status = () => statusOf(props.step)
  const running = () => props.live && status() === "running"
  const presented = createMemo(() => (props.step.kind === "tool" ? presentStep(props.step.call, props.step.result, status() === "needs" ? "running" : status()) : undefined))
  const label = createMemo((): StepLabel => {
    const base = labelOf(props.step)
    const shown = presented()
    if (shown && (status() === "failed" || status() === "cancelled")) return { ...base, verb: shown.sentence, object: undefined }
    if (props.step.kind !== "thinking") return base
    const time = spent(msOf(props.step))
    return { ...base, verb: time ? "Thought for " + time : "Thought" }
  })
  const time = () => (props.step.kind === "tool" && status() !== "running" ? spent(msOf(props.step)) : "")
  const detail = () => {
    const step = props.step
    if (step.kind === "thinking") {
      const text = step.text.trim()
      return text ? <ThoughtText paragraphs={text.split(/\n{2,}/)} /> : undefined
    }
    const output = step.status === "running" ? (step.output ?? "").trim() : resultText(step)
    const input = inputOf(step)
    if (!input && !output) return undefined
    const bad = step.status === "failed"
    return (
      <StepIO input={input} output={output || undefined} bad={bad} foot={<><span>{status() === "running" ? "running" : bad ? "failed" : status() === "cancelled" ? "stopped" : "done"}</span><span>{time()}</span></>} />
    )
  }
  return (
    <StepRow
      status={status()}
      nested={props.nested}
      title={clock(props.step.startedAt)}
      sentence={<Sentence label={label()} live={running()} />}
      time={time() ? <TextMorph value={time()} mode="calm" /> : undefined}
      detail={detail()}
    />
  )
}

/** Consecutive same-kind calls fold into one sentence ("Read 3 files"); the same command again counts up (×3). */
function Group(props: { steps: readonly Step[]; live: boolean }) {
  const label = createMemo(() => {
    const first = props.steps[0]
    if (first && labelOf(first).kind === "run" && props.steps.every((step) => commandOf(step) === commandOf(first))) {
      const base = labelOf(first)
      return base.verb + (base.object ? " " + base.object : "") + " ×" + props.steps.length
    }
    return summarize(props.steps.flatMap((step) => (step.kind === "tool" ? [step.call] : [])))
  })
  const running = () => props.live && props.steps.some((step) => statusOf(step) === "running")
  const live = () => {
    const step = props.steps.findLast((s) => statusOf(s) === "running")
    return step ? labelOf(step).live : label()
  }
  const status = (): StepStatus => (running() ? "running" : props.steps.some((step) => statusOf(step) === "failed") ? "failed" : "done")
  const time = () => {
    const first = props.steps[0]?.startedAt ?? null
    const last = props.steps.at(-1)?.endedAt ?? null
    return running() || first === null || last === null ? "" : spent(last - first)
  }
  return (
    <StepRow
      status={status()}
      title={clock(props.steps[0]?.startedAt ?? null)}
      sentence={<TextMorph value={running() ? live() : label()} mode="morph" />}
      time={time() ? <TextMorph value={time()} mode="calm" /> : undefined}
      detail={
        <For each={props.steps} keyed={(step) => step.key}>
          {(step) => <Step step={step()} nested live={props.live && step().key === props.steps.at(-1)?.key} />}
        </For>
      }
    />
  )
}

type Row = { readonly kind: "step" | "group"; readonly key: string }

/**
 * The work log under a turn (CDS: the centred "Worked for" line opens the turn's steps in place). Rows key on the step's
 * stable id, so streaming only appends; a run of reads joining the read before it turns that row into "Read 2 files" in
 * place instead of replacing it.
 */
export function Trail(props: { work: Work; sessionId: string }) {
  const [open, setOpen] = createSignal(false)
  const state = (): WorkState => (needs(props.work) ? "needs" : props.work.active ? "live" : failed(props.work) ? "failed" : "done")
  const rows = new Map<string, Row>()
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
        groups.set(run[0]!.key, run)
        order.push(row("group", run[0]!.key))
      } else for (const step of run) order.push(row("step", step.key))
      run = []
    }
    const joins = (a: Step, b: Step) => labelOf(a).kind === labelOf(b).kind && (labelOf(b).kind !== "run" || commandOf(a) === commandOf(b))
    for (const step of props.work.steps) {
      const kind = step.kind === "tool" && !asking(step) ? labelOf(step).kind : undefined
      const head = run[0]
      if (kind && (!head || joins(head, step))) {
        run.push(step)
        continue
      }
      flush()
      if (kind) run.push(step)
      else order.push(row("step", step.key))
    }
    flush()
    return { groups, order }
  })
  const byKey = createMemo(() => new Map(props.work.steps.map((step) => [step.key, step])))
  const last = () => props.work.steps.at(-1)?.key
  const summary = () =>
    needs(props.work) ? (
      "Needs you"
    ) : (
      <>
        <TextMorph value={props.work.active ? "Working for" : state() === "failed" ? "Failed after" : "Worked for"} mode="morph" /> <TextMorph value={took(props.work, props.work.active ? now() : Date.now())} mode="swap" />
      </>
    )
  return (
    <div class="tds-trail flex min-w-0 flex-col" data-state={state()}>
      <WorkLog state={state()} open={open()} onOpenChange={setOpen} summary={summary()}>
        <For each={grouped().order} keyed={(item) => item.key}>
          {(item) => (
            <Show when={item().kind === "group" ? grouped().groups.get(item().key) : undefined} fallback={<Show when={byKey().get(untrack(item).key)}>{(step) => <Step step={step()} live={props.work.active && step().key === last()} />}</Show>}>
              {(members) => <Group steps={members()} live={props.work.active} />}
            </Show>
          )}
        </For>
      </WorkLog>
    </div>
  )
}
