import { Show } from "solid-js"
import { Button as Base } from "@ui-sdk/solid/button"
import { Icon } from "~/components/ui/icon"

/**
 * Capy's scroll-to-end pill (CDS Live · Thread · scrolled up): a 28px popover-ground circle over the composer's top edge
 * while you read history, with the count of new messages beside the arrow once any arrive.
 */
export function ScrollPill(props: { shown: boolean; count: number; onClick: () => void; ref?: (el: HTMLButtonElement) => void }) {
  return (
    <Base
      ref={props.ref}
      tabindex={props.shown ? 0 : -1}
      aria-hidden={props.shown ? undefined : "true"}
      aria-label={props.count ? "Scroll to end, " + props.count + " new" : "Scroll to end"}
      data-on={props.shown ? "" : undefined}
      onClick={() => props.onClick()}
      class="tds-jump absolute left-1/2 z-(--z-sticky) flex h-control-sm min-w-control-sm -translate-x-1/2 items-center justify-center gap-1 rounded-full material-over px-1.5 text-xs text-foreground transition-[opacity,translate,scale] duration-(--duration-move) ease-out-quint hover:bg-card-hover not-data-on:pointer-events-none not-data-on:translate-y-2 not-data-on:scale-96 not-data-on:opacity-0"
    >
      <Icon class="size-3" name="caret-down" />
      <Show when={props.count}>
        <span class="pr-1 tabular-nums">{props.count}</span>
      </Show>
    </Base>
  )
}
