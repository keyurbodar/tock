import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import { Icon } from "~/components/ui/icon"

/**
 * Replies, Capy's (CDS Chat UX · 04 Messages, Jam chat): a reply line above your bubble (the arrow, who, one line of what
 * they said) that jumps to the original, and the strip on the composer's top edge while you write one.
 */
export function ReplyLine(props: { author: string; excerpt: string; partial?: boolean; gone?: boolean; thumb?: string; onJump: () => void }) {
  return (
    <button
      type="button"
      disabled={props.gone}
      onClick={() => props.onJump()}
      aria-label={props.gone ? "Quoted message removed" : "Go to quoted message from " + props.author}
      class="mr-3 mb-1 flex max-w-5/6 min-w-0 items-center gap-1.5 self-end text-left text-xs text-muted-foreground-2 transition-colors duration-(--duration-color) ease-in-out hover:text-muted-foreground-1 disabled:opacity-60"
    >
      <span class="flex-none">
        <Icon name={props.partial ? "quotes" : "arrow-bend-up-left"} size="chip" />
      </span>
      <Show when={props.thumb}>{(src) => <img class="size-icon-base flex-none rounded-sm object-cover" src={src()} alt="" draggable={false} />}</Show>
      <b class="flex-none font-medium text-muted-foreground-1">{props.gone ? "Message removed" : props.author}</b>
      <span class="min-w-0 truncate">{props.gone ? "Original message is no longer in this channel" : props.excerpt}</span>
    </button>
  )
}

/** The strip on the composer's top edge: what you're replying to (or the comment you're adding), and a clear button. */
export function ReplyStrip(props: { verb: string; author: string; excerpt: string; partial?: boolean; comment?: string; ref?: (el: HTMLDivElement) => void; clear: JSX.Element }) {
  return (
    <div ref={props.ref} role="group" aria-label={props.comment ? "Comment" : props.verb + " " + props.author} class="flex h-control-sm min-w-0 items-center gap-2 px-3 text-xs text-muted-foreground-1">
      <Show
        when={props.comment}
        fallback={
          <>
            <span class="flex-none text-muted-foreground-2">
              <Icon name={props.partial ? "quotes" : "arrow-bend-up-left"} size="chip" />
            </span>
            <span class="min-w-0 flex-1 truncate">
              {props.verb} <b class="font-medium text-foreground">{props.author}</b> <span class="text-muted-foreground-2">{props.excerpt}</span>
            </span>
          </>
        }
      >
        {(comment) => (
          <span class="flex min-w-0 flex-1 items-center gap-1.5 truncate text-primary" title={props.excerpt}>
            <Icon name="chat-circle" size="chip" />
            <span class="truncate">{comment()}</span>
          </span>
        )}
      </Show>
      {props.clear}
    </div>
  )
}
