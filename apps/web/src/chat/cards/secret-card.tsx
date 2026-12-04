import { createSignal, createUniqueId, Show } from "solid-js"
import type { OrchestrationV2TurnItem } from "@tock/client/contracts/index"
import { Button, IconButton } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { WorkLogRow } from "~/components/chat/timeline-work-log"
import { rpc } from "../../lib/rpc"
import { answerAsk } from "../../state/app"

type SecretRequest = Extract<OrchestrationV2TurnItem, { type: "secret_request" }>

/** t3code's secretRequestDisplay: a settled request reads as one receipt line, "KEY · Saved". */
const receipt = (status: SecretRequest["secretStatus"]) => (status === "saved" ? "Saved" : status === "declined" ? "Declined" : "Not answered")

/**
 * t3code's SecretRequestCard (apps/web/src/components/chat/SecretRequestCard.tsx @66526de), on Tock's vault: a masked
 * field with a reveal toggle that keeps the caret, the value cleared before the answer leaves so a password manager never
 * offers to save a login, Enter submits, and Decline. Settled, it is one work-log line.
 */
export function SecretRequestCard(props: { sessionId: string; item: SecretRequest }) {
  return (
    <Show when={props.item.secretStatus === "pending"} fallback={<SecretReceipt item={props.item} />}>
      <PendingSecretForm sessionId={props.sessionId} item={props.item} />
    </Show>
  )
}

function SecretReceipt(props: { item: SecretRequest }) {
  return (
    <WorkLogRow
      itemType={props.item.type}
      icon={<Icon name={props.item.secretStatus === "saved" ? "check" : "minus"} class="size-3.5 text-labelMuted" />}
      label={
        <span class="truncate text-small text-labelMuted">
          {props.item.label} · {receipt(props.item.secretStatus)}
        </span>
      }
    />
  )
}

function PendingSecretForm(props: { sessionId: string; item: SecretRequest }) {
  const inputId = createUniqueId()
  const errorId = createUniqueId()
  const privacyId = createUniqueId()
  const [value, setValue] = createSignal("")
  const [revealed, setRevealed] = createSignal(false)
  const [submitting, setSubmitting] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  let field: HTMLInputElement | undefined
  // Enter and a click can both submit before the first answer lands.
  let inFlight = false
  const origin = () => props.item.url

  const decline = () => {
    if (inFlight) return
    inFlight = true
    setSubmitting(true)
    void answerAsk(props.sessionId, "declined").finally(() => ((inFlight = false), setSubmitting(false)))
  }

  const save = async () => {
    const typed = value()
    if (inFlight || !typed.trim()) return
    inFlight = true
    setSubmitting(true)
    setError(null)
    // A password field that leaves the page with text in it can prompt to save a login, so it empties first.
    setValue("")
    try {
      await rpc.call("vault.set", { name: props.item.placeholder ?? props.item.label, value: typed, description: props.item.reason, scopes: "", origin: origin() ?? "" })
      await answerAsk(props.sessionId, "stored")
    } catch {
      setValue(typed)
      setError("Couldn’t save it. Try again.")
    } finally {
      inFlight = false
      setSubmitting(false)
    }
  }

  const toggleRevealed = () => {
    const start = field?.selectionStart ?? null
    const end = field?.selectionEnd ?? null
    setRevealed((current) => !current)
    // Changing a focused input's type moves the caret to the start unless it is laid out before the selection returns.
    field?.getBoundingClientRect()
    field?.setSelectionRange(start, end)
  }

  return (
    <form
      data-v2-item-type={props.item.type}
      class="flex min-w-0 flex-col gap-3 rounded-12 bg-conversationCardBg p-4"
      autocomplete="off"
      onSubmit={(event) => (event.preventDefault(), void save())}
      // On click, not pointerdown, and never over a text selection, so the reason can still be copied.
      onClick={(event) => {
        if (!(event.target instanceof Element) || event.target.closest("input, button, a")) return
        if (window.getSelection()?.isCollapsed === false) return
        field?.focus()
      }}
    >
      <div class="flex min-w-0 flex-col gap-1">
        <label for={inputId} class="text-small font-medium text-labelBase">
          {props.item.label}
        </label>
        <Show when={props.item.reason.trim()}>
          <p class="wrap-anywhere text-small text-labelMuted" dir="auto">
            {props.item.reason}
          </p>
        </Show>
      </div>
      <div class="flex min-w-0 items-center gap-2">
        <div class="relative min-w-0 flex-1">
          <Input
            ref={(el: HTMLInputElement) => (field = el)}
            id={inputId}
            type={revealed() ? "text" : "password"}
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck={false}
            data-1p-ignore=""
            data-lpignore="true"
            data-bwignore=""
            class="pe-8 font-monospace"
            placeholder={props.item.placeholder ?? props.item.label}
            value={value()}
            disabled={submitting()}
            aria-invalid={error() !== null ? "true" : undefined}
            aria-describedby={error() !== null ? privacyId + " " + errorId : privacyId}
            onValueChange={(next: string) => (setValue(next), setError(null))}
          />
          <IconButton
            type="button"
            size="icon-xs"
            variant="ghost"
            class="absolute inset-y-0 end-1 my-auto"
            label={(revealed() ? "Hide " : "Show ") + props.item.label}
            aria-pressed={revealed() ? "true" : "false"}
            disabled={submitting()}
            onMouseDown={(event: MouseEvent) => event.preventDefault()}
            onClick={toggleRevealed}
          >
            <Icon name="eye" />
          </IconButton>
        </div>
        <Button type="submit" disabled={submitting() || !value().trim()}>
          Save securely
        </Button>
      </div>
      <Show when={error()}>
        {(message) => (
          <p id={errorId} role="alert" class="text-mini text-redText">
            {message()}
          </p>
        )}
      </Show>
      <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p id={privacyId} class="flex min-w-0 grow basis-52 items-center gap-1.5 text-mini text-labelMuted">
          <Icon name="lock-simple" class="size-3.5 shrink-0" />
          {origin() ? "Encrypted in your vault and only ever sent to " + origin() + "." : "Encrypted in your vault. The agent never sees it."}
        </p>
        <Button type="button" size="xs" variant="ghost-muted" class="ms-auto" disabled={submitting()} onClick={decline}>
          Decline
        </Button>
      </div>
    </form>
  )
}
