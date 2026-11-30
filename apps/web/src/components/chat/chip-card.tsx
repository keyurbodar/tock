import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import { createHoverCardController, HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/solid/hover-card"
import { popup } from "~/components/ui/menu"

/** What a chip's preview card shows (CDS Live · chip preview card): its label, a line about it, and where it goes. */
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

export function ChipCard() {
  return (
    <HoverCard controller={chipCard} delay={400} closeDelay={150}>
      <HoverCardContent<ChipInfo> sideOffset={6} class={popup.replace("min-w-44", "w-xs") + " flex flex-col gap-1 px-3 py-2.5"}>
        {(state: { payload?: ChipInfo }) => (
          <Show when={state.payload}>
            {(info) => (
              <>
                <span class="text-2xs tracking-normal text-muted-foreground-2 uppercase">{info().kind}</span>
                <span class="truncate text-sm font-medium text-foreground">{info().label}</span>
                <Show when={info().detail}>{(detail) => <span class="line-clamp-2 text-xs text-muted-foreground-1 break-all">{detail()}</span>}</Show>
              </>
            )}
          </Show>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
