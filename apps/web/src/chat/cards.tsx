import { createSignal, For, Show } from "solid-js"
import { Icon } from "@tock/ui/icon"
import { MorphIcon } from "@tock/ui/morph-icon"
import { TextMorph } from "@tock/motion"
import { ack } from "@tock/motion"
import { send } from "../state/app"
import { createAck } from "../lib/ack"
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
      <Show when={props.card.type === "visual" && (props.card as Extract<Card, { type: "visual" }>)}>
        {(card) => <VisualBlock title={card().title} html={card().html} live={card().live} store={card().store} onSend={(text) => void send(props.sessionId, text)} />}
      </Show>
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

