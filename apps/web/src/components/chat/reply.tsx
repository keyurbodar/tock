import { Show } from "solid-js"
import { Pressable } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"

/**
 * Replies, Capy's (CDS Chat UX · 04 Messages, Jam chat): a reply line above your bubble (the arrow, who, one line of what
 * they said) that jumps to the original. The composer's "Replying to" banner is t3code's (chat/reply.tsx QuotePreview).
 */
export function ReplyLine(props: { author: string; excerpt: string; partial?: boolean; gone?: boolean; thumb?: string; onJump: () => void }) {
  return (
    <Pressable
      disabled={props.gone}
      onClick={() => props.onJump()}
      aria-label={props.gone ? "Quoted message removed" : "Go to quoted message from " + props.author}
      class="flex max-w-[80%] min-w-0 items-center gap-1.5 pe-1 text-left text-xs text-muted-foreground transition-colors duration-(--duration-color) ease-in-out hover:text-foreground disabled:opacity-60"
    >
      <span class="flex-none">
        <Icon class="size-3" name={props.partial ? "quotes" : "arrow-bend-up-left"} />
      </span>
      <Show when={props.thumb}>{(src) => <img class="size-4 flex-none rounded-sm object-cover" src={src()} alt="" draggable={false} />}</Show>
      <b class="flex-none font-medium text-muted-foreground">{props.gone ? "Message removed" : props.author}</b>
      <span class="min-w-0 truncate">{props.gone ? "Original message is no longer in this channel" : props.excerpt}</span>
    </Pressable>
  )
}

