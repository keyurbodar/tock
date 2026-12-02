import { Show } from "solid-js"
import { Button } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"

/**
 * t3code's ScrollToEndButton (t3code:apps/web/src/components/chat/TimelineOverlays.tsx): a glass xs button, "Scroll to
 * end" with its chevron and the summary of what waits at the end (the queued messages), centred just above the composer.
 */
export function ScrollPill(props: { shown: boolean; summary: string | null; onClick: () => void; ref?: (el: HTMLButtonElement) => void }) {
  return (
    <Show when={props.shown}>
      <div
        data-motion=""
        class="chat-scroll-to-bottom pointer-events-none absolute inset-x-0 z-30 flex justify-center py-1.5 transition-[opacity,transform] duration-150 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none"
        style={{ bottom: "calc(var(--composer-reserve, 112px) + var(--followup-reserve, 0px) + 8px)" }}
      >
        <Button ref={props.ref} data-scroll-to-end="true" onPointerDown={(event: PointerEvent) => event.preventDefault()} onClick={() => props.onClick()} class="pointer-events-auto" size="xs" variant="glass">
          <Icon class="size-3.5" name="caret-down" />
          Scroll to end
          <Show when={props.summary}>
            {(summary) => (
              <span class="text-muted-foreground">
                <span aria-hidden="true">· </span>
                {summary()}
              </span>
            )}
          </Show>
        </Button>
      </div>
    </Show>
  )
}
