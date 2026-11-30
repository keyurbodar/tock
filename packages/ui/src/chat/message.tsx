import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import { Toolbar } from "@ui-sdk/solid/toolbar"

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

/** The rail itself: the time, then the actions, as one keyboard toolbar. */
export function MessageRail(props: { time?: string; datetime?: string; children: JSX.Element }) {
  return (
    <Toolbar aria-label="Message actions" class="flex items-center gap-0.5">
      <Show when={props.time}>
        <time class="px-1 text-xs text-muted-foreground-2 tabular-nums" datetime={props.datetime}>
          {props.time}
        </time>
      </Show>
      {props.children}
    </Toolbar>
  )
}

/** Your message: Tock's rose-tinted ground on Capy's bubble metrics (13/20 text, 12 by 8 padding, 12px radius). */
export function UserBubble(props: JSX.HTMLAttributes<HTMLDivElement> & { queued?: boolean; class?: string }) {
  return (
    <div {...props} dir="auto" class={"max-w-5/6 min-w-0 rounded-xl bg-primary-ground px-3 py-2 text-sm leading-markdown text-primary-ground-foreground break-words " + (props.queued ? "opacity-60" : "") + (props.class ? " " + props.class : "")}>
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

/** An error row (CDS): a destructive mark, what failed in a line, the detail under it, and its action on the right. */
export function ErrorRow(props: { title: string; detail?: string; action?: JSX.Element }) {
  return (
    <div role="status" class="flex min-w-0 items-start gap-3 rounded-lg bg-destructive-soft/40 px-3 py-2.5 shadow-card">
      <span class="mt-1.5 size-1.5 flex-none rounded-full bg-destructive" />
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <b class="text-sm font-medium text-foreground">{props.title}</b>
        <Show when={props.detail}>
          <span class="text-xs text-muted-foreground-1 break-words">{props.detail}</span>
        </Show>
      </span>
      <Show when={props.action}>{props.action}</Show>
    </div>
  )
}
