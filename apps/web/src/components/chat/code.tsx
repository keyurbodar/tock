import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"

/** A card a tool leaves in the chat (t3code ProposedPlanCard on Capy's card ground). */
export function ToolCardFrame(props: { icon: JSX.Element; title: string; aside?: JSX.Element; children: JSX.Element; actions?: JSX.Element }) {
  return (
    <section class="flex w-full max-w-lg min-w-0 flex-col gap-2 self-start rounded-xl bg-card p-3 ring-1 ring-black/30">
      <header class="flex min-w-0 items-center gap-2 text-sm">
        <span class="flex-none text-muted-foreground/72">{props.icon}</span>
        <b class="min-w-0 flex-1 truncate font-medium text-foreground" dir="auto">
          {props.title}
        </b>
        <Show when={props.aside}>
          <span class="flex-none text-xs text-muted-foreground/72 tabular-nums">{props.aside}</span>
        </Show>
      </header>
      {props.children}
      <Show when={props.actions}>
        <div class="flex flex-wrap items-center gap-2 pt-1">{props.actions}</div>
      </Show>
    </section>
  )
}
