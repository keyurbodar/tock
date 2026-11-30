import { For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"

/**
 * Tock's sidebar peek: a glass card beside a chat row (or under a pin) with the chat's head, its last lines as small
 * bubbles (yours on the right, in your colour) and a foot. Restored from Tock's pre-CDS peek (2b01d8a), with every
 * value from @tock/tokens. Placed by @tock/ui HoverCardContent; the swap between rows is @tock/motion peekSwap.
 */
export interface PeekLineData {
  readonly key: string
  readonly text: string
  readonly me?: boolean
  readonly quote?: { readonly author: string; readonly excerpt: string }
}

/** Open, the card glides between rows (top/left move with the swap timing) instead of jumping. tds-peek opts it out of
 * the instant rule in @tock/motion's motion.css, as the peek always was. */
export const peekCard = "tds-peek w-peek rounded-xl p-3.5 material-over data-open:transition-[top,left] data-open:duration-swap data-open:ease-sheet"

export function PeekBody(props: { icon: JSX.Element; title: string; meta: JSX.Element; lines: readonly PeekLineData[]; empty?: string; foot: JSX.Element; onOpen: () => void }) {
  return (
    <div data-slot="peek-body" class="flex cursor-default flex-col gap-2.5" role="link" tabindex="0" onClick={() => props.onOpen()} onKeyDown={(e) => e.key === "Enter" && props.onOpen()}>
      <div class="flex min-w-0 items-center gap-2.5">
        {props.icon}
        <b class="min-w-0 flex-1 truncate text-base leading-5 font-normal text-foreground">{props.title}</b>
        <span class="flex flex-none items-center gap-1.5 text-xs leading-4 text-muted-foreground tabular-nums">{props.meta}</span>
      </div>
      <div class="flex flex-col gap-1">
        <Show when={props.lines.length > 0} fallback={<PeekLine line={{ key: "empty", text: props.empty ?? "No messages yet" }} />}>
          <For each={props.lines} keyed={(line) => line.key}>{(line) => <PeekLine line={line()} />}</For>
        </Show>
      </div>
      <div class="flex items-center gap-3 pt-0.5 text-micro leading-4 text-muted-foreground-2 [&>span]:flex [&>span]:items-center [&>span]:gap-1.25">{props.foot}</div>
    </div>
  )
}

function PeekLine(props: { line: PeekLineData }) {
  return (
    <div
      dir="auto"
      data-me={props.line.me ? "" : undefined}
      class={"max-w-[86%] rounded-lg px-2.75 py-1.5 text-xs leading-preview " + (props.line.me ? "self-end bg-peek-line-me text-foreground" : "self-start bg-peek-line text-title-foreground")}
    >
      <Show when={props.line.quote}>
        {(quote) => (
          <span class="mb-0.75 flex min-w-0 gap-1.5 rounded-md bg-section py-0.75 pr-1.5 pl-0.75">
            <span class="grid min-w-0 text-micro">
              <b class="block truncate font-medium">{quote().author}</b>
              <span class={"block truncate " + (props.line.me ? "text-foreground opacity-72" : "")}>{quote().excerpt}</span>
            </span>
          </span>
        )}
      </Show>
      <span class="line-clamp-3">{props.line.text}</span>
    </div>
  )
}
