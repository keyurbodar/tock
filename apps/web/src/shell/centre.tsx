import { canOfferPush, enablePush } from "../lib/push"
import { Button, Pressable } from "~/components/ui/button"
import { createSignal, For, Show } from "solid-js"
import { Orb } from "~/components/ui/orb"
import { Morph } from "~/components/ui/morph"
import { Dialog, DialogBareContent, DialogTitle } from "~/components/ui/dialog"
import { useNavigate } from "@solidjs/router"
import { groups, markAllRead, notes, readChat, unreadNotes, type Group, type Note, type Tone } from "../state/notes"
import { shortTime } from "../lib/time"
import { Empty } from "../chat/empty"
import { minute } from "../lib/clock"
import { preload } from "../state/app"
import { createAck } from "../lib/ack"

const [open, setOpen] = createSignal(false)
export { open as centreOpen, setOpen as setCentreOpen }

function Card(props: { note: Note; tone: Tone; onOpen: () => void }) {
  return (
    <Pressable class="group/card relative z-[2] flex w-full items-start gap-2.5 rounded-12 bg-surface-raised p-3 text-left transition-[background-color,opacity] hover:bg-surface-pressed" data-read={props.note.read ? "" : undefined} onPointerEnter={() => props.note.chat && preload(props.note.chat)} onClick={() => props.onOpen()}>
      <span class="grid size-7 flex-none place-items-center rounded-rounded data-[tone=done]:bg-success-tint data-[tone=done]:text-success data-[tone=failed]:bg-danger-tint data-[tone=failed]:text-danger data-[tone=needs]:bg-warning-tint data-[tone=needs]:text-warning" data-tone={props.tone}>
        <Orb status={props.tone} />
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5 [&>b]:truncate [&>b]:font-medium [&>b]:text-fg [&>b]:text-sm group-data-read/card:[&>b]:text-fg-muted [&>span]:line-clamp-2 [&>span]:wrap-anywhere [&>span]:text-fg-muted [&>span]:text-sm">
        <b dir="auto">{props.note.title}</b>
        <span dir="auto">{props.note.body}</span>
      </span>
      <i class="whitespace-nowrap text-fg-muted text-xs not-italic tabular-nums">{shortTime(props.note.at, minute())}</i>
    </Pressable>
  )
}

/** One stack per chat: the newest note on top, older ones tucked behind as two under-cards until you click it open. */
function Stack(props: { group: Group; onOpen: (note: Note) => void }) {
  const [expanded, setExpanded] = createSignal(false)
  const more = () => props.group.notes.length > 1
  const pick = (note: Note) => (more() && !expanded() ? setExpanded(true) : props.onOpen(note))
  return (
    <div class="group/stack relative cursor-pointer data-stacked:pb-3" data-chat={props.group.notes[0]?.chat} data-stacked={more() ? "" : undefined} data-open={expanded() ? "" : undefined}>
      <Card note={props.group.notes[0]!} tone={props.group.tone} onOpen={() => pick(props.group.notes[0]!)} />
      <Show when={more()}>
        <div class="grid grid-rows-[0fr] group-data-open/stack:grid-rows-[1fr] [&>div]:min-h-0 [&>div]:overflow-hidden [&_[data-read],&_button]:mt-1.5">
          <div>
            <For each={props.group.notes.slice(1)} keyed={(note) => note.id}>
              {(note) => <Card note={note()} tone={note().tone} onOpen={() => props.onOpen(note())} />}
            </For>
          </div>
        </div>
        <span class="absolute inset-x-2 bottom-1.5 z-[1] h-5 rounded-8 bg-surface-sunken transition-[opacity,translate] duration-(--speed-feedback) ease-out-quint group-data-open/stack:-translate-y-3 group-data-open/stack:opacity-0" />
        <span class="absolute inset-x-4 bottom-0 z-0 h-5 rounded-8 bg-surface-tint transition-[opacity,translate] duration-(--speed-feedback) ease-out-quint group-data-open/stack:-translate-y-3 group-data-open/stack:opacity-0" />
      </Show>
    </div>
  )
}

/**
 * TDS px2 Centre, a focus-trapping dialog the bell opens: it fades in from just behind the rail, Needs you first, then
 * one section per day (Today, Yesterday, the date). Focus moves in and Tab stays in; closing it snaps.
 */
export function Centre() {
  const navigate = useNavigate()
  const [pushed, ackPush] = createAck()
  const [cleared, ackRead] = createAck()
  const go = (note: Note) => {
    setOpen(false)
    if (note.chat) {
      readChat(note.chat)
      navigate(`/t/${note.chat}`)
    }
  }
  const sections = () => groups()
  return (
    <Dialog modal="trap-focus" open={open()} onOpenChange={(next) => setOpen(next)} persistentElements={["[data-bell]"]}>
      <DialogBareContent
        inline
        data-centre=""
        class="absolute inset-y-0 left-0 z-50 flex w-[min(--spacing(95),calc(100vw-var(--spacing(4))))] touch-pan-y flex-col gap-2.5 rounded-r-24 bg-surface-raised px-3.5 py-4.5 shadow-medium outline-none transition-[opacity,translate] duration-(--speed-feedback) ease-out-quint starting:-translate-x-(--spacing(6)) starting:opacity-0"
      >
        <div class="flex items-center justify-between ps-2 pe-1 pb-1">
          <DialogTitle class="font-semibold text-fg text-lg">Notifications</DialogTitle>
          <Show when={canOfferPush()}>
            <Button
              size="xs"
              variant="ghost-muted"
              data-ack={pushed()}
              onClick={(event) => {
                const button = event.currentTarget
                const answer = () => (Notification.permission === "granted" ? ackPush(button, "yes", "Alerts on") : ackPush(button, "no", "Couldn’t turn on alerts"))
                void Promise.resolve(enablePush()).then(answer, answer)
              }}
            >
              <Morph text={pushed() === "yes" ? "Alerts On" : pushed() === "no" ? "Couldn’t Turn On" : "Turn On Alerts"} />
            </Button>
          </Show>
          <Button
            size="xs"
            variant="ghost-muted"
            data-ack={cleared()}
            disabled={unreadNotes() === 0 && !cleared()}
            onClick={(event) => {
              markAllRead()
              ackRead(event.currentTarget, "yes", "All notifications read")
            }}
          >
            <Morph text={cleared() ? "All Read" : "Mark All Read"} />
          </Button>
        </div>
        <div class="flex min-h-0 flex-col gap-2.5 overflow-y-auto overscroll-contain [scrollbar-width:thin]" data-edge-fade="y">
          <Show when={notes.list.length > 0} fallback={<Empty art="quiet" small />}>
            <Show when={sections().needs.length === 0 && unreadNotes() === 0}>
              <div>
                <Empty art="inbox" small />
              </div>
            </Show>
            <Show when={sections().needs.length > 0}>
              <div class="px-2 pt-1.5 text-fg-muted text-xs">Needs you</div>
              <For each={sections().needs} keyed={(group) => group.key}>
                {(group) => <Stack group={group()} onOpen={go} />}
              </For>
            </Show>
            <For each={sections().days} keyed={(day) => day.label}>
              {(day) => (
                <>
                  <div class="px-2 pt-1.5 text-fg-muted text-xs">{day().label}</div>
                  <For each={day().groups} keyed={(group) => group.key}>
                    {(group) => <Stack group={group()} onOpen={go} />}
                  </For>
                </>
              )}
            </For>
          </Show>
        </div>
      </DialogBareContent>
    </Dialog>
  )
}
