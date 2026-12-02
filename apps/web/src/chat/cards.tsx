import { createSignal, For, Show } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { send } from "../state/app"
import { Button } from "~/components/ui/button"
import { createCopy } from "~/components/ui/copy"
import { ToolCardFrame } from "~/components/chat/code"
import type { Card } from "./items"
import { VisualBlock } from "./visual-block"

/**
 * Cards a tool leaves in the chat: t3code's proposed plan, and visuals. Every button answers on itself.
 */
export function ToolCard(props: { sessionId: string; card: Card }) {
  return (
    <>
      <Show when={props.card.type === "plan" && (props.card as Extract<Card, { type: "plan" }>)}>{(card) => <PlanCard sessionId={props.sessionId} card={card()} />}</Show>
      <Show when={props.card.type === "visual" && (props.card as Extract<Card, { type: "visual" }>)}>
        {(card) => <VisualBlock title={card().title} html={card().html} live={card().live} store={card().store} cacheKey={card().store ?? card().title} onSend={(text) => void send(props.sessionId, text)} />}
      </Show>
    </>
  )
}

const markdownOf = (card: Extract<Card, { type: "plan" }>) => "# " + card.title + "\n\n" + card.steps.map((step, i) => i + 1 + ". " + step).join("\n") + (card.notes ? "\n\n" + card.notes : "") + "\n"

/** t3code's ProposedPlanCard: the plan's steps, with Implement, Copy and Download, each answering on itself. */
function PlanCard(props: { sessionId: string; card: Extract<Card, { type: "plan" }> }) {
  const { copied, copy } = createCopy({ target: { target: "the plan", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the plan." } })
  const [saved, setSaved] = createSignal(false)
  const [going, setGoing] = createSignal(false)
  return (
    <div class="contents" data-react="plan">
      <ToolCardFrame
        icon={<Icon class="size-3" name="list-checks" />}
        title={props.card.title}
        aside={props.card.steps.length + " steps"}
        actions={
          <>
            <Button size="xs" variant="default" disabled={going()} onClick={() => (setGoing(true), void send(props.sessionId, "Go ahead with the plan."))}>
              <Icon class="size-3" name={going() ? "check" : "play"} />
              {going() ? "Going ahead" : "Implement"}
            </Button>
            <Button size="xs" variant="ghost-muted" onClick={() => copy(markdownOf(props.card))}>
              <Icon class="size-3" name={copied() ? "check" : "copy"} />
              {copied() ? "Copied" : "Copy"}
            </Button>
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                const link = document.createElement("a")
                link.href = URL.createObjectURL(new Blob([markdownOf(props.card)], { type: "text/markdown" }))
                link.download = (props.card.title.replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "plan") + ".md"
                link.click()
                setTimeout(() => URL.revokeObjectURL(link.href))
                setSaved(true)
              }}
            >
              <Icon class="size-3" name={saved() ? "check" : "download-simple"} />
              {saved() ? "Saved" : "Download"}
            </Button>
          </>
        }
      >
        <ol class="flex list-decimal flex-col gap-1 pl-5 text-sm text-foreground marker:text-muted-foreground/72">
          <For each={props.card.steps} keyed={false}>{(step) => <li dir="auto">{step()}</li>}</For>
        </ol>
        <Show when={props.card.notes}>
          <p class="text-xs text-muted-foreground" dir="auto">{props.card.notes}</p>
        </Show>
      </ToolCardFrame>
    </div>
  )
}
