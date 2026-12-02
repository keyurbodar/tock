import { For, Show } from "solid-js"
import { IconButton } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"

/**
 * t3code:apps/web/src/components/chat/QueuedRunsControl.tsx: sends held behind the running turn, above the composer,
 * as dashed, unfilled bubbles (a turn not sent yet) with Edit, Send now (steer), and Remove actions.
 */
export function QueuedRuns(props: {
  items: readonly { readonly id: string; readonly text: string }[]
  onRemove: (id: string) => void
  onSteer?: (id: string) => void
  onEdit?: (id: string, text: string) => void
}) {
  return (
    <Show when={props.items.length > 0}>
      <section aria-label={props.items.length === 1 ? "1 queued message" : `${props.items.length} queued messages`} data-thread-queue="true" class="relative mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-2 pb-4">
        <span class="sr-only" aria-live="polite">
          {`${props.items.length} queued`}
        </span>
        <ol class="flex flex-col items-end gap-3">
          <For each={props.items} keyed={(item) => item.id}>
            {(item, position) => (
              <li aria-label={`Queued message ${position() + 1} of ${props.items.length}, not sent`} aria-posinset={position() + 1} aria-setsize={props.items.length} class="group/queued flex w-full flex-col items-end gap-1">
                <div data-motion="" class="flex min-w-0 max-w-[80%] flex-col rounded-2xl border border-dashed text-sm leading-relaxed border-muted-foreground/40 text-muted-foreground px-3 py-2 transition-[opacity,transform] duration-150 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none">
                  <div class="flex flex-col gap-2">
                    <Show when={item().text}>
                      <p class="whitespace-pre-wrap wrap-anywhere">{item().text}</p>
                    </Show>
                  </div>
                </div>
                <div class="flex items-center gap-0.5 pe-1 text-xs text-muted-foreground">
                  <Show when={props.onEdit}>
                    {(onEdit) => (
                      <IconButton label="Edit queued message" size="icon-xs" variant="ghost-muted" onClick={() => onEdit()(item().id, item().text)}>
                        <Icon name="pencil-simple" />
                      </IconButton>
                    )}
                  </Show>
                  <Show when={props.onSteer}>
                    {(onSteer) => (
                      <IconButton label="Send now (steer)" size="icon-xs" variant="ghost-muted" onClick={() => onSteer()(item().id)}>
                        <Icon name="arrow-up" />
                      </IconButton>
                    )}
                  </Show>
                  <IconButton label="Remove queued message" size="icon-xs" variant="ghost-muted" onClick={() => props.onRemove(item().id)}>
                    <Icon name="x" />
                  </IconButton>
                </div>
              </li>
            )}
          </For>
        </ol>
      </section>
    </Show>
  )
}
