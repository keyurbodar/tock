import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import { createHoverCardController, HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/solid/hover-card"

/** What a chip's hover card shows: its label, the kind of thing it is, and a line about it. */
export interface ChipInfo {
  readonly label: string
  readonly kind: string
  readonly detail?: string
  readonly href?: string
}

/** One card for every chip in the chat: chips are triggers that hand it their payload. */
export const chipCard = createHoverCardController<ChipInfo>()

export function ChipTrigger(props: { info: ChipInfo; children: JSX.Element }) {
  return <HoverCardTrigger controller={chipCard} payload={props.info} render={(trigger) => <span {...(trigger as object)}>{props.children}</span>} />
}

/**
 * t3code's chip hover card (ThreadChipHoverCard in ThreadHoverCard, on TooltipPopup's glass variant): the title, then
 * its rows in muted 12px. It opens after t3code's shared-tooltip delay (600 ms) and leaves after its 100 ms grace; its
 * scale-and-fade is t3code's, so it opts into motion.
 */
export function ChipCard() {
  return (
    <HoverCard controller={chipCard} delay={600} closeDelay={100}>
      <HoverCardContent<ChipInfo>
        side="top"
        sideOffset={4}
        data-motion=""
        data-slot="tooltip-popup"
        class="relative z-(--z-tooltip) flex max-w-80 origin-(--transform-origin) rounded-md text-left text-xs leading-snug whitespace-normal wrap-anywhere text-popover-foreground transition-[scale,opacity] dropdown-glass shadow-xl shadow-black/25 data-ending-style:scale-98 data-ending-style:opacity-0 data-starting-style:scale-98 data-starting-style:opacity-0"
      >
        {(state: { payload?: ChipInfo }) => (
          <Show when={state.payload}>
            {(info) => (
              <div class="min-w-0 px-2 py-1" data-slot="tooltip-viewport">
                <div class="flex min-w-0 max-w-80 flex-col gap-2 px-1 py-2">
                  <div class="min-w-0 truncate text-xs leading-tight font-medium text-foreground">{info().label}</div>
                  <div class="grid gap-1.5 pl-0.5 text-xs text-muted-foreground">
                    <div class="min-w-0 truncate capitalize text-foreground/75">{info().kind}</div>
                    <Show when={info().detail !== info().label && info().detail}>{(detail) => <div class="min-w-0 wrap-break-word">{detail()}</div>}</Show>
                  </div>
                </div>
              </div>
            )}
          </Show>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
