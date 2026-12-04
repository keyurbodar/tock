import { createRenderEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { IconButton } from "~/components/ui/button"
import { FollowupChip, FollowupRow } from "~/components/chat/followups"
import { followupIcon } from "./followup-icons"
import type { Followup } from "@tock/protocol"

type Set = { readonly key: string; readonly items: readonly Followup[] }

const KEY = "tock.followups.dismissed"
const dismissed = (): ReadonlySet<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[])
  } catch {
    return new Set()
  }
}
/** The room the row holds above the composer, so chips arriving or leaving never shift the chat. */
const RESERVE = "calc(var(--spacing) * 7 + var(--spacing) * 3)"

/**
 * Follow-up suggestions: once a reply has finished revealing, up to three chips sit above the composer. A pick puts the
 * prompt in the composer, × waves the row away for that turn, and a draft hides it.
 */
export function Followups(props: { chat: string; set: Set | undefined; working: boolean; onPick: (prompt: string) => void }) {
  const [gone, setGone] = createSignal(dismissed())
  const [typed, setTyped] = createSignal((document.querySelector("[data-composer-wrap] .ProseMirror")?.textContent ?? "").trim().length > 0)
  const onDraft = (event: Event) => setTyped(!(event as CustomEvent<boolean>).detail)
  addEventListener("tock:composer-empty", onDraft)
  onCleanup(() => removeEventListener("tock:composer-empty", onDraft))
  const wanted = () => (props.set && !props.working && !typed() && !gone().has(props.set.key) ? props.set : undefined)
  const shown = wanted
  const dismiss = (current: string) => {
    localStorage.setItem(KEY, JSON.stringify([...dismissed(), current].slice(-200)))
    setGone(dismissed())
  }
  // The reserve is part of the first layout: a passive effect lands a frame after the chips paint, so they would sit on
  // top of the last paragraph for one frame and then push it up. t3code writes its composer inset in a layout effect.
  createRenderEffect(
    () => !!shown() || props.working,
    (busy) => void document.querySelector<HTMLElement>("[data-pane=thread]")?.style.setProperty("--followup-reserve", busy ? RESERVE : "0px"),
  )
  onCleanup(() => document.querySelector<HTMLElement>("[data-pane=thread]")?.style.setProperty("--followup-reserve", "0px"))
  return (
    <Show when={shown()} keyed>
      {(set) => (
        <div class="pointer-events-none absolute inset-x-0 bottom-[calc(var(--composer-reserve,112px)+--spacing(2))] z-4 mx-auto flex w-[calc(100%-2.5rem)] max-w-(--chat-content-max-width) flex-wrap items-center gap-1 transition-opacity duration-(--speed-quickTransition) ease-out-quad *:pointer-events-auto in-data-narrow:px-3 [:has([data-timeline-viewport][data-away]:not([data-kept]))_&]:pointer-events-none [:has([data-timeline-viewport][data-away]:not([data-kept]))_&]:opacity-0 [:has([data-timeline-viewport][data-away]:not([data-kept]))_&]:*:pointer-events-none" data-key={set.key}>
          <FollowupRow label="Suggested next steps">
            <For each={set.items} keyed={false}>
              {(item, index) => <FollowupChip index={index} label={item().label} description={item().prompt} icon={<Icon name={followupIcon(item())} variant="duet" class="size-4 text-labelMuted" />} onClick={() => props.onPick(item().prompt)} />}
            </For>
            <IconButton size="icon-sm" label="Dismiss suggestions" class="opacity-0 group-hover/followups:opacity-100 focus-visible:opacity-100" onClick={() => dismiss(set.key)}>
              <Icon class="size-3" name="x" />
            </IconButton>
          </FollowupRow>
        </div>
      )}
    </Show>
  )
}
