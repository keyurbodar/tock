import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, For, omit, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { Toolbar } from "~/components/ui/toolbar"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { Button, buttonClass } from "~/components/ui/button"
import { createMenuController, Menu, MenuItem, MenuPopup } from "~/components/ui/menu"
import { createPopoverController, Popover, PopoverContent } from "~/components/ui/popover"
import { createTooltipController, Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { lazyModule } from "~/lib/lazy"
import { cn } from "~/lib/utils"
import { BURST_PARTICLES, QUICK_EMOJIS, type ReactionEntry } from "./reactions"

const [pickerMod, setPickerMod] = createSignal<typeof import("./EmojiPickerPopover")>()
const loadPicker = lazyModule(() => import("./EmojiPickerPopover").then((mod) => void setPickerMod(() => mod)))

/** Inline SVG smiley face matching Muse's React trigger icon. */
function SmileIcon(props: { class?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={props.class ?? "size-4"} aria-hidden="true">
      <circle cx="12" cy="12" r="9.25" />
      <path d="M8.5 14.25c.9 1.35 2.15 2 3.5 2s2.6-.65 3.5-2" />
      <circle cx="9.25" cy="9.75" r="0.85" fill="currentColor" stroke="none" />
      <circle cx="14.75" cy="9.75" r="0.85" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** How a bubble arrives: a send pops up from the composer's side, a reply from its own. */
export type BubblePop = "send" | "receive"

/**
 * The arrival pops, on the element that carries data-pop. They are transitions from a @starting-style, which applies
 * only as an element is first drawn (inserted, or shown after display: none): transform and opacity alone, so the pop
 * is composited and moves no layout, and nothing replays it once data-pop is gone. A shell holding still, which stops
 * every transition, skips it; reduced motion keeps the fade and drops the travel.
 */
export const BUBBLE_POP =
  "data-pop:transition-[transform,opacity] data-pop:duration-base data-[pop=send]:origin-bottom-right data-[pop=send]:ease-overshoot data-[pop=send]:starting:opacity-0 data-[pop=send]:starting:[transform:translate3d(0,8px,0)_scale(0.94)] rtl:data-[pop=send]:origin-bottom-left data-[pop=receive]:origin-bottom-left data-[pop=receive]:ease-out data-[pop=receive]:starting:opacity-0 data-[pop=receive]:starting:[transform:translate3d(0,6px,0)_scale(0.97)] rtl:data-[pop=receive]:origin-bottom-right motion-reduce:data-pop:starting:[transform:none]"

/**
 * A transcript message row with Muse-style inline hover actions beside the bubble
 * (to the right of an agent bubble, to the left of a user bubble) and optional
 * reaction badge overlapping the bubble's outer bottom corner with particle burst.
 *
 * An agent row has one shape from its first token to its settled reply: its content column, then the slot its actions
 * take. `stacked` (a reply with visuals) only changes classes, and the slot is there before the actions are, so neither
 * a visual opening mid-reply nor the reply committing tears a bubble down or moves a line.
 */
export function MessageRow(props: {
  side: "me" | "agent"
  rail?: JSX.Element
  /** Keeps the actions' slot in the row while they are not shown yet (a reply still streaming). */
  railSlot?: boolean
  reaction?: ReactionEntry
  onClearReaction?: () => void
  bubble?: boolean
  /** An agent row whose content is full width (bubbles and visuals in a column), with its actions under it. */
  stacked?: boolean
  open?: boolean
  /** A send's pop, on your message's own column. A reply's pop is on its bubble (transcript.tsx), which is what appears. */
  pop?: BubblePop
  onPopEnd?: () => void
  children: JSX.Element
  class?: string
}) {
  const isBubble = () => props.bubble !== false
  const agent = () => props.side === "agent"
  const [burstSeq, setBurstSeq] = createSignal(0)
  // Only a reaction made while this row is mounted pops and bursts; a remount shows the badge as it stands.
  let mounted = false
  createEffect(
    () => props.reaction?.seq ?? 0,
    (seq) => {
      if (mounted && seq > 0) setBurstSeq(seq)
      mounted = true
    },
  )

  // The rail shows within the feedback speed and hides at once.
  const hoverClass = () =>
    props.open
      ? "opacity-100"
      : agent()
        ? "opacity-0 duration-(--tock-dur-instant) pointer-coarse:opacity-100 focus-within:opacity-100 focus-within:duration-snap group-hover/assistant:opacity-100 group-hover/assistant:duration-snap"
        : "opacity-0 duration-(--tock-dur-instant) pointer-coarse:opacity-100 focus-within:opacity-100 focus-within:duration-snap group-hover:opacity-100 group-hover:duration-snap"

  const badge = () => (
    <Show when={props.reaction}>
      {(entry) => (
        <button
          type="button"
          aria-label={`Remove ${entry().emoji} reaction`}
          onClick={() => props.onClearReaction?.()}
          class={cn("tk-react-badge", agent() ? "right-2" : "left-2")}
          data-new={burstSeq() === entry().seq && entry().seq > 0 ? "" : undefined}
        >
          <span>{entry().emoji}</span>
          <Show when={burstSeq() === entry().seq && entry().seq > 0}>
            <span class="tk-react-burst" aria-hidden="true">
              <For each={BURST_PARTICLES}>
                {(p) => (
                  <i
                    style={{
                      "--dx": p.dx,
                      "--dy": p.dy,
                      "--tk-particle": p.color,
                    }}
                  />
                )}
              </For>
            </span>
          </Show>
        </button>
      )}
    </Show>
  )
  // The pop's own end, not one that bubbled up from a child, takes the attribute off: the bubble is then plain again.
  const popEnd = (event: TransitionEvent) => {
    if (event.target === event.currentTarget) props.onPopEnd?.()
  }
  const bubbleColumn = "relative flex w-fit min-w-0 max-w-[max(calc(100%-clamp(7.5rem,37.5%-2.25rem,15rem)),12rem)] flex-col in-data-narrow:max-w-full"

  return (
    <Show
      when={agent()}
      fallback={
        <div
          class={cn(
            isBubble() ? "group @container flex w-full items-center justify-end gap-sm in-data-narrow:flex-col in-data-narrow:items-end" : "group @container flex min-w-0 max-w-full flex-col items-end gap-1",
            isBubble() && props.reaction && "pb-4",
            props.class,
          )}
          data-side="me"
        >
          <Show when={isBubble() && props.rail}>
            <div data-motion="" class={cn("relative flex shrink-0 items-center transition-opacity ease-out in-data-narrow:order-last", hoverClass())}>
              {props.rail}
            </div>
          </Show>
          <div class={cn(isBubble() ? cn(bubbleColumn, "items-end") : "relative min-w-0 max-w-full", BUBBLE_POP)} data-pop={props.pop} onTransitionEnd={popEnd} onTransitionCancel={popEnd}>
            {props.children}
            {badge()}
          </div>
          <Show when={!isBubble() && props.rail}>
            <div data-motion="" class={cn("mt-1 flex items-center gap-1 px-1 text-caption tabular-nums transition-opacity ease-out", hoverClass())}>
              {props.rail}
            </div>
          </Show>
        </div>
      }
    >
      <div
        class={cn(
          "group/assistant flex w-full min-w-0",
          props.stacked ? "flex-col items-stretch" : "items-center justify-start gap-sm in-data-narrow:flex-col in-data-narrow:items-start",
          !props.stacked && props.reaction && "pb-4",
          props.class,
        )}
        data-side="agent"
      >
        <div class={props.stacked ? "relative flex min-w-0 max-w-full flex-col" : cn(bubbleColumn, "items-start")}>
          {props.children}
          {badge()}
        </div>
        <Show when={props.railSlot ?? props.rail !== undefined}>
          <div
            data-motion=""
            class={cn("relative flex shrink-0 items-center transition-opacity ease-out", props.stacked ? "mt-1 min-h-7 gap-1 px-1 text-caption tabular-nums" : "in-data-narrow:min-h-7", hoverClass())}
          >
            {props.rail}
          </div>
        </Show>
      </div>
    </Show>
  )
}

/** What one message's actions act on. The shared popups read it while they are open for that message. */
interface MessageActionsTarget {
  readonly side: "me" | "agent"
  readonly time?: string
  readonly datetime?: string
  readonly selectedEmoji?: string
  readonly onReact?: (emoji: string) => void
  readonly onCopy?: () => string | Promise<string>
  readonly onOpenChange?: (open: boolean) => void
}

/**
 * One reaction popover, one "More" menu and one tooltip for every message in the app. A message's action bar is three
 * plain buttons that point these at themselves on a press, so a chat of a hundred messages mounts three popups, not
 * three hundred, and a chat switch builds none.
 */
const reactPopover = createPopoverController()
const moreMenu = createMenuController()
const actionTip = createTooltipController()
const [actionsTarget, setActionsTarget] = createSignal<MessageActionsTarget>()
const [tipLabel, setTipLabel] = createSignal("")
/** Read by handlers in the same tick they are written, so they are plain values beside the signals. */
const shared = { target: undefined as MessageActionsTarget | undefined, anchor: undefined as Element | undefined, react: false, more: false, pressedOpen: false, tipTimer: 0, tipOpen: false, tipClosedAt: -Infinity }
/** How long the pointer rests on an action before its name shows; once one has shown, the next shows at once. */
const TIP_REST_MS = 500
const TIP_WARM_MS = 400

const notifyActionsOpen = () => shared.target?.onOpenChange?.(shared.react || shared.more)

function openMessageActions(kind: "react" | "more", anchor: Element, target: MessageActionsTarget) {
  // The press that opened this click already dismissed the popup it sat on: a second press on its own trigger closes it.
  if (shared.pressedOpen) return
  if (shared.target !== target) shared.target?.onOpenChange?.(false)
  shared.target = target
  shared.anchor = anchor
  setActionsTarget(target)
  hideActionTip()
  void (kind === "react" ? reactPopover : moreMenu).open({ anchor })
}

function showActionTip(anchor: Element, label: string, rest: boolean) {
  clearTimeout(shared.tipTimer)
  const show = () => {
    setTipLabel(label)
    shared.tipOpen = true
    void actionTip.open({ anchor })
  }
  if (rest && !shared.tipOpen && performance.now() - shared.tipClosedAt > TIP_WARM_MS) shared.tipTimer = window.setTimeout(show, TIP_REST_MS)
  else show()
}

function hideActionTip() {
  clearTimeout(shared.tipTimer)
  if (!shared.tipOpen) return
  shared.tipOpen = false
  shared.tipClosedAt = performance.now()
  void actionTip.close()
}

/** Mounted once (thread.tsx): the popups every message's action bar opens. */
export function MessageActionsHost() {
  const [gridOpen, setGridOpen] = createSignal(false)
  const { copied, copy } = createCopy({
    timeout: 1200,
    target: {
      target: "the message",
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: "Couldn’t copy the message.",
    },
  })
  const pickEmoji = (emoji: string) => {
    if (matchMedia("(pointer: coarse)").matches) navigator.vibrate?.(8)
    shared.target?.onReact?.(emoji)
    void reactPopover.close()
  }
  return (
    <>
      {/* The reaction picker: the quick row as a toolbar, and the full grid under it, in a popover ui-sdk measures and flips. */}
      <Popover
        controller={reactPopover}
        onOpenChange={(open: boolean) => {
          shared.react = open
          if (!open) setGridOpen(false)
          notifyActionsOpen()
        }}
      >
        <PopoverContent side="top" align={actionsTarget()?.side === "me" ? "end" : "start"} sideOffset={6} padding="none">
          <div class="flex flex-col gap-1.5 p-1">
            <Toolbar aria-label="Quick reactions" class="flex items-center gap-0.5 px-0.5">
              <For each={QUICK_EMOJIS}>
                {(emoji) => (
                  <button
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={() => pickEmoji(emoji)}
                    class={cn(
                      "flex size-8 items-center justify-center rounded-full text-title leading-none text-primary transition-[scale,background-color] duration-snap ease-out hover:bg-fill-ghost-hover active:scale-(--tock-scale-press)",
                      actionsTarget()?.selectedEmoji === emoji && "bg-fill-ghost-selected",
                    )}
                  >
                    {emoji}
                  </button>
                )}
              </For>
              <button
                type="button"
                aria-label="More emojis"
                aria-expanded={gridOpen() ? "true" : "false"}
                onClick={() => {
                  void loadPicker()
                  setGridOpen((open) => !open)
                }}
                class="flex size-8 items-center justify-center rounded-full text-secondary transition-[scale,background-color,color] duration-snap ease-out hover:bg-fill-ghost-hover hover:text-primary active:scale-(--tock-scale-press)"
              >
                <Icon name="plus" class="size-4" />
              </button>
            </Toolbar>
            <Show when={gridOpen() && pickerMod()}>
              {(mod) => <Dynamic component={mod().EmojiPickerGrid} selected={actionsTarget()?.selectedEmoji} onSelect={pickEmoji} />}
            </Show>
          </div>
        </PopoverContent>
      </Popover>
      <Menu
        controller={moreMenu}
        onOpenChange={(open: boolean) => {
          shared.more = open
          notifyActionsOpen()
        }}
      >
        <MenuPopup width="content" align={actionsTarget()?.side === "me" ? "end" : "start"}>
          <Show when={actionsTarget()?.onCopy}>
            <MenuItem
              closeOnSelect={false}
              onClick={() => {
                const read = shared.target?.onCopy
                if (read) void Promise.resolve(read()).then((text) => copy(text))
              }}
            >
              <Show when={copied()} fallback={<Icon name="copy" class="size-3.5" />}>
                <Icon name="check" class="size-3.5 transition-[scale,opacity] duration-snap ease-out starting:scale-50 starting:opacity-0" />
              </Show>
              <span>{copied() ? "Copied" : "Copy message"}</span>
            </MenuItem>
          </Show>
          <Show when={actionsTarget()?.time}>
            <div class="px-2 py-1 text-2xs tabular-nums text-secondary">
              <time datetime={actionsTarget()?.datetime}>{actionsTarget()?.time}</time>
            </div>
          </Show>
        </MenuPopup>
      </Menu>
      <Tooltip controller={actionTip} closeOnPress={false}>
        <TooltipPopup side="bottom">{tipLabel()}</TooltipPopup>
      </Tooltip>
    </>
  )
}

/** One of a message's action buttons: a plain button that opens a shared popup, named by the shared tooltip. */
function SharedActionButton(props: { label: string; popup?: "dialog" | "menu"; onPress: (anchor: HTMLButtonElement) => void; children: JSX.Element }) {
  return (
    <button
      type="button"
      data-slot="button"
      aria-label={props.label}
      aria-haspopup={props.popup}
      class={buttonClass("ghost-muted", "xs", ACTION_BUTTON)}
      onPointerEnter={(event) => event.pointerType !== "touch" && showActionTip(event.currentTarget, props.label, true)}
      onPointerLeave={hideActionTip}
      onFocus={(event) => event.currentTarget.matches(":focus-visible") && showActionTip(event.currentTarget, props.label, false)}
      onBlur={hideActionTip}
      onPointerDown={(event) => {
        hideActionTip()
        shared.pressedOpen = (shared.react || shared.more) && shared.anchor === event.currentTarget
      }}
      onClick={(event) => {
        props.onPress(event.currentTarget)
        shared.pressedOpen = false
      }}
    >
      {props.children}
    </button>
  )
}

/** Muse-style inline hover action bar: React (quick emojis + full grid), Reply, More menu (Copy + time). */
export function MuseActionBar(props: {
  side: "me" | "agent"
  time?: string
  datetime?: string
  status?: string
  selectedEmoji?: string
  onReact?: (emoji: string) => void
  onReply?: () => void
  onCopy?: () => string | Promise<string>
  onOpenChange?: (open: boolean) => void
}) {
  const target: MessageActionsTarget = {
    get side() {
      return props.side
    },
    get time() {
      return props.time
    },
    get datetime() {
      return props.datetime
    },
    get selectedEmoji() {
      return props.selectedEmoji
    },
    get onReact() {
      return props.onReact
    },
    get onCopy() {
      return props.onCopy
    },
    get onOpenChange() {
      return props.onOpenChange
    },
  }
  // A toolbar's arrow keys, without a controller per message.
  const onKeyDown = (event: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    event.preventDefault()
    buttons[(at + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length]?.focus()
  }
  const reactButton = () => (
    <Show when={props.onReact}>
      <SharedActionButton label="React" popup="dialog" onPress={(anchor) => openMessageActions("react", anchor, target)}>
        <SmileIcon class="size-4" />
      </SharedActionButton>
    </Show>
  )
  const replyButton = () => (
    <Show when={props.onReply}>
      <SharedActionButton label="Reply" onPress={() => props.onReply?.()}>
        <Icon name="arrow-bend-up-left" class="!size-4" />
      </SharedActionButton>
    </Show>
  )
  const moreButton = () => (
    <Show when={props.onCopy || props.time}>
      <SharedActionButton label="More" popup="menu" onPress={(anchor) => openMessageActions("more", anchor, target)}>
        <Icon name="dots-three" class="!size-4" />
      </SharedActionButton>
    </Show>
  )

  return (
    <div role="toolbar" aria-label="Message actions" class="flex items-center gap-0.5 text-caption tabular-nums text-secondary" onKeyDown={onKeyDown}>
      <Show when={props.status && props.status !== "completed"}>
        <AssistantStatusBadge status={props.status!} />
      </Show>
      {props.side === "me" ? (
        <>
          {moreButton()}
          {replyButton()}
          {reactButton()}
        </>
      ) : (
        <>
          {reactButton()}
          {replyButton()}
          {moreButton()}
        </>
      )}
    </div>
  )
}

/** The rail itself, kept for standalone meta rows (AssistantMetaTimelineRow). */
export function MessageRail(props: { time?: string; datetime?: string; class?: string; children: JSX.Element }) {
  return (
    <Toolbar aria-label="Message actions" class={cn("flex items-center gap-1 text-caption tabular-nums", props.class)}>
      {props.children}
      <Show when={props.time}>
        <time class="ms-1 text-secondary text-caption tabular-nums" datetime={props.datetime}>
          {props.time}
        </time>
      </Show>
    </Toolbar>
  )
}

/** Your message's bubble: opencode rose surface, grouped corners, and tail on the last bubble of a group. */
export function UserBubble(
  props: JSX.HTMLAttributes<HTMLDivElement> & {
    class?: string
    groupedWithPrev?: boolean
    groupedWithNext?: boolean
  },
) {
  return (
      <div
        {...omit(props, "class", "groupedWithPrev", "groupedWithNext", "children")}
        dir="auto"
        data-user-message-bubble=""
        data-tail={!props.groupedWithNext ? "true" : undefined}
        data-group-prev={props.groupedWithPrev ? "true" : undefined}
        data-group-next={props.groupedWithNext ? "true" : undefined}
        class={cn("tk-bubble-me min-w-0 max-w-full", props.class)}
      >
        {props.children}
      </div>
  )
}

/** The agent's reply bubble: opencode layer-01 surface, borderless, grouped corners. */
export function AgentBubble(
  props: JSX.HTMLAttributes<HTMLDivElement> & {
    class?: string
    groupedWithPrev?: boolean
    groupedWithNext?: boolean
  },
) {
  return (
    <div
      {...omit(props, "class", "groupedWithPrev", "groupedWithNext", "children")}
      dir="auto"
      data-agent-message-bubble=""
      data-group-prev={props.groupedWithPrev ? "true" : undefined}
      data-group-next={props.groupedWithNext ? "true" : undefined}
      class={cn("tk-bubble-agent min-w-0 max-w-full", props.class)}
    >
      {props.children}
    </div>
  )
}

/** A centred stamp or divider row: time stamps, "N new" with hairlines on each side. */
export function Stamp(props: { tone?: "new" | "passed"; children: JSX.Element }) {
  return (
    <div role="separator" class={cn("flex h-7 items-center justify-center gap-3 text-2xs font-medium text-muted", props.tone === "new" && "text-accent before:h-px before:flex-1 before:bg-accent-layer after:h-px after:flex-1 after:bg-accent-layer")}>
      {props.children}
    </div>
  )
}

/** An update line under a turn ("Stopped", "Sends when you're back online"): 12px, muted, on the message's side. */
export function UpdateRow(props: { side?: "me" | "agent"; children: JSX.Element }) {
  return <span class={cn("text-caption text-secondary", props.side === "me" ? "self-end" : "self-start")}>{props.children}</span>
}

const ACTION_BUTTON = "!size-7 !px-0 rounded-full text-secondary hover:bg-fill-ghost-hover hover:text-primary"

function ActionButton(props: { label: string; disabled?: boolean; onClick: () => void; children: JSX.Element }) {
  return (
    <Tooltip closeOnPress={false}>
      <TooltipTrigger
        aria-label={props.label}
        disabled={props.disabled}
        render={(trigger) => <Button {...(trigger as object)} type="button" size="xs" variant="ghost-muted" class={ACTION_BUTTON} />}
        onClick={() => props.onClick()}
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  )
}

export function MessageCopyButton(props: { text: () => string | Promise<string>; label?: string }) {
  const { copied, copy } = createCopy({ timeout: 1000, target: { target: "the message", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the message." } })
  return (
    <ActionButton label={props.label ?? "Copy message"} onClick={() => void (copied() || Promise.resolve(props.text()).then(copy))}>
      <Show when={copied()} fallback={<Icon name="copy" class="!size-3" />}>
        <Icon name="check" class="!size-3 text-accent transition-[scale,opacity] duration-snap ease-out starting:scale-50 starting:opacity-0" />
      </Show>
    </ActionButton>
  )
}

export function ReplyButton(props: { onReply: () => void }) {
  return (
    <ActionButton label="Reply to this response" onClick={() => props.onReply()}>
      <Icon name="arrow-bend-up-left" class="!size-3" />
    </ActionButton>
  )
}

const STATUS_TEXT: Readonly<Record<string, string>> = { interrupted: "Stopped", failed: "Failed" }

export function AssistantStatusBadge(props: { status: string }) {
  return (
    <span data-assistant-status={props.status} class="rounded-full bg-fill-control px-1.5 py-0.5 text-3xs font-medium text-secondary">
      {STATUS_TEXT[props.status] ?? props.status}
    </span>
  )
}
