import { createSignal, For, Show } from "solid-js"
import { Icon } from "@tock/ui/icon"
import { MorphIcon } from "@tock/ui/morph-icon"
import { TextMorph } from "@tock/ui/text-morph"
import { ack } from "@tock/ui/motion"
import { socket } from "../lib/socket"
import { send } from "../state/app"
import { createAck } from "../lib/ack"
import { elapsed } from "../lib/time"
import type { Card } from "./items"
import { VisualBlock } from "./visual-block"

/**
 * Cards a tool leaves in the chat, ported from t3code (ProposedPlanCard) and Synara (AutomationCreatedCard,
 * SubagentRunCard) into Tock's card surface. Every button answers on itself (Keyur: no toast for what you just did).
 */
export function ToolCard(props: { sessionId: string; card: Card }) {
  return (
    <>
      <Show when={props.card.type === "plan" && (props.card as Extract<Card, { type: "plan" }>)}>{(card) => <PlanCard sessionId={props.sessionId} card={card()} />}</Show>
      <Show when={props.card.type === "routine" && (props.card as Extract<Card, { type: "routine" }>)}>{(card) => <RoutineCard card={card()} />}</Show>
      <Show when={props.card.type === "reminder" && (props.card as Extract<Card, { type: "reminder" }>)}>{(card) => <ReminderCard card={card()} />}</Show>
      <Show when={props.card.type === "visual" && (props.card as Extract<Card, { type: "visual" }>)}>
        {(card) => <VisualBlock title={card().title} html={card().html} live={card().live} store={card().store} onSend={(text) => void send(props.sessionId, text)} />}
      </Show>
      <Show when={props.card.type === "subagent" && (props.card as Extract<Card, { type: "subagent" }>)}>{(card) => <SubagentCard card={card()} />}</Show>
    </>
  )
}

const markdownOf = (card: Extract<Card, { type: "plan" }>) => "# " + card.title + "\n\n" + card.steps.map((step, i) => i + 1 + ". " + step).join("\n") + (card.notes ? "\n\n" + card.notes : "") + "\n"

/** t3code's ProposedPlanCard: the plan's steps, with Implement, Copy and Download. Implement says go in your words. */
function PlanCard(props: { sessionId: string; card: Extract<Card, { type: "plan" }> }) {
  const [copied, ackCopy] = createAck()
  const [saved, ackSave] = createAck()
  const [going, setGoing] = createSignal(false)
  return (
    <section class="tds-tcard" data-type="plan" data-react="plan" data-react-label="plan">
      <header class="tds-tcard-head">
        <span class="tds-tcard-glyph"><Icon name="list-checks" size="chip" /></span>
        <b class="tds-tcard-title" dir="auto">{props.card.title}</b>
        <span class="tds-tcard-aside num">
          <TextMorph value={`${props.card.steps.length} steps`} mode="roll" />
        </span>
      </header>
      <ol class="tds-tcard-steps">
        <For each={props.card.steps} keyed={false}>{(step) => <li dir="auto">{step()}</li>}</For>
      </ol>
      <Show when={props.card.notes}>
        <p class="tds-tcard-note" dir="auto">{props.card.notes}</p>
      </Show>
      <div class="tds-tcard-actions">
        <button
          type="button"
          class="tds-tcard-act tds-press"
          data-variant="primary"
          disabled={going()}
          onClick={(event) => {
            ack.yes(event.currentTarget)
            setGoing(true)
            void send(props.sessionId, "Go ahead with the plan.")
          }}
        >
          <MorphIcon name={going() ? "check" : "play"} size="chip" />
          <TextMorph value={going() ? "Going ahead" : "Implement"} mode="calm" />
        </button>
        <button type="button" class="tds-tcard-act tds-press" data-ack={copied()} onClick={(event) => {
          const button = event.currentTarget
          void navigator.clipboard.writeText(markdownOf(props.card)).then(() => ackCopy(button, "yes", "Plan copied"), () => ackCopy(button, "no", "Couldn’t copy"))
        }}>
          <MorphIcon name={copied() === "yes" ? "check" : "copy"} size="chip" />
          <TextMorph value={copied() === "yes" ? "Copied" : "Copy"} mode="calm" />
        </button>
        <button type="button" class="tds-tcard-act tds-press" data-ack={saved()} onClick={(event) => {
          const link = document.createElement("a")
          link.href = URL.createObjectURL(new Blob([markdownOf(props.card)], { type: "text/markdown" }))
          link.download = (props.card.title.replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "plan") + ".md"
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 1000)
          ackSave(event.currentTarget, "yes", "Plan saved to Downloads")
        }}>
          <MorphIcon name={saved() ? "check" : "download-simple"} size="chip" />
          <TextMorph value={saved() ? "Saved" : "Download"} mode="calm" />
        </button>
      </div>
    </section>
  )
}

