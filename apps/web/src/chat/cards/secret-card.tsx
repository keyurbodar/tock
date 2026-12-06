import { createSignal, createUniqueId, Show, untrack } from "solid-js"
import type { OrchestrationV2TurnItem } from "@tock/client/contracts/index"
import { Button, buttonClass } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { cn } from "~/lib/utils"
import { WorkLogRow } from "~/components/chat/timeline-work-log"
import { SecretField } from "~/components/chat/secret-field"
import { rpc } from "../../lib/rpc"
import { answerAsk } from "../../state/app"

type SecretRequest = Extract<OrchestrationV2TurnItem, { type: "secret_request" }>

/** t3code's secretRequestDisplay: a settled request reads as one receipt line, "KEY · Saved". */
const receipt = (status: SecretRequest["secretStatus"]) => (status === "saved" ? "Saved" : status === "declined" ? "Declined" : "Not answered")

/**
 * t3code's SecretRequestCard (apps/web/src/components/chat/SecretRequestCard.tsx @66526def), on Tock's vault: a masked
 * field with ui-sdk's reveal toggle, a link to the site the secret is for, the value cleared before the answer leaves so a password manager never
 * offers to save a login, Enter submits, and Decline. Settled, it is one work-log line.
 */
export function SecretRequestCard(props: { sessionId: string; item: SecretRequest }) {
  // A receipt that settles while the card is on screen fades in; one that was already settled is simply there.
  const settlesHere = untrack(() => props.item.secretStatus === "pending")
  return (
    <Show when={props.item.secretStatus === "pending"} fallback={<SecretReceipt item={props.item} enter={settlesHere} />}>
      <PendingSecretForm sessionId={props.sessionId} item={props.item} />
    </Show>
  )
}

function SecretReceipt(props: { item: SecretRequest; enter: boolean }) {
  return (
    <div class={cn(props.enter && "transition-opacity duration-snap ease-out starting:opacity-0")}>
      <WorkLogRow
        itemType={props.item.type}
        icon={<Icon name={props.item.secretStatus === "saved" ? "check" : "minus"} class="size-3.5 text-secondary" />}
        label={
          <span class="flex min-w-0 text-body text-secondary">
            <span class="min-w-0 truncate">{props.item.label}</span>
            <span class="shrink-0">&nbsp;· {receipt(props.item.secretStatus)}</span>
          </span>
        }
      />
    </div>
  )
}

function PendingSecretForm(props: { sessionId: string; item: SecretRequest }) {
  const inputId = createUniqueId()
  const errorId = createUniqueId()
  const privacyId = createUniqueId()
  const [value, setValue] = createSignal("")
  const [submitting, setSubmitting] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  let field: HTMLInputElement | undefined
  // Enter and a click can both submit before the first answer lands.
  let inFlight = false
  const origin = () => props.item.url
  /** t3code's secret link: the site the secret is for, opened beside the chat. */
  const link = () => {
    const href = origin()
    if (!href) return null
    try {
      // The link sits beside a field you type a secret into: only a web address is shown, never javascript: or data:.
      const url = new URL(href)
      return url.protocol === "https:" || url.protocol === "http:" ? { href: url.href, host: url.host } : null
    } catch {
      return null
    }
  }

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

  return (
    <form
      data-v2-item-type={props.item.type}
      class="flex min-w-0 flex-col gap-3 rounded-xl bg-surface-panel p-4"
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
        <label for={inputId} class="text-body font-medium text-primary wrap-anywhere">
          {props.item.label}
        </label>
        {/* The reason's line is held from the first frame, so its text arriving never moves the field. */}
        <p class="min-h-lh wrap-anywhere text-body text-secondary" dir="auto">
          {props.item.reason}
        </p>
      </div>
      <Show when={link()}>
        {(site) => (
          <div class="flex min-w-0 flex-col items-start gap-1.5">
            <a href={site().href} target="_blank" rel="noopener noreferrer" class={buttonClass("outline", "sm")}>
              Open {site().host}
              <Icon name="arrow-square-out" />
            </a>
            <p class="font-mono text-caption wrap-anywhere text-secondary">{site().href}</p>
          </div>
        )}
      </Show>
      <div class="flex min-w-0 items-center gap-2">
        <SecretField
          ref={(el: HTMLInputElement) => (field = el)}
          id={inputId}
          label={props.item.label}
          placeholder={props.item.placeholder ?? props.item.label}
          value={value()}
          disabled={submitting()}
          invalid={error() !== null}
          describedBy={error() !== null ? privacyId + " " + errorId : privacyId}
          onValueChange={(next: string) => (setValue(next), setError(null))}
        />
        <Button type="submit" disabled={submitting() || !value().trim()}>
          Save securely
        </Button>
      </div>
      <Show when={error()}>
        {(message) => (
          <p id={errorId} role="alert" class="text-caption text-danger transition-opacity duration-snap ease-out starting:opacity-0">
            {message()}
          </p>
        )}
      </Show>
      <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p id={privacyId} class="flex min-w-0 grow basis-52 items-center gap-1.5 text-caption text-secondary">
          <Icon name="shield" class="size-3.5 shrink-0" />
          <span class="min-w-0 wrap-anywhere">{origin() ? "Encrypted in your vault and only ever sent to " + origin() + "." : "Encrypted in your vault. The agent never sees it."}</span>
        </p>
        <Button type="button" size="xs" variant="ghost-muted" class="ms-auto" disabled={submitting()} onClick={decline}>
          Decline
        </Button>
      </div>
    </form>
  )
}
