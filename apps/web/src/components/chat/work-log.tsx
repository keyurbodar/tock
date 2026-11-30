import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/solid/collapsible"
import { Icon } from "~/components/ui/icon"

/**
 * Capy's work log (CDS Chat UX 02/03, Live · work log expanded): a centred 12px line under the turn ("Worked for 20s") that
 * opens the turn's steps in place, each step a 13px sentence with its time that opens its own detail. Built on ui-sdk
 * Collapsible; the panels grow on --collapsible-panel-height at Capy's measured expand timing.
 */

const panel = "overflow-hidden h-(--collapsible-panel-height) transition-[height] duration-(--duration-expand) ease-out-quint data-starting-style:h-0 data-ending-style:h-0 motion-reduce:transition-none"
const caret = "text-muted-foreground-3 transition-transform duration-(--duration-move) ease-in-out group-data-open/trigger:rotate-180"

export type WorkState = "live" | "done" | "failed" | "needs"

/** The turn's work: its summary line and, inside, its steps. */
export function WorkLog(props: { state: WorkState; summary: JSX.Element; open?: boolean; onOpenChange?: (open: boolean) => void; children: JSX.Element }) {
  return (
    <Collapsible open={props.open} onOpenChange={(open) => props.onOpenChange?.(open)} class="flex min-w-0 flex-col" data-state={props.state}>
      <CollapsibleTrigger class="group/trigger mx-auto flex h-control-sm max-w-full min-w-0 items-center gap-1 rounded-md px-2 text-xs font-normal text-muted-foreground-2 transition-colors duration-(--duration-color) ease-in-out hover:text-muted-foreground-1 focus-visible:outline-2 focus-visible:outline-ring data-[state=needs]:text-warning">
        <span class="min-w-0 truncate" data-shimmer={props.state === "live" ? "" : undefined}>
          {props.summary}
        </span>
        <span class={caret}>
          <Icon name="caret-down" size="chip" />
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel class={panel}>
        <div class="flex min-w-0 flex-col pt-1 pb-2">{props.children}</div>
      </CollapsiblePanel>
    </Collapsible>
  )
}

export type StepStatus = "running" | "done" | "failed" | "cancelled" | "needs"

/** One step: its sentence, a time, a mark when it needs a look, and its detail when there is one. */
export function StepRow(props: {
  status: StepStatus
  sentence: JSX.Element
  time?: JSX.Element
  title?: string
  nested?: boolean
  detail?: JSX.Element
}) {
  const row = "flex h-control-sm w-full min-w-0 items-center gap-2 rounded-md text-left text-sm font-medium text-muted-foreground-1"
  const line = (
    <>
      <span class="min-w-0 truncate" data-shimmer={props.status === "running" ? "" : undefined}>
        {props.sentence}
      </span>
      <Show when={props.time}>
        <span class="flex-none text-muted-foreground-2 tabular-nums">{props.time}</span>
      </Show>
      <Show when={props.status === "failed" || props.status === "needs"}>
        <span class={"size-1.5 flex-none rounded-full " + (props.status === "failed" ? "bg-destructive" : "bg-warning")} />
      </Show>
      <Show when={props.status === "cancelled"}>
        <span class="flex-none text-muted-foreground-3">stopped</span>
      </Show>
    </>
  )
  return (
    <Show when={props.detail} fallback={<div class={row + (props.nested ? " pl-4" : "")} title={props.title}>{line}</div>}>
      <Collapsible class="flex min-w-0 flex-col">
        <CollapsibleTrigger class={"group/trigger " + row + (props.nested ? " pl-4" : "") + " transition-colors duration-(--duration-color) ease-in-out hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"} title={props.title}>
          {line}
          <span class={caret}>
            <Icon name="caret-down" size="chip" />
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel class={panel}>
          <div class={"min-w-0 pb-2 " + (props.nested ? "pl-4" : "")}>{props.detail}</div>
        </CollapsiblePanel>
      </Collapsible>
    </Show>
  )
}

/** A thought, as Capy shows reasoning: muted 13px prose under a hairline. */
export function ThoughtText(props: { paragraphs: readonly string[]; ref?: (el: HTMLDivElement) => void; onScroll?: (event: Event) => void }) {
  return (
    <div ref={props.ref} onScroll={props.onScroll} class="flex max-h-60 min-w-0 flex-col gap-2 overflow-y-auto border-l border-border-1 pl-3 text-sm leading-markdown font-normal text-muted-foreground-1 break-words">
      {props.paragraphs.map((text) => (
        <p>{text}</p>
      ))}
    </div>
  )
}

/** A tool call's input and output: mono, wrapped, capped, never wider than the column. */
export function StepIO(props: { input?: { text: string; command: boolean }; output?: string; bad?: boolean; foot: JSX.Element }) {
  const own = props
  const pre = "max-h-60 min-w-0 overflow-auto px-3 py-2 font-mono text-xs leading-xs whitespace-pre-wrap break-words"
  return (
    <div class="flex min-w-0 flex-col overflow-hidden rounded-lg bg-card shadow-card">
      <Show when={own.input}>{(input) => <pre class={pre + (input().command ? " text-foreground" : " text-muted-foreground-1")}>{input().text}</pre>}</Show>
      <Show when={own.output}>{(output) => <pre class={pre + " border-t border-border-1 " + (own.bad ? "text-destructive" : "text-muted-foreground-1")}>{output()}</pre>}</Show>
      <div class="flex h-control-xs items-center justify-between border-t border-border-1 px-3 text-2xs text-muted-foreground-2 tabular-nums">{own.foot}</div>
    </div>
  )
}

/** The typing dots while a reply is on its way. */
export function Typing() {
  return (
    <div class="flex h-control-sm items-center gap-1" role="status" aria-label="toast is typing">
      <i class="size-1.5 animate-pulse rounded-full bg-muted-foreground-2" />
      <i class="size-1.5 animate-pulse rounded-full bg-muted-foreground-2 [animation-delay:var(--duration-move)]" />
      <i class="size-1.5 animate-pulse rounded-full bg-muted-foreground-2 [animation-delay:var(--duration-slow)]" />
    </div>
  )
}
