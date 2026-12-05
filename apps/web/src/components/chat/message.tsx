import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, For, omit, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { Toolbar } from "@ui-sdk/solid/toolbar"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { Button, buttonClass } from "~/components/ui/button"
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu"
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover"
import { Tooltip, TooltipLabel, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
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

/**
 * A transcript message row with Muse-style inline hover actions beside the bubble
 * (to the right of an agent bubble, to the left of a user bubble) and optional
 * reaction badge overlapping the bubble's outer bottom corner with particle burst.
 */
export function MessageRow(props: {
  side: "me" | "agent"
  rail?: JSX.Element
  reaction?: ReactionEntry
  onClearReaction?: () => void
  bubble?: boolean
  open?: boolean
  children: JSX.Element
  class?: string
}) {
  const isBubble = () => props.bubble !== false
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
      : props.side === "agent"
        ? "opacity-0 duration-(--speed-instant) pointer-coarse:opacity-100 focus-within:opacity-100 focus-within:duration-(--speed-feedback) group-hover/assistant:opacity-100 group-hover/assistant:duration-(--speed-feedback)"
        : "opacity-0 duration-(--speed-instant) pointer-coarse:opacity-100 focus-within:opacity-100 focus-within:duration-(--speed-feedback) group-hover:opacity-100 group-hover:duration-(--speed-feedback)"

  const badge = () => (
    <Show when={props.reaction}>
      {(entry) => (
        <button
          type="button"
          aria-label={`Remove ${entry().emoji} reaction`}
          onClick={() => props.onClearReaction?.()}
          class={cn("tk-react-badge", props.side === "agent" ? "right-2" : "left-2")}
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

  return (
    <Show
      when={isBubble()}
      fallback={
        <div class={cn(props.side === "me" ? "group @container flex flex-col items-end gap-1" : "group/assistant flex min-w-0 flex-col items-stretch", props.class)} data-side={props.side}>
          <div class="relative min-w-0">
            {props.children}
            {badge()}
          </div>
          <Show when={props.rail}>
            <div data-motion="" class={cn("mt-1 flex items-center gap-1 px-1 text-xs tabular-nums transition-opacity ease-out-quint", hoverClass())}>
              {props.rail}
            </div>
          </Show>
        </div>
      }
    >
      <div
        class={cn(
          props.side === "me"
            ? "group @container flex w-full items-center justify-end gap-1.5 pb-1.5 in-data-narrow:flex-col in-data-narrow:items-end"
            : "group/assistant flex w-full min-w-0 items-center justify-start gap-1.5 pb-1.5 in-data-narrow:flex-col in-data-narrow:items-start",
          props.reaction && "pb-4",
          props.class,
        )}
        data-side={props.side}
      >
        <Show when={props.side === "me" && props.rail}>
          <div data-motion="" class={cn("relative flex shrink-0 items-center transition-opacity ease-out-quint in-data-narrow:order-last", hoverClass())}>
            {props.rail}
          </div>
        </Show>
        <div class={cn("relative flex w-fit min-w-0 flex-col in-data-narrow:max-w-full", props.side === "me" ? "max-w-[72%] items-end" : "max-w-[80%] items-start")}>
          {props.children}
          {badge()}
        </div>
        <Show when={props.side === "agent" && props.rail}>
          <div data-motion="" class={cn("relative flex shrink-0 items-center transition-opacity ease-out-quint", hoverClass())}>
            {props.rail}
          </div>
        </Show>
      </div>
    </Show>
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
  const [reactOpen, setReactOpen] = createSignal(false)
  const [gridOpen, setGridOpen] = createSignal(false)
  const [menuOpen, setMenuOpen] = createSignal(false)
  const { copied, copy } = createCopy({
    timeout: 1200,
    target: {
      target: "the message",
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: "Couldn’t copy the message.",
    },
  })

  const notifyOpen = () => props.onOpenChange?.(reactOpen() || gridOpen() || menuOpen())
  const setReact = (open: boolean) => {
    setReactOpen(open)
    if (!open) setGridOpen(false)
    notifyOpen()
  }

  const pickEmoji = (emoji: string) => {
    if (matchMedia("(pointer: coarse)").matches) navigator.vibrate?.(8)
    props.onReact?.(emoji)
    setReact(false)
  }

  /** The reaction picker: the quick row as a toolbar, and the full grid under it, in a popover ui-sdk measures and flips. */
  const reactButton = (
    <Show when={props.onReact}>
      <Popover open={reactOpen()} onOpenChange={(open: boolean) => setReact(open)}>
        <TooltipLabel label="React" side="bottom" render={(trigger) => <PopoverTrigger {...trigger} aria-label="React" class={buttonClass("ghost-muted", "xs", ACTION_BUTTON)}><SmileIcon class="size-4" /></PopoverTrigger>} />
        <PopoverContent side="top" align={props.side === "me" ? "end" : "start"} sideOffset={6} padding="none">
          <div class="flex flex-col gap-1.5 p-1">
            <Toolbar aria-label="Quick reactions" class="flex items-center gap-0.5 px-0.5">
              <For each={QUICK_EMOJIS}>
                {(emoji) => (
                  <button
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={() => pickEmoji(emoji)}
                    class={cn(
                      "flex size-8 items-center justify-center rounded-rounded text-xl leading-none text-fg-strong transition-[scale,background-color] duration-(--speed-feedback) ease-out-quint hover:bg-surface-hover active:scale-(--scale-press)",
                      props.selectedEmoji === emoji && "bg-surface-selected",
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
                  notifyOpen()
                }}
                class="flex size-8 items-center justify-center rounded-rounded text-fg-muted transition-[scale,background-color,color] duration-(--speed-feedback) ease-out-quint hover:bg-surface-hover hover:text-fg active:scale-(--scale-press)"
              >
                <Icon name="plus" class="size-4" />
              </button>
            </Toolbar>
            <Show when={gridOpen() && pickerMod()}>
              {(mod) => <Dynamic component={mod().EmojiPickerGrid} selected={props.selectedEmoji} onSelect={pickEmoji} />}
            </Show>
          </div>
        </PopoverContent>
      </Popover>
    </Show>
  )

  const replyButton = (
    <Show when={props.onReply}>
      <ActionButton label="Reply" onClick={() => props.onReply?.()}>
        <Icon name="arrow-bend-up-left" class="!size-4" />
      </ActionButton>
    </Show>
  )

  const moreButton = (
    <Show when={props.onCopy || props.time}>
      <Menu
        onOpenChange={(open) => {
          setMenuOpen(open)
          notifyOpen()
        }}
      >
        <MenuTrigger
          aria-label="More"
          render={(trigger) => <Button {...(trigger as object)} type="button" size="xs" variant="ghost-muted" class={ACTION_BUTTON} />}
        >
          <Icon name="dots-three" class="!size-4" />
        </MenuTrigger>
        <MenuPopup width="content" align={props.side === "me" ? "end" : "start"}>
          <Show when={props.onCopy}>
            <MenuItem
              closeOnSelect={false}
              onClick={() => {
                if (props.onCopy) void Promise.resolve(props.onCopy()).then((text) => copy(text))
              }}
            >
              <Show when={copied()} fallback={<Icon name="copy" class="size-3.5" />}>
                <Icon name="check" class="size-3.5 transition-[scale,opacity] duration-(--speed-feedback) ease-out-quint starting:scale-50 starting:opacity-0" />
              </Show>
              <span>{copied() ? "Copied" : "Copy message"}</span>
            </MenuItem>
          </Show>
          <Show when={props.time}>
            <div class="px-2 py-1 text-2xs tabular-nums text-fg-muted">
              <time datetime={props.datetime}>{props.time}</time>
            </div>
          </Show>
        </MenuPopup>
      </Menu>
    </Show>
  )

  return (
    <Toolbar aria-label="Message actions" class="flex items-center gap-0.5 text-xs tabular-nums text-fg-muted">
      <Show when={props.status && props.status !== "completed"}>
        <AssistantStatusBadge status={props.status!} />
      </Show>
      {props.side === "me" ? (
        <>
          {moreButton}
          {replyButton}
          {reactButton}
        </>
      ) : (
        <>
          {reactButton}
          {replyButton}
          {moreButton}
        </>
      )}
    </Toolbar>
  )
}

/** The rail itself, kept for standalone meta rows (AssistantMetaTimelineRow). */
export function MessageRail(props: { time?: string; datetime?: string; class?: string; children: JSX.Element }) {
  return (
    <Toolbar aria-label="Message actions" class={cn("flex items-center gap-1 text-xs tabular-nums", props.class)}>
      {props.children}
      <Show when={props.time}>
        <time class="ms-1 text-fg-muted text-xs tabular-nums" datetime={props.datetime}>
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
    <div role="separator" class={cn("flex h-7 items-center justify-center gap-3 text-2xs font-medium text-fg-faint", props.tone === "new" && "text-link before:h-px before:flex-1 before:bg-accent-wash after:h-px after:flex-1 after:bg-accent-wash")}>
      {props.children}
    </div>
  )
}

/** An update line under a turn ("Stopped", "Sends when you're back online"): 12px, muted, on the message's side. */
export function UpdateRow(props: { side?: "me" | "agent"; children: JSX.Element }) {
  return <span class={cn("text-xs text-fg-muted", props.side === "me" ? "self-end" : "self-start")}>{props.children}</span>
}

const ACTION_BUTTON = "!size-7 !px-0 rounded-rounded text-fg-muted hover:bg-surface-hover hover:text-fg"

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
        <Icon name="check" class="!size-3 text-link transition-[scale,opacity] duration-(--speed-feedback) ease-out-quint starting:scale-50 starting:opacity-0" />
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
    <span data-assistant-status={props.status} class="rounded-rounded bg-control px-1.5 py-0.5 text-3xs font-medium text-fg-muted">
      {STATUS_TEXT[props.status] ?? props.status}
    </span>
  )
}
