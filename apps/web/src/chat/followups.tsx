import { createRenderEffect, createSignal, flush, For, onCleanup, onSettled, Show, untrack } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { IconButton } from "~/components/ui/button"
import { FollowupChip, FollowupRow } from "~/components/chat/followups"
import { behavior } from "~/lib/behavior"
import { speed } from "~/lib/motion"
import { cn } from "~/lib/utils"
import { followupIcon } from "./followup-icons"
import { composerReserve, setFollowupReserve } from "./reserve"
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
/** The room one row of chips holds above the composer before the row has been measured. */
const ONE_ROW = "calc(var(--spacing) * 7 + var(--spacing) * 3)"
/** Sets whose row has already entered: a chat switch or a cleared draft shows them again without replaying the entrance. */
const entered = new Set<string>()
/** Chats seen working while open: only a reply that finishes in front of you brings its row in; one you arrive at is just there. */
const watched = new Set<string>()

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
  const shown = () => (props.set && !props.working && !typed() && !gone().has(props.set.key) ? props.set : undefined)
  const dismiss = (current: string) => {
    const next = [...dismissed(), current].slice(-200)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {}
    setGone(new Set(next))
  }
  /** The row's measured height: wrapped chips reserve their real height, so they never cover the last line. */
  // Keyed to the set it measured, so a new set starts from 0 with no reset to write.
  const [measured, setMeasured] = createSignal<{ key: string | undefined; height: number }>({ key: undefined, height: 0 })
  const height = () => (measured().key === props.set?.key ? measured().height : 0)
  const measure = new ResizeObserver(([entry]) => setMeasured({ key: props.set?.key, height: Math.ceil(entry!.borderBoxSize[0]!.blockSize) }))
  onCleanup(() => measure.disconnect())
  // The reserve is part of the first layout: a passive effect lands a frame after the chips paint, so they would sit on
  // top of the last paragraph for one frame and then push it up. t3code writes its composer inset in a layout effect.
  // Room is held only for a row that is shown: holding a row's worth through every working turn moved the transcript
  // when the turn began and again when it ended without suggestions.
  createRenderEffect(
    () => (shown() ? height() : -1),
    (rowHeight) => {
      const scroller = document.querySelector<HTMLElement>("[data-timeline-viewport]:not([data-kept])")
      const pinned = !!scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= behavior.columnBottomPx
      setFollowupReserve(rowHeight < 0 ? "0px" : rowHeight === 0 ? ONE_ROW : `calc(${rowHeight}px + var(--spacing) * 3)`)
      if (pinned) {
        flush()
        scroller.scrollTop = scroller.scrollHeight
      }
    },
  )
  onCleanup(() => setFollowupReserve("0px"))
  createRenderEffect(
    () => (props.working ? props.chat : undefined),
    (chat) => void (chat && watched.add(chat)),
  )
  return (
    <Show when={shown()} keyed>
      {(set) => {
        const fresh = !entered.has(set.key) && untrack(() => watched.has(props.chat))
        entered.add(set.key)
        // A fresh row lands just after the reply's last words and takes no clicks until it has.
        const [waiting, setWaiting] = createSignal(fresh)
        if (fresh) {
          const timer = setTimeout(() => setWaiting(false), speed("sheet"))
          onCleanup(() => clearTimeout(timer))
        }
        let row!: HTMLDivElement
        onSettled(() => {
          measure.observe(row)
          return () => measure.unobserve(row)
        })
        return (
          <div
            ref={row}
            data-key={set.key}
            data-fresh={fresh ? "" : undefined}
            style={{ "--composer-reserve": composerReserve() }}
            class={cn(
              "pointer-events-none absolute inset-x-0 bottom-[calc(var(--composer-reserve)+--spacing(2))] z-4 mx-auto flex w-[calc(100%-2.5rem)] max-w-(--chat-content-max-width) flex-wrap items-center gap-1 transition-[opacity,translate] duration-snap ease-out *:pointer-events-auto in-data-narrow:px-3 data-fresh:starting:translate-y-1 data-fresh:starting:opacity-0 [:has([data-timeline-viewport][data-away]:not([data-kept]))_&]:pointer-events-none [:has([data-timeline-viewport][data-away]:not([data-kept]))_&]:opacity-0 [:has([data-timeline-viewport][data-away]:not([data-kept]))_&]:*:pointer-events-none",
              waiting() && "[transition-delay:var(--cds-dur-sheet)] *:pointer-events-none",
            )}
          >
            <FollowupRow label="Suggested next steps">
              <For each={set.items} keyed={false}>
                {(item) => <FollowupChip label={item().label} description={item().prompt} icon={<Icon name={followupIcon(item())} variant="duet" class="size-4 text-secondary" />} onClick={() => props.onPick(item().prompt)} />}
              </For>
              <IconButton size="icon-sm" label="Dismiss suggestions" class="opacity-0 transition-[background-color,scale,opacity] duration-(--tock-dur-instant) group-hover/followups:opacity-100 group-hover/followups:duration-snap focus-visible:opacity-100 pointer-coarse:opacity-100" onClick={() => dismiss(set.key)}>
                <Icon class="size-3" name="x" />
              </IconButton>
            </FollowupRow>
          </div>
        )
      }}
    </Show>
  )
}