const every = (schedule: string, type: string) => {
  if (type === "interval") {
    const seconds = Number(schedule)
    if (Number.isFinite(seconds) && seconds > 0) return seconds % 86400 === 0 ? "Every " + (seconds / 86400 === 1 ? "day" : seconds / 86400 + " days") : seconds % 3600 === 0 ? "Every " + (seconds / 3600 === 1 ? "hour" : seconds / 3600 + " hours") : "Every " + Math.round(seconds / 60) + " min"
  }
  if (type === "delayed") return "Once, " + schedule
  return schedule
}

/** Synara's AutomationCreatedCard: the routine toast just made, with Pause and Resume on the card itself. */
function RoutineCard(props: { card: Extract<Card, { type: "routine" }> }) {
  const [on, setOn] = createSignal(props.card.enabled)
  const [busy, setBusy] = createSignal(false)
  const toggle = async (button: HTMLElement) => {
    setBusy(true)
    const next = !on()
    try {
      const r = props.card.routine
      // The upsert frame takes exactly these fields (core/schemas routineUpsertInnerSchema).
      await socket.request("routine.upsert", {
        routine: {
          ...(typeof r.id === "string" ? { id: r.id } : {}),
          name: props.card.name,
          schedule: props.card.schedule,
          scheduleType: props.card.scheduleType || "cron",
          prompt: props.card.prompt,
          checkScript: typeof r.checkScript === "string" ? r.checkScript : null,
          quietIfUnchanged: r.quietIfUnchanged !== false,
          enabled: next,
        },
      })
      setOn(next)
      ack.yes(button)
    } catch {
      ack.no(button)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class="tds-tcard" data-type="routine" data-off={on() ? undefined : ""}>
      <header class="tds-tcard-head">
        <span class="tds-tcard-glyph"><Icon name="calendar-check" size="chip" /></span>
        <b class="tds-tcard-title" dir="auto">{props.card.name}</b>
        <span class="tds-tcard-aside"><TextMorph value={on() ? every(props.card.schedule, props.card.scheduleType) : "Paused"} mode="calm" /></span>
      </header>
      <p class="tds-tcard-note" dir="auto">{props.card.prompt}</p>
      <div class="tds-tcard-actions">
        <button type="button" class="tds-tcard-act tds-press" disabled={busy()} onClick={(event) => void toggle(event.currentTarget)}>
          <MorphIcon name={on() ? "pause" : "play"} size="chip" />
          <TextMorph value={on() ? "Pause" : "Resume"} mode="calm" />
        </button>
      </div>
    </section>
  )
}

const timeOf = (at: number) => {
  const same = new Date(at).toDateString() === new Date().toDateString()
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  return same ? "today at " + time : new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) + " at " + time
}

/** A follow-up toast set for itself, as one quiet line: when it will look again and why. */
function ReminderCard(props: { card: Extract<Card, { type: "reminder" }> }) {
  return (
    <div class="tds-tline" data-type="reminder">
      <Icon name="clock" size="chip" />
      <span>
        Checking back <b>{timeOf(props.card.at)}</b>
        <Show when={props.card.note}>
          <span class="tds-tline-note" dir="auto"> · {props.card.note}</span>
        </Show>
      </span>
    </div>
  )
}

/** Synara's SubagentRunCard: one row a helper's run folds into, live while it works, its answer one press away. */
function SubagentCard(props: { card: Extract<Card, { type: "subagent" }> }) {
  const [open, setOpen] = createSignal(false)
  return (
    <section class="tds-tcard" data-type="subagent" data-status={props.card.status}>
      <button type="button" class="tds-tcard-head tds-tcard-toggle" aria-expanded={open() ? "true" : "false"} disabled={!props.card.result} onClick={() => setOpen((now) => !now)}>
        <span class="tds-tcard-glyph"><Icon name="sparkle" size="chip" /></span>
        <span class="tds-tcard-title" dir="auto">
          <span class="tds-tcard-kind" data-shimmer={props.card.status === "running" ? "" : undefined}>
            <TextMorph value={props.card.status === "running" ? "Helper working" : props.card.status === "failed" ? "Helper failed" : props.card.status === "cancelled" ? "Helper stopped" : "Helper finished"} mode="calm" />
          </span>
          {props.card.task}
        </span>
        <Show when={props.card.startedAt}>
          {(start) => <span class="tds-tcard-aside num">{elapsed((props.card.endedAt ?? Date.now()) - start())}</span>}
        </Show>
        <Show when={props.card.result}>
          <Icon name={open() ? "caret-up" : "caret-down"} size="chip" />
        </Show>
      </button>
      <Show when={open() && props.card.result}>
        <div class="tds-tcard-out tds-scroll" data-edge-fade="y" dir="auto">{props.card.result}</div>
      </Show>
    </section>
  )
}
