import type { JSX } from "@solidjs/web"
import { For, Show } from "solid-js"
import { Button as Base } from "@ui-sdk/solid/button"
import { Icon, type IconName } from "~/components/ui/icon"

/**
 * Capy's Clarify card (CDS Chat UX · Clarify, measured): the popover ground at 560 wide with a 12px inset; a 12px header
 * (what it needs, "1 of 2", 4px step dots); the question at 13/500; options as 30px rows numbered on the left; a 32px
 * typed answer; 24px actions at the foot.
 */
export function AskShell(props: { label: string; icon?: IconName; step?: { at: number; of: number }; children: JSX.Element }) {
  return (
    <div class="flex w-full max-w-lg min-w-0 flex-col gap-2 self-start rounded-xl bg-popover p-3 shadow-raised" role="group" aria-label={props.label}>
      <div class="flex h-icon-base items-center gap-1.5 text-xs text-muted-foreground-2">
        <Show when={props.icon}>{(icon) => <Icon class="size-3" name={icon()} />}</Show>
        <span>{props.label}</span>
        <Show when={props.step}>
          {(step) => (
            <>
              <span class="tabular-nums">
                {step().at + 1} of {step().of}
              </span>
              <span class="ml-auto flex gap-1">
                <For each={Array.from({ length: step().of }, (_, i) => i)} keyed={false}>
                  {(i) => <i class={"size-1 rounded-full " + (i() === step().at ? "bg-primary" : "bg-secondary-hover")} />}
                </For>
              </span>
            </>
          )}
        </Show>
      </div>
      {props.children}
    </div>
  )
}

export function AskQuestion(props: { children: JSX.Element }) {
  return (
    <div class="text-sm font-medium text-foreground" dir="auto">
      {props.children}
    </div>
  )
}

export function AskOption(props: { index: number; label: string; on?: boolean; checked?: boolean; multiple?: boolean; onClick: () => void }) {
  return (
    <Base
      onClick={() => props.onClick()}
      data-option={props.label}
      aria-pressed={props.multiple ? (props.checked ? "true" : "false") : undefined}
      class={
        "-mx-1 flex h-control-sm min-w-0 items-center gap-3 rounded-md px-1 text-left text-sm transition-colors duration-(--duration-color) ease-in-out hover:bg-popover-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring " +
        (props.on || props.checked ? "bg-popover-hover text-foreground" : "text-muted-foreground-1")
      }
    >
      <span class="flex w-4 flex-none justify-center text-muted-foreground-2 tabular-nums">
        <Show when={props.checked} fallback={props.index + 1}>
          <Icon class="size-3" name="check" />
        </Show>
      </span>
      <span class="min-w-0 truncate">{props.label}</span>
    </Base>
  )
}

export function AskFoot(props: { start?: JSX.Element; end?: JSX.Element }) {
  return (
    <div class="flex items-center gap-2 pt-1">
      {props.start}
      <span class="ml-auto flex items-center gap-2">{props.end}</span>
    </div>
  )
}

/** An answered ask folds to one 13px line: a mark, what you said, and Undo while it is still yours to take back. */
export function AskAnswered(props: { tone: "yes" | "no"; icon: IconName; children: JSX.Element; undo?: JSX.Element }) {
  return (
    <div class="flex min-w-0 items-center gap-2 self-start text-sm text-muted-foreground-1">
      <span class={"flex size-icon-base flex-none items-center justify-center rounded-full " + (props.tone === "yes" ? "bg-success/20 text-success" : "bg-destructive-soft text-destructive")}>
        <Icon class="size-3" name={props.icon} />
      </span>
      <span class="min-w-0 [&_b]:font-medium [&_b]:text-foreground" dir="auto">
        {props.children}
      </span>
      {props.undo}
    </div>
  )
}
