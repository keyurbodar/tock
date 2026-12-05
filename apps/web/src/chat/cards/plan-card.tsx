/**
 * Port of t3code's ProposedPlanCard (apps/web/src/components/chat/ProposedPlanCard.tsx @66526def)
 * styled with Tock's semantic tokens (surface step, zero borders, instant interactions).
 */
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { ChatMarkdown } from "~/components/ChatMarkdown"
import { Button } from "~/components/ui/button"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { behavior } from "~/lib/behavior"
import { cn } from "~/lib/utils"

function stripLeadingHeading(markdown: string): string {
  return markdown.replace(/^\s*#\s+[^\n]+\n+/, "")
}

/** Fence-safe preview slice: never cuts a fenced code block in half. */
function collapsedPlanPreview(markdown: string, maxLines = 14): string {
  const lines = markdown.split("\n")
  if (lines.length <= maxLines) return markdown
  const slice = lines.slice(0, maxLines)
  let inFence = false
  let fence = "```"
  for (const line of slice) {
    const match = /^\s*(`{3,}|~{3,})/.exec(line)
    if (match) {
      if (!inFence) {
        inFence = true
        fence = match[1]!
      } else if (match[1]![0] === fence[0] && match[1]!.length >= fence.length) {
        inFence = false
      }
    }
  }
  return inFence ? `${slice.join("\n")}\n${fence}` : slice.join("\n")
}

export function ProposedPlanCard(props: {
  title: string
  markdown: string
  onImplement?: () => void
}) {
  const [expanded, setExpanded] = createSignal(false)
  const [copied, setCopied] = createSignal(false)
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(copyTimer))

  const body = createMemo(() => stripLeadingHeading(props.markdown))
  const canCollapse = createMemo(() => body().length > 900 || body().split("\n").length > 16)
  const isCollapsed = () => canCollapse() && !expanded()
  const displayed = createMemo(() => (isCollapsed() ? collapsedPlanPreview(body()) : body()))

  const copy = () => {
    void writeTextToClipboard(props.markdown, {
      target: "plan",
      unavailable: "Clipboard is unavailable.",
      failure: "Couldn't copy plan.",
    }).then(() => {
      setCopied(true)
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => setCopied(false), behavior.ackMs)
    }, () => undefined)
  }

  return (
    <section class="flex w-full max-w-190 min-w-0 flex-col gap-3 overflow-x-clip rounded-12 bg-surface-raised p-4 shadow-low">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <span class="rounded-6 bg-accent-tint px-1.5 py-0.5 text-xs font-medium text-accent-ink">Plan</span>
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

      <div class={cn("relative text-sm text-fg", isCollapsed() && "max-h-104 overflow-hidden")}>
        <ChatMarkdown text={displayed()} isStreaming={false} />
        <Show when={isCollapsed()}>
          <div class="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-[linear-gradient(to_top,var(--color-surface-raised),transparent)]" />
        </Show>
      </div>

      <Show when={canCollapse()}>
        <div class="flex justify-center">
          <Button size="xs" variant="secondary" data-scroll-anchor-ignore="" onClick={() => setExpanded((v) => !v)}>
            {expanded() ? "Collapse plan" : "Expand plan"}
          </Button>
        </div>
      </Show>
    </section>
  )
}
