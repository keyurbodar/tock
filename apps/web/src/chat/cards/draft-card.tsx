/**
 * 1:1 Solid port of coworkers' DraftCard (coworkers:src/components/draft-card.tsx @05d315f)
 * styled with Tock's semantic tokens (surface step, zero borders, @ui-sdk/solid bare inputs).
 */
import { createSignal, onCleanup, Show, untrack } from "solid-js"
import { Button } from "~/components/ui/button"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Input, Textarea } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { behavior } from "~/lib/behavior"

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
  const [status, setStatus] = createSignal<"idle" | "sent" | "discarded">("idle")
  const disabled = () => status() !== "idle"
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(copyTimer))

  const copy = () => {
    const text = [to() ? `To: ${to()}` : "", subject() ? `Subject: ${subject()}` : "", body()].filter(Boolean).join("\n\n")
    void writeTextToClipboard(text, {
      target: "draft",
      unavailable: "Clipboard is unavailable.",
      failure: "Couldn't copy draft.",
    }).then(() => {
      setCopied(true)
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => setCopied(false), behavior.ackMs)
    }, () => undefined)
  }

  const sendDraft = () => {
    if (!props.onSend || disabled()) return
    setStatus("sent")
    const parts = [
      "Send this draft as edited:",
      to() ? `To: ${to()}` : "",
      subject() ? `Subject: ${subject()}` : "",
      body(),
    ].filter(Boolean)
    props.onSend(parts.join("\n"))
  }

  const discardDraft = () => {
    if (disabled()) return
    setStatus("discarded")
  }

  return (
    <section class="w-full max-w-190 min-w-0 rounded-xl bg-fill-card p-2.5">
      <div class="flex flex-col overflow-hidden rounded-lg bg-surface-panel shadow-sm">
        <p class="flex items-center gap-1.5 px-4 py-2.5 text-caption font-medium text-secondary">
          <Icon name="envelope-simple" class="size-3.5 shrink-0" />
          <span>{props.channel || "Draft"}</span>
        </p>

        <Show when={props.subject !== undefined}>
          <div class="bg-neutral px-4 py-2">
            <Input
              bare
              aria-label="Subject"
              value={subject()}
              disabled={disabled()}
              placeholder="Subject"
              onInput={(e) => setSubject(e.currentTarget.value)}
              class="py-0.5 font-semibold text-primary"
            />
          </div>
        </Show>

        <Show when={props.to !== undefined}>
          <label class="flex items-baseline gap-3 px-4 py-2">
            <span class="w-6 shrink-0 text-caption text-secondary">To</span>
            <Input
              bare
              value={to()}
              disabled={disabled()}
              placeholder="name@example.com"
              onInput={(e) => setTo(e.currentTarget.value)}
              class="min-w-0 flex-1 py-0.5 text-primary"
            />
          </label>
        </Show>

        <div class="bg-neutral px-4 py-3">
          <Textarea
            bare
            aria-label="Message"
            rows={4}
            value={body()}
            disabled={disabled()}
            onInput={(e) => setBody(e.currentTarget.value)}
            class="max-h-80 min-h-24 text-primary"
          />
        </div>
      </div>

      <div class="flex items-center gap-2 pt-2.5 pb-0.5">
        <Button size="xs" variant="ghost" onClick={copy}>
          <Icon name={copied() ? "check" : "copy"} class="size-3.5" />
          <span>{copied() ? "Copied" : "Copy"}</span>
        </Button>
        <span class="flex-1" />
        <Show
          when={status() === "idle"}
          fallback={
            <span class="px-2 text-caption text-secondary">
              {status() === "sent" ? "Sent" : "Discarded"}
            </span>
          }
        >
          <Button size="sm" variant="ghost" class="rounded-full" onClick={discardDraft}>
            Discard
          </Button>
          <Show when={props.onSend}>
            <Button size="sm" variant="default" class="rounded-full" onClick={sendDraft}>
              Send
            </Button>
          </Show>
        </Show>
      </div>
    </section>
  )
}
