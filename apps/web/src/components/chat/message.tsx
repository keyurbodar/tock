import type { JSX } from "@solidjs/web"
import { createSignal, Show } from "solid-js"
import { Toolbar } from "@ui-sdk/solid/toolbar"
import { Icon } from "~/components/ui/icon"
import { Button, TipContent } from "~/components/ui/button"
import { Tooltip, TooltipTrigger } from "@ui-sdk/solid/tooltip"

/**
 * A transcript message and its hover rail (CDS Chat UX · 04 Messages, Live · agent message hover): the rail wakes on hover
 * or focus anywhere on the message, with its time and 24px actions. Agent sections carry it on their top right, above the
 * first line; your bubbles carry it under the bubble on the right. Pure CSS placement, so it never measures or jumps.
 */
export function MessageRow(props: { side: "me" | "agent"; rail?: JSX.Element; children: JSX.Element; class?: string }) {
  return (
    <div class={"group/message relative flex min-w-0 flex-col " + (props.side === "me" ? "items-end" : "items-stretch") + (props.class ? " " + props.class : "")} data-side={props.side}>
      {props.children}
      <Show when={props.rail}>
        <div class={"pointer-events-none absolute z-(--z-raised) flex opacity-0 transition-opacity duration-(--duration-color) ease-in-out group-hover/message:pointer-events-auto group-hover/message:opacity-100 group-focus-within/message:pointer-events-auto group-focus-within/message:opacity-100 " + (props.side === "me" ? "top-full right-0" : "right-0 bottom-full")}>
          {props.rail}
        </div>
      </Show>
    </div>
  )
}

/** The rail itself, t3code's AssistantMessageMeta: the actions, then the time, as one keyboard toolbar. */
export function MessageRail(props: { time?: string; datetime?: string; children: JSX.Element }) {
  return (
    <Toolbar aria-label="Message actions" class="flex items-center gap-2 text-xs tabular-nums">
      {props.children}
      <Show when={props.time}>
        <time class="text-muted-foreground text-xs tabular-nums" datetime={props.datetime}>
          {props.time}
        </time>
      </Show>
    </Toolbar>
  )
}

/** Your message: Tock's rose-tinted ground on Capy's bubble metrics (13/20 text, 12 by 8 padding, 12px radius). */
export function UserBubble(props: JSX.HTMLAttributes<HTMLDivElement> & { class?: string }) {
  return (
    <div {...props} dir="auto" class={"max-w-5/6 min-w-0 rounded-xl bg-primary-ground px-3 py-2 text-sm leading-markdown text-primary-ground-foreground break-words" + (props.class ? " " + props.class : "")}>
      {props.children}
    </div>
  )
}

/** A centred stamp or divider row (CDS Update, error, and divider rows): time stamps, "N new" with hairlines on each side. */
export function Stamp(props: { tone?: "new" | "passed"; children: JSX.Element }) {
  return (
    <div role="separator" class={"flex h-control-sm items-center justify-center gap-3 text-xs text-muted-foreground-2 " + (props.tone === "new" ? "text-primary before:h-px before:flex-1 before:bg-primary/40 after:h-px after:flex-1 after:bg-primary/40" : "")}>
      {props.children}
    </div>
  )
}

/** An update line under a turn ("Stopped", "Sends when you're back online"): 12px, muted, on the message's side. */
export function UpdateRow(props: { side?: "me" | "agent"; children: JSX.Element }) {
  return <span class={"text-xs text-muted-foreground-2 " + (props.side === "me" ? "self-end" : "self-start")}>{props.children}</span>
}

/**
 * t3code's provider error row (t3code:apps/web/src/components/chat/TimelineWorkEntryRow.tsx, its error branch, in
 * WorkLog.tsx's WorkLogRow and WorkLogLine): a failed error leads with a destructive mark and label, its message under
 * them; a retry still running reads as an ordinary work row with its detail.
 */
export function ErrorRow(props: { title: string; detail?: string; failed?: boolean; action?: JSX.Element }) {
  return (
    <div role="status" data-v2-item-type="error" class="group/timeline-row relative w-full min-w-0 rounded-md px-0.5 text-left transition-colors py-0.5">
      <div class="flex min-h-6 min-w-0 gap-1.5 text-sm leading-relaxed select-none [&_*]:select-none items-start">
        <div class="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span class="relative w-6 shrink-0 leading-0">
            <span class="inline-block size-6 overflow-hidden align-[calc(0.5cap_-_0.75rem)]">
              <span class="flex size-full items-center justify-center">
                <Icon name="warning-circle" class={"size-4 " + (props.failed ? "text-destructive" : "text-muted-foreground")} />
              </span>
            </span>
          </span>
          <div class="min-w-0 flex-1 text-secondary-label">
            <span class={props.failed ? "text-sm font-medium text-destructive" : undefined}>{props.title}</span>
          </div>
        </div>
      </div>
      <Show when={props.detail}>
        <p class={props.failed ? "ms-7 whitespace-pre-wrap break-words py-1 text-sm leading-relaxed text-foreground/80" : "ms-7 whitespace-pre-wrap break-words py-1 text-sm leading-relaxed text-muted-foreground"}>{props.detail}</p>
      </Show>
      <Show when={props.action}>
        <div class="ms-7 pb-1">{props.action}</div>
      </Show>
    </div>
  )
}

/** An xs ghost-muted icon button with its tooltip, as t3code's message actions (SharedTooltipTrigger over Button). */
function ActionButton(props: { label: string; disabled?: boolean; onClick: () => void; children: JSX.Element }) {
  return (
    <Tooltip delay={600} closeOnPress={false}>
      <TooltipTrigger aria-label={props.label} disabled={props.disabled} render={(trigger) => <Button {...(trigger as object)} type="button" size="xs" variant="ghost-muted" />} onClick={() => props.onClick()}>
        {props.children}
      </TooltipTrigger>
      <TipContent>{props.label}</TipContent>
    </Tooltip>
  )
}

/**
 * t3code:apps/web/src/components/chat/MessageCopyButton.tsx (variant ghost): copies the message, shows a check for
 * t3code's 1s copy window, and says Copy message in its tooltip.
 */
export function MessageCopyButton(props: { text: () => string | Promise<string>; label?: string }) {
  const [copied, setCopied] = createSignal(false)
  const copy = async () => {
    await navigator.clipboard.writeText(await props.text())
    setCopied(true)
    setTimeout(() => setCopied(false), 1000)
  }
  return (
    <ActionButton label={props.label ?? "Copy message"} disabled={copied()} onClick={() => void copy().catch(() => undefined)}>
      <Show when={copied()} fallback={<Icon name="copy" class="!size-3" />}>
        <Icon name="check" class="!size-3 text-primary" />
      </Show>
    </ActionButton>
  )
}

/** t3code's AssistantReplyButton (TimelineAssistantRows.tsx): reply to this response from the composer. */
export function ReplyButton(props: { onReply: () => void }) {
  return (
    <ActionButton label="Reply to this response" onClick={() => props.onReply()}>
      <Icon name="arrow-bend-up-left" class="!size-3" />
    </ActionButton>
  )
}
