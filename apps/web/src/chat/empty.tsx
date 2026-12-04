import { Show } from "solid-js"
import { Button } from "~/components/ui/button"
import { Empty as EmptyRoot, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty"
import { Icon } from "~/components/ui/icon"

const ART = {
  hi: { title: "Say hi to toast", body: "Start a channel about anything. toast keeps working on it while you get on with your day." },
  search: { title: "No channels match", body: "Try fewer letters, or search files instead." },
  quiet: { title: "Quiet for now", body: "No new notifications. toast is resting until something happens." },
  error: { title: "That one got burnt", body: "toast couldn’t draw this channel. Your messages are safe. Try again in a moment." },
  inbox: { title: "All caught up", body: "Nothing needs you right now. toast will tap you when something does." },
  archive: { title: "Nothing settled", body: "Channels you settle land here." },
  loading: { title: "Warming up…", body: "toast is getting ready. This only takes a moment the first time." },
  offline: { title: "You are offline", body: "toast keeps working in the cloud. You will see the updates as soon as you are back." },
} as const

/** Tock's empty states (the toast mascot, or the hairline object in dense lists) on t3code's Empty parts and sizes. */
export function Empty(props: { art: keyof typeof ART; small?: boolean; action?: { label: string; run: () => void }; class?: string }) {
  return (
    <EmptyRoot size={props.small ? "compact" : "default"} class={props.class}>
      <EmptyHeader>
        <EmptyMedia>
          <img src={`/brand/empty/${props.small ? "obj" : "toast"}-${props.art}.svg`} alt="" draggable={false} width={props.small ? 150 : 240} height={props.small ? 125 : 180} class={props.small ? "h-auto w-[150px]" : "h-auto w-[240px]"} />
        </EmptyMedia>
        <EmptyTitle>{ART[props.art].title}</EmptyTitle>
        <EmptyDescription>{ART[props.art].body}</EmptyDescription>
      </EmptyHeader>
      <Show when={props.action}>
        {(action) => (
          <EmptyContent>
            <Button size="sm" variant="secondary" onClick={() => action().run()}>
              <Icon class="size-3" name="plus" />
              {action().label}
            </Button>
          </EmptyContent>
        )}
      </Show>
    </EmptyRoot>
  )
}
