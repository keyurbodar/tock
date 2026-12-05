/**
 * Port of coworkers' DraftCard (coworkers:src/components/draft-card.tsx @05d315f)
 * styled with Tock's semantic tokens (surface step, zero borders, @ui-sdk/solid inputs).
 */
import { createSignal, Show, untrack } from "solid-js"
import { Button } from "~/components/ui/button"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Input, Textarea } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"

export function DraftCard(props: {
  to?: string
  subject?: string
  body: string
  channel?: string
  onSend?: (instruction: string) => void
}) {
  const [to, setTo] = createSignal(untrack(() => props.to ?? ""))
  const [subject, setSubject] = createSignal(untrack(() => props.subject ?? ""))
  const [body, setBody] = createSignal(untrack(() => props.body))
  const [copied, setCopied] = createSignal(false)
  const [sent, setSent] = createSignal(false)

  const copy = () => {
    const text = [to() ? `To: ${to()}` : "", subject() ? `Subject: ${subject()}` : "", body()].filter(Boolean).join("\n\n")
    void writeTextToClipboard(text, {
      target: "draft",
      unavailable: "Clipboard is unavailable.",
      failure: "Couldn't copy draft.",
    }).then(() => setCopied(true), () => undefined)
  }

  const sendDraft = () => {
    if (!props.onSend || sent()) return
    setSent(true)
    const parts = [
      "Send this draft as edited:",
      to() ? `To: ${to()}` : "",
      subject() ? `Subject: ${subject()}` : "",
      body(),
    ].filter(Boolean)
    props.onSend(parts.join("\n"))
  }

  return (
    <section class="flex w-full max-w-190 min-w-0 flex-col gap-2.5 rounded-12 bg-surface-raised p-4 shadow-low">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <Icon name="envelope-simple" class="size-4 shrink-0 text-fg-muted" />
          <span class="truncate text-sm font-medium text-fg-strong">{props.channel || "Draft"}</span>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <Button size="xs" variant="ghost" onClick={copy}>
            <Icon name={copied() ? "check" : "copy"} class="size-3.5" />
            <span>{copied() ? "Copied" : "Copy"}</span>
          </Button>
          <Show when={props.onSend}>
            <Button size="xs" variant="default" disabled={sent()} onClick={sendDraft}>
              {sent() ? "Sent" : "Send"}
            </Button>
          </Show>
        </div>
      </div>

      <div class="flex flex-col gap-2 rounded-8 bg-surface-sunken p-3">
        <Show when={props.to !== undefined}>
          <label class="flex flex-col gap-1">
            <span class="text-xs font-medium text-fg-muted">To</span>
            <Input value={to()} disabled={sent()} onInput={(e) => setTo(e.currentTarget.value)} />
          </label>
        </Show>
        <Show when={props.subject !== undefined}>
          <label class="flex flex-col gap-1">
            <span class="text-xs font-medium text-fg-muted">Subject</span>
            <Input value={subject()} disabled={sent()} onInput={(e) => setSubject(e.currentTarget.value)} />
          </label>
        </Show>
        <label class="flex flex-col gap-1">
          <span class="text-xs font-medium text-fg-muted">Message</span>
          <Textarea rows={4} value={body()} disabled={sent()} onInput={(e) => setBody(e.currentTarget.value)} />
        </label>
      </div>
    </section>
  )
}
