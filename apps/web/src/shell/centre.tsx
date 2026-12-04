import { canOfferPush, enablePush } from "../lib/push"
import { Button, Pressable } from "~/components/ui/button"
import { createSignal, For, onCleanup, Show } from "solid-js"
import { Orb } from "~/components/ui/orb"
import { useNavigate } from "@solidjs/router"
import { groups, markAllRead, notes, readChat, unreadNotes, type Group, type Note, type Tone } from "../state/notes"
import { shortTime } from "../lib/time"
import { Empty } from "../chat/empty"
import { minute } from "../lib/clock"
import { preload } from "../state/app"
import { createAck } from "../lib/ack"

const [open, setOpen] = createSignal(false)
export { open as centreOpen, setOpen as setCentreOpen }

function Card(props: { note: Note; tone: Tone; index: number; onOpen: () => void }) {
  return (
    <Pressable class="relative z-[2] flex w-full items-start gap-2.5 rounded-12 bg-conversationCardBg p-3 text-left transition-[background-color,opacity] delay-[calc(var(--i)*var(--speed-quickTransition)/3)] hover:bg-bgFocus starting:-translate-y-1.5 starting:opacity-0 data-read:opacity-55" data-read={props.note.read ? "" : undefined} style={{ "--i": props.index }} onPointerEnter={() => props.note.chat && void preload(props.note.chat)} onClick={() => props.onOpen()}>
      <span class="grid size-7 flex-none place-items-center rounded-rounded data-[tone=done]:bg-greenBase/15 data-[tone=done]:text-greenText data-[tone=failed]:bg-redBg/15 data-[tone=failed]:text-redText data-[tone=needs]:bg-yellowBase/15 data-[tone=needs]:text-yellowText" data-tone={props.tone}>
        <Orb status={props.tone} />
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5 [&>b]:truncate [&>b]:font-medium [&>b]:text-labelBase [&>b]:text-small [&>span]:text-labelMuted [&>span]:text-small">
        <b dir="auto">{props.note.title}</b>
        <span dir="auto">{props.note.body}</span>
      </span>
      <i class="whitespace-nowrap text-labelMuted text-mini not-italic tabular-nums">{shortTime(props.note.at, minute())}</i>
    </Pressable>
  )
}

/** One stack per chat: the newest note on top, older ones tucked behind as two under-cards until you click it open. */
function Stack(props: { group: Group; start: number; onOpen: (note: Note) => void }) {
  const [expanded, setExpanded] = createSignal(false)
  const more = () => props.group.notes.length > 1
  const pick = (note: Note) => (more() && !expanded() ? setExpanded(true) : props.onOpen(note))
  return (
    <div class="group/stack relative cursor-pointer data-stacked:pb-3" data-chat={props.group.notes[0]?.chat} data-stacked={more() ? "" : undefined} data-open={expanded() ? "" : undefined}>
      <Card note={props.group.notes[0]!} tone={props.group.tone} index={props.start} onOpen={() => pick(props.group.notes[0]!)} />
      <Show when={more()}>
        <div class="grid grid-rows-[0fr] transition-[grid-template-rows] duration-(--speed-regularTransition) ease-out-quint group-data-open/stack:grid-rows-[1fr] [&>div]:min-h-0 [&>div]:overflow-hidden [&_[data-read],&_button]:mt-1.5">
          <div>
            <For each={props.group.notes.slice(1)} keyed={(note) => note.id}>
              {(note, index) => <Card note={note()} tone={note().tone} index={props.start + index() + 1} onOpen={() => props.onOpen(note())} />}
            </For>
          </div>
        </div>
        <span class="absolute inset-x-2 bottom-1.5 z-[1] h-5 rounded-8 bg-bgShade transition-[opacity,translate] duration-(--speed-regularTransition) ease-out-quint group-data-open/stack:-translate-y-3 group-data-open/stack:opacity-0" />
        <span class="absolute inset-x-4 bottom-0 z-0 h-5 rounded-8 bg-bgShade/60 transition-[opacity,translate] duration-(--speed-regularTransition) ease-out-quint group-data-open/stack:-translate-y-3 group-data-open/stack:opacity-0" />
      </Show>
    </div>
  )
}

/** TDS px2 Centre: slides out from behind the rail, Needs you first, then one section per day (Today, Yesterday, the date). */
export function Centre() {
  const navigate = useNavigate()
  const [pushed, ackPush] = createAck()
  const [cleared, ackRead] = createAck()
  let panel!: HTMLElement
  const bind = (el: HTMLElement) => (panel = el)
  const go = (note: Note) => {
    setOpen(false)
    if (note.chat) {
      readChat(note.chat)
      navigate(`/t/${note.chat}`)
    }
  }
  const onKey = (event: KeyboardEvent) => event.key === "Escape" && open() && setOpen(false)
  const onPointer = (event: PointerEvent) => {
    if (open() && event.target instanceof Element && !panel.contains(event.target) && !event.target.closest("[data-bell]")) setOpen(false)
  }
  addEventListener("keydown", onKey)
  addEventListener("pointerdown", onPointer, true)
  onCleanup(() => {
    removeEventListener("keydown", onKey)
    removeEventListener("pointerdown", onPointer, true)
  })
  const sections = () => groups()
  const offset = (list: readonly Group[], at: number) => list.slice(0, at).reduce((sum, group) => sum + group.notes.length, 0)
  return (
    <aside ref={bind} data-centre="" data-motion="" class="invisible absolute inset-y-0 left-0 z-50 flex w-95 touch-pan-y flex-col gap-2.5 rounded-r-24 border-r bg-conversationCardBg px-3.5 py-4.5 shadow-medium -translate-x-[calc(100%+--spacing(6))] opacity-0 transition-[opacity,translate,visibility] duration-(--speed-regularTransition) ease-in-out-quad data-open:visible data-open:translate-x-0 data-open:opacity-100" data-open={open() ? "" : undefined} aria-label="Notifications" aria-hidden={open() ? undefined : "true"} inert={!open()}>
      <div class="flex items-center justify-between ps-2 pe-1 pb-1 [&>b]:font-semibold [&>b]:text-labelBase [&>b]:text-large">
        <b>Notifications</b>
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
            {pushed() === "yes" ? "Alerts On" : pushed() === "no" ? "Couldn’t Turn On" : "Turn On Alerts"}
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
          {cleared() ? "All Read" : "Mark All Read"}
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
            <div class="px-2 pt-1.5 text-labelMuted text-mini">Needs you</div>
            <For each={sections().needs} keyed={(group) => group.key}>
              {(group, index) => <Stack group={group()} start={offset(sections().needs, index())} onOpen={go} />}
            </For>
          </Show>
          <For each={sections().days} keyed={(day) => day.label}>
            {(day) => (
              <>
                <div class="px-2 pt-1.5 text-labelMuted text-mini">{day().label}</div>
                <For each={day().groups} keyed={(group) => group.key}>
                  {(group, index) => <Stack group={group()} start={offset(day().groups, index())} onOpen={go} />}
                </For>
              </>
            )}
          </For>
        </Show>
      </div>
    </aside>
  )
}
