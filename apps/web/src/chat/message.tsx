import { createMemo, createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"
import { AssistantStatusBadge, MessageCopyButton, MessageRail, MessageRow, MuseActionBar, ReplyButton, type BubblePop } from "~/components/chat/message"
import { getReaction, toggleReaction } from "~/components/chat/reactions"
import { cn } from "~/lib/utils"

export interface ReplyTarget {
  readonly ref: string
  readonly side: "me" | "agent"
  readonly text: string
}

/**
 * Each chat's actions (Reply, and the text Copy takes), registered by that chat's ReplyActions and read by its own messages.
 */
export interface MessageActions {
  readonly reply: (target: ReplyTarget) => void
  readonly text: (ref: string) => string
}
const [actionsBy, setActionsBy] = createSignal<ReadonlyMap<string, MessageActions>>(new Map())
export const registerActions = (sessionId: string, actions: MessageActions) => {
  setActionsBy((now) => new Map(now).set(sessionId, actions))
  return () => setActionsBy((now) => (now.get(sessionId) === actions ? new Map([...now].filter(([id]) => id !== sessionId)) : now))
}

/** A unit's ref is "<message ref>#<key>"; the message is the part before the #. */
const messageRef = (ref: string) => ref.split("#", 1)[0]!

const timeOf = (at: number) => formatDayAwareTimestamp(new Date(at).toISOString(), "locale", Date.now(), undefined, m)

/**
 * A message in the transcript with Muse-style inline hover actions (React, Reply, More). An agent message's children
 * are its own bubbles and visuals (transcript.tsx): the row around them keeps one shape from the first token on.
 */
export function Message(props: {
  sessionId: string
  side: "me" | "agent"
  meta?: boolean
  bubble?: boolean
  groupedWithPrev?: boolean
  groupedWithNext?: boolean
  target?: string
  at: number | null
  text: string
  status?: string
  streaming?: boolean
  copy?: boolean
  /** An agent reply that holds visuals: its content takes the full width and its actions sit under it. */
  stacked?: boolean
  /** A send's arrival pop (your side only; a reply's is on its bubble). */
  pop?: BubblePop
  onPopEnd?: () => void
  children: JSX.Element
}) {
  const actions = () => actionsBy().get(props.sessionId)
  const time = createMemo(() => (props.at ? { text: timeOf(props.at), iso: new Date(props.at).toISOString() } : undefined))
  const [barOpen, setBarOpen] = createSignal(false)
  const reaction = () => getReaction(props.sessionId, props.target)
  const isBubble = () => props.bubble !== false
  const canCopy = () => props.copy !== false && props.text.trim().length > 0 && props.streaming !== true

  const rail = () => {
    if (!props.target || !actions() || props.meta === false || props.streaming) return undefined
    const target = props.target
    return (
      <MuseActionBar
        side={props.side}
        time={time()?.text}
        datetime={time()?.iso}
        status={props.side === "agent" ? props.status : undefined}
        selectedEmoji={reaction()?.emoji}
        onReact={(emoji) => toggleReaction(props.sessionId, target, emoji)}
        onReply={() => actions()!.reply({ ref: target, side: props.side, text: props.text })}
        onCopy={canCopy() ? () => actions()!.text(messageRef(target)) : undefined}
        onOpenChange={setBarOpen}
      />
    )
  }

  return (
    <MessageRow
      side={props.side}
      bubble={isBubble()}
      stacked={props.stacked}
      open={barOpen()}
      pop={props.pop}
      onPopEnd={props.onPopEnd}
      reaction={reaction()}
      onClearReaction={() => {
        const current = reaction()
        if (current && props.target) toggleReaction(props.sessionId, props.target, current.emoji)
      }}
      rail={rail()}
      // The slot is in the row from the first token, so the actions arriving when the reply settles move nothing.
      railSlot={props.side === "agent" ? props.meta !== false : undefined}
    >
      {props.side === "agent" ? (
        <div data-thread-find-text="true" class="min-w-0 max-w-full">
          {props.children}
        </div>
      ) : (
        props.children
      )}
      <Show when={props.side === "agent" && props.meta === false && props.status === "interrupted"}>
        <div class="mt-1.5 flex">
          <AssistantStatusBadge status="interrupted" />
        </div>
      </Show>
    </MessageRow>
  )
}

/** Standalone assistant meta row (used when tool rows follow an assistant message). */
export function AssistantMessageMeta(props: { sessionId: string; target?: string; text: string; at: number | null; status?: string; streaming?: boolean; copy?: boolean; always?: boolean; class?: string }) {
  const actions = () => actionsBy().get(props.sessionId)
  const time = createMemo(() => (props.at ? { text: timeOf(props.at), iso: new Date(props.at).toISOString() } : undefined))
  const copyState = createMemo(() => {
    const hasText = props.text.trim().length > 0
    const visible = props.copy !== false && hasText && props.streaming !== true
    return { text: hasText ? props.text : null, visible }
  })
  const reveal = () => (props.always ? "opacity-100" : "opacity-0 duration-(--tock-dur-instant) pointer-coarse:opacity-100 focus-within:opacity-100 focus-within:duration-snap group-hover/assistant:opacity-100 group-hover/assistant:duration-snap")
  return (
    <MessageRail class={cn("transition-opacity duration-snap ease-out", reveal(), props.class)} time={props.streaming ? undefined : time()?.text} datetime={time()?.iso}>
      <Show when={props.status && props.status !== "completed"}>
        <AssistantStatusBadge status={props.status!} />
      </Show>
      <Show when={copyState().visible}>
        <MessageCopyButton text={() => (props.target && actions() ? actions()!.text(messageRef(props.target)) : props.text)} />
      </Show>
      <Show when={props.target && actions()}>
        <ReplyButton onReply={() => actions()!.reply({ ref: props.target!, side: "agent", text: props.text })} />
      </Show>
    </MessageRail>
  )
}
