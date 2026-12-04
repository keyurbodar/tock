import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { Dynamic } from "@solidjs/web"
import { Toolbar } from "@ui-sdk/solid/toolbar"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { Button } from "~/components/ui/button"
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu"
import { toast } from "~/components/ui/toast"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { lazyModule } from "~/lib/lazy"
import { clampPopover } from "~/lib/motion"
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

  createEffect(
    () => props.reaction?.seq ?? 0,
    (seq) => {
      if (seq > 0) setBurstSeq(seq)
    },
  )

  const hoverClass = () =>
    props.open
      ? "opacity-100"
      : props.side === "agent"
        ? "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100"
        : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover:opacity-100"

  const badge = () => (
    <Show when={props.reaction}>
      {(entry) => (
        <button
          type="button"
          aria-label={`Remove ${entry().emoji} reaction`}
          onClick={() => props.onClearReaction?.()}
          class={"tk-react-badge " + (props.side === "agent" ? "right-2" : "left-2")}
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
        <div class={(props.side === "me" ? "group @container flex flex-col items-end gap-1" : "group/assistant flex min-w-0 flex-col items-stretch") + (props.class ? " " + props.class : "")} data-side={props.side}>
          <div class="relative min-w-0">
            {props.children}
            {badge()}
          </div>
          <Show when={props.rail}>
            <div data-motion="" class={"mt-1 flex items-center gap-1 px-1 text-xs tabular-nums transition-opacity duration-150 " + hoverClass()}>
              {props.rail}
            </div>
          </Show>
        </div>
      }
    >
      <div
        class={
          (props.side === "me"
            ? "group @container flex w-full items-center justify-end gap-1.5 pb-1.5"
            : "group/assistant flex w-full min-w-0 items-center justify-start gap-1.5 pb-1.5") +
          (props.class ? " " + props.class : "")
        }
        data-side={props.side}
      >
        <Show when={props.side === "me" && props.rail}>
          <div data-motion="" class={"relative flex shrink-0 items-center transition-opacity duration-150 " + hoverClass()}>
            {props.rail}
          </div>
        </Show>
        <div class={"relative flex w-fit min-w-0 flex-col " + (props.side === "me" ? "max-w-[72%] items-end" : "max-w-[80%] items-start")}>
          {props.children}
          {badge()}
        </div>
        <Show when={props.side === "agent" && props.rail}>
          <div data-motion="" class={"relative flex shrink-0 items-center transition-opacity duration-150 " + hoverClass()}>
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
  const [reactBelow, setReactBelow] = createSignal(false)
  const [reactAlignEnd, setReactAlignEnd] = createSignal(props.side === "me")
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
  const closeReact = () => {
    setReactOpen(false)
    setGridOpen(false)
    notifyOpen()
  }

  let wrapRef: HTMLDivElement | undefined
  createEffect(
    () => reactOpen() || gridOpen(),
    (isOpen) => {
      if (!isOpen) return
      const onDown = (event: PointerEvent) => {
        if (wrapRef && !wrapRef.contains(event.target as Node)) closeReact()
      }
      const onKey = (event: KeyboardEvent) => {
        if (event.key === "Escape") closeReact()
      }
      document.addEventListener("pointerdown", onDown, true)
      document.addEventListener("keydown", onKey)
      onCleanup(() => {
        document.removeEventListener("pointerdown", onDown, true)
        document.removeEventListener("keydown", onKey)
      })
    },
  )

  const pickEmoji = (emoji: string) => {
    props.onReact?.(emoji)
    closeReact()
  }

  const reactButton = (
    <Show when={props.onReact}>
      <div
        ref={(el) => {
          wrapRef = el
        }}
        class="relative"
      >
        <ActionButton
          label="React"
          onClick={() => {
            const next = !reactOpen()
            if (next && wrapRef) {
              const clamped = clampPopover(wrapRef.getBoundingClientRect(), 236, 56, props.side === "me")
              setReactBelow(clamped.below)
              setReactAlignEnd(clamped.alignEnd)
            }
            setReactOpen(next)
            if (!next) setGridOpen(false)
            notifyOpen()
          }}
        >
          <SmileIcon class="size-4" />
        </ActionButton>
        <Show when={reactOpen()}>
          <div
            class={
              "absolute z-50 flex max-w-[calc(100vw-24px)] flex-col gap-1.5 " +
              (reactBelow() ? "top-[calc(100%+6px)] " : "bottom-[calc(100%+6px)] ") +
              (reactAlignEnd() ? "right-0 items-end" : "left-0 items-start")
            }
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div class="flex items-center gap-0.5 rounded-full bg-[rgb(var(--bg-elevated))]/96 px-1.5 py-1 text-black backdrop-blur-md shadow-[0_10px_28px_rgb(0_0_0/0.45),0_0_0_0.5px_rgb(255_255_255/0.06)] dark:text-white">
              <For each={QUICK_EMOJIS}>
                {(emoji) => (
                  <button
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={() => pickEmoji(emoji)}
                    class={
                      "flex size-8 items-center justify-center rounded-full text-[19px] leading-none text-black transition-transform duration-120 hover:scale-125 hover:bg-[var(--tk-overlay-hover)] active:scale-95 dark:text-white" +
                      (props.selectedEmoji === emoji ? " bg-[var(--tk-overlay-pressed)]" : "")
                    }
                  >
                    {emoji}
                  </button>
                )}
              </For>
              <button
                type="button"
                aria-label="More emojis"
                onClick={() => {
                  void loadPicker()
                  const nextGrid = !gridOpen()
                  if (nextGrid && wrapRef) {
                    const clamped = clampPopover(wrapRef.getBoundingClientRect(), 332, 390, props.side === "me")
                    setReactBelow(clamped.below)
                    setReactAlignEnd(clamped.alignEnd)
                  }
                  setGridOpen(nextGrid)
                  notifyOpen()
                }}
                class="flex size-8 items-center justify-center rounded-full text-[rgb(var(--text-secondary))] transition-colors hover:bg-[var(--tk-overlay-hover)] hover:text-[rgb(var(--text-primary))]"
              >
                <Icon name="plus" class="size-4" />
              </button>
            </div>
            <Show when={gridOpen() && pickerMod()}>
              {(mod) => <Dynamic component={mod().EmojiPickerGrid} selected={props.selectedEmoji} onSelect={pickEmoji} />}
            </Show>
          </div>
        </Show>
      </div>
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
          render={(trigger) => <Button {...(trigger as object)} type="button" size="xs" variant="ghost-muted" class="!size-7 !px-0 rounded-full text-[rgb(var(--text-secondary))] hover:bg-[rgb(var(--tint-primary))] hover:text-[rgb(var(--text-primary))]" />}
        >
          <Icon name="dots-three" class="!size-4" />
        </MenuTrigger>
        <MenuPopup width="content" align={props.side === "me" ? "end" : "start"}>
          <Show when={props.onCopy}>
            <MenuItem
              onClick={() => {
                if (props.onCopy) {
                  void Promise.resolve(props.onCopy())
                    .then((text) => copy(text))
                    .then(() => toast.success("Copied"))
                }
              }}
            >
              <Icon name={copied() ? "check" : "copy"} class="size-3.5" />
              <span>{copied() ? "Copied" : "Copy message"}</span>
            </MenuItem>
          </Show>
          <Show when={props.time}>
            <div class="px-2 py-1 text-[11px] tabular-nums text-muted-foreground">
              <time datetime={props.datetime}>{props.time}</time>
            </div>
          </Show>
        </MenuPopup>
      </Menu>
    </Show>
  )

  return (
    <Toolbar aria-label="Message actions" class="flex items-center gap-0.5 text-xs tabular-nums text-muted-foreground">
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
    <Toolbar aria-label="Message actions" class={"flex items-center gap-1 text-xs tabular-nums" + (props.class ? " " + props.class : "")}>
      {props.children}
      <Show when={props.time}>
        <time class="ms-1 text-muted-foreground text-xs tabular-nums" datetime={props.datetime}>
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
    enter?: boolean
  },
) {
  return (
      <div
        {...props}
        dir="auto"
        data-user-message-bubble=""
        data-tail={!props.groupedWithNext ? "true" : undefined}
        data-group-prev={props.groupedWithPrev ? "true" : undefined}
        data-group-next={props.groupedWithNext ? "true" : undefined}
        data-enter={props.enter ? "true" : undefined}
        class={"tk-bubble-me min-w-0 max-w-full" + (props.class ? " " + props.class : "")}
      >
        {props.children}
      </div>
  )
}

/** The agent's reply bubble: opencode layer-01 surface, borderless, grouped corners, optional streaming reveal. */
export function AgentBubble(
  props: JSX.HTMLAttributes<HTMLDivElement> & {
    class?: string
    groupedWithPrev?: boolean
    groupedWithNext?: boolean
    streamingEnter?: boolean
  },
) {
  return (
    <div
      {...props}
      dir="auto"
      data-agent-message-bubble=""
      data-group-prev={props.groupedWithPrev ? "true" : undefined}
      data-group-next={props.groupedWithNext ? "true" : undefined}
      data-streaming-enter={props.streamingEnter ? "true" : undefined}
      class={"tk-bubble-agent min-w-0 max-w-full" + (props.class ? " " + props.class : "")}
    >
      {props.children}
    </div>
  )
}

/** A centred stamp or divider row: time stamps, "N new" with hairlines on each side. */
export function Stamp(props: { tone?: "new" | "passed"; children: JSX.Element }) {
  return (
    <div role="separator" class={"flex h-7 items-center justify-center gap-3 text-[11px] font-medium tracking-[var(--tk-tracking-caps)] text-[var(--tk-text-faint)] " + (props.tone === "new" ? "text-primary before:h-px before:flex-1 before:bg-primary/40 after:h-px after:flex-1 after:bg-primary/40" : "")}>
      {props.children}
    </div>
  )
}

/** An update line under a turn ("Stopped", "Sends when you're back online"): 12px, muted, on the message's side. */
export function UpdateRow(props: { side?: "me" | "agent"; children: JSX.Element }) {
  return <span class={"text-xs text-muted-foreground " + (props.side === "me" ? "self-end" : "self-start")}>{props.children}</span>
}

function ActionButton(props: { label: string; disabled?: boolean; onClick: () => void; children: JSX.Element }) {
  return (
    <Tooltip closeOnPress={false}>
      <TooltipTrigger
        aria-label={props.label}
        disabled={props.disabled}
        render={(trigger) => <Button {...(trigger as object)} type="button" size="xs" variant="ghost-muted" class="!size-7 !px-0 rounded-full text-[rgb(var(--text-secondary))] hover:bg-[rgb(var(--tint-primary))] hover:text-[rgb(var(--text-primary))]" />}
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
    <ActionButton label={props.label ?? "Copy message"} disabled={copied()} onClick={() => void Promise.resolve(props.text()).then(copy)}>
      <Show when={copied()} fallback={<Icon name="copy" class="!size-3" />}>
        <Icon name="check" class="!size-3 text-primary" />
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

export function AssistantStatusBadge(props: { status: string }) {
  return (
    <span data-assistant-status={props.status} class="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {props.status}
    </span>
  )
}
