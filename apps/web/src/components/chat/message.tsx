import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import { Toolbar } from "@ui-sdk/solid/toolbar"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { Button } from "~/components/ui/button"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"

/**
 * A transcript message with its actions underneath, as t3code's timeline rows: a user row is `group` with the actions
 * under the bubble (TimelineUserMessageRow's ACTIONS_REVEAL_CLASS_NAME), an assistant row is `group/assistant` with its
 * meta row under the text (AssistantMessageMeta). The actions sit in the flow, so moving onto them never leaves the row,
 * and they fade in over t3code's 200 ms; touch screens always show them. The fade is t3code's, so it opts into motion.
 */
export function MessageRow(props: { side: "me" | "agent"; rail?: JSX.Element; children: JSX.Element; class?: string }) {
  return (
    <div class={(props.side === "me" ? "group @container flex flex-col items-end gap-1" : "group/assistant flex min-w-0 flex-col items-stretch") + (props.class ? " " + props.class : "")} data-side={props.side}>
      {props.children}
      <Show when={props.rail}>
        <Show
          when={props.side === "agent"}
          fallback={
            <div data-motion="" class="mt-0.5 flex w-full max-w-[80%] items-center justify-end pe-1 text-xs tabular-nums opacity-0 transition-opacity duration-200 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover:opacity-100">
              {props.rail}
            </div>
          }
        >
          <div class="px-1">
            <div data-motion="" class="mt-1.5 flex items-center gap-2 text-xs tabular-nums opacity-0 transition-opacity duration-200 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100">
              {props.rail}
            </div>
          </div>
        </Show>
      </Show>
    </div>
  )
}

/** The rail itself, t3code's AssistantMessageMeta: the actions, then the time, as one keyboard toolbar. */
export function MessageRail(props: { time?: string; datetime?: string; class?: string; children: JSX.Element }) {
  return (
    <Toolbar aria-label="Message actions" class={"flex items-center gap-1 text-xs tabular-nums" + (props.class ? " " + props.class : "")}>
      {props.children}
      <Show when={props.time}>
        <time class="ms-1 text-muted-foreground text-xs tabular-nums" datetime={props.datetime}>
          {props.time}
        </time>
      </Show>
    </Toolbar>
  )
}

/** Your message's bubble, t3code's UserTimelineRow bubble: at most 80% of the row, sized to its text, on the message ground. */
export function UserBubble(props: JSX.HTMLAttributes<HTMLDivElement> & { class?: string; steered?: boolean }) {
  return (
    <>
      <Show when={props.steered}>
        <Tooltip closeOnPress={false}>
          <TooltipTrigger
            render={(trigger) => <div {...(trigger as object)} class="me-1 flex items-center justify-end gap-1 text-xs leading-none text-muted-foreground" data-user-message-intent="steer" />}
          >
            <Icon name="arrow-bend-up-left" class="size-3 -scale-x-100" />
            Steer
          </TooltipTrigger>
          <TooltipPopup>Steered the active turn</TooltipPopup>
        </Tooltip>
      </Show>
      <div {...props} dir="auto" data-user-message-bubble="" data-motion="" class={"relative min-w-0 max-w-[80%] rounded-2xl bg-message p-3 text-message-foreground transition-[opacity,transform] duration-150 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none" + (props.class ? " " + props.class : "")}>
        {props.children}
      </div>
    </>
  )
}

/** A centred stamp or divider row (CDS Update, error, and divider rows): time stamps, "N new" with hairlines on each side. */
export function Stamp(props: { tone?: "new" | "passed"; children: JSX.Element }) {
  return (
    <div role="separator" class={"flex h-7 items-center justify-center gap-3 text-xs text-muted-foreground " + (props.tone === "new" ? "text-primary before:h-px before:flex-1 before:bg-primary/40 after:h-px after:flex-1 after:bg-primary/40" : "")}>
      {props.children}
    </div>
  )
}

/** An update line under a turn ("Stopped", "Sends when you're back online"): 12px, muted, on the message's side. */
export function UpdateRow(props: { side?: "me" | "agent"; children: JSX.Element }) {
  return <span class={"text-xs text-muted-foreground " + (props.side === "me" ? "self-end" : "self-start")}>{props.children}</span>
}

/** An xs ghost-muted icon button with its tooltip, as t3code's message actions (SharedTooltipTrigger over Button). */
function ActionButton(props: { label: string; disabled?: boolean; onClick: () => void; children: JSX.Element }) {
  return (
    <Tooltip closeOnPress={false}>
      <TooltipTrigger aria-label={props.label} disabled={props.disabled} render={(trigger) => <Button {...(trigger as object)} type="button" size="xs" variant="ghost-muted" />} onClick={() => props.onClick()}>
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  )
}

/**
 * t3code:apps/web/src/components/chat/MessageCopyButton.tsx (variant ghost): copies the message, shows a check for
 * t3code's 1s copy window, and says Copy message in its tooltip.
 */
export function MessageCopyButton(props: { text: () => string | Promise<string>; label?: string }) {
  const { copied, copy } = createCopy({ timeout: 1000, target: { target: "the message", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the message." } })
  return (
    <ActionButton label={props.label ?? "Copy message"} disabled={copied()} onClick={() => void Promise.resolve(props.text()).then(copy)}>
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

/** t3code's AssistantStatusBadge (TimelineAssistantRows.tsx:276-284): the item's own status while it is not completed. */
export function AssistantStatusBadge(props: { status: string }) {
  return (
    <span data-assistant-status={props.status} class="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {props.status}
    </span>
  )
}
