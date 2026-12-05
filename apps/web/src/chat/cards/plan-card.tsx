/**
 * Port of t3code's ProposedPlanCard (apps/web/src/components/chat/ProposedPlanCard.tsx @66526def)
 * styled with Tock's semantic tokens (surface step, zero borders, instant interactions).
 */
import { createMemo, createSignal, Show } from "solid-js"
import { ChatMarkdown } from "~/components/ChatMarkdown"
import { Button } from "~/components/ui/button"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"

export function ProposedPlanCard(props: {
  title: string
  markdown: string
  onImplement?: () => void
}) {
  const [expanded, setExpanded] = createSignal(false)
  const [copied, setCopied] = createSignal(false)

  const lines = createMemo(() => props.markdown.split("\n"))
  const truncated = createMemo(() => lines().length > 14)
  const displayed = createMemo(() =>
    expanded() || !truncated() ? props.markdown : lines().slice(0, 14).join("\n") + "\n…",
  )

  const copy = () => {
    void writeTextToClipboard(props.markdown, {
      target: "plan",
      unavailable: "Clipboard is unavailable.",
      failure: "Couldn't copy plan.",
    }).then(() => setCopied(true), () => undefined)
  }

  return (
    <section class="flex w-full max-w-190 min-w-0 flex-col gap-3 rounded-12 bg-surface-raised p-4 shadow-low">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <span class="rounded-6 bg-accent-tint px-1.5 py-0.5 text-xs font-medium text-accent">Plan</span>
          <h3 class="truncate text-sm font-medium text-fg-strong">{props.title || "Proposed plan"}</h3>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <Button size="xs" variant="ghost" onClick={copy}>
            <Icon name={copied() ? "check" : "copy"} class="size-3.5" />
            <span>{copied() ? "Copied" : "Copy"}</span>
          </Button>
          <Show when={props.onImplement}>
            {(run) => (
              <Button size="xs" variant="default" onClick={() => run()()}>
                Implement
              </Button>
            )}
          </Show>
        </div>
      </div>

      <div class="text-sm text-fg">
        <ChatMarkdown text={displayed()} isStreaming={false} />
      </div>

      <Show when={truncated()}>
        <div class="flex justify-start">
          <Button size="xs" variant="ghost" onClick={() => setExpanded((v) => !v)}>
            {expanded() ? "Show less" : "Show full plan"}
          </Button>
        </div>
      </Show>
    </section>
  )
}
