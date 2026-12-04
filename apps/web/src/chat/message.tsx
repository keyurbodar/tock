import { createMemo, createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"
import { AgentBubble, AssistantStatusBadge, MessageCopyButton, MessageRail, MessageRow, MuseActionBar, ReplyButton } from "~/components/chat/message"
import { getReaction, toggleReaction } from "~/components/chat/reactions"
import { CITATION_ENVIRONMENT } from "./citation"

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
export const messageRef = (ref: string) => ref.split("#", 1)[0]!

const timeOf = (at: number) => formatDayAwareTimestamp(new Date(at).toISOString(), "locale", Date.now(), undefined, m)

/**
 * A message in the transcript with Muse-style inline hover actions (React, Reply, More)
 * and an agent bubble (disabled for visuals/cards via bubble={false}).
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
      open={barOpen()}
      reaction={reaction()}
      onClearReaction={() => {
        const current = reaction()
        if (current && props.target) toggleReaction(props.sessionId, props.target, current.emoji)
      }}
      rail={rail()}
    >
      {props.side === "agent" ? (
        <Show
          when={isBubble()}
          fallback={
            <div class="relative min-w-0 py-0.5">
              <div data-thread-find-text="true" data-assistant-citation-source={props.target} data-assistant-citation-thread={props.target ? props.sessionId : undefined} data-assistant-citation-environment={props.target ? CITATION_ENVIRONMENT : undefined}>
                {props.children}
              </div>
            </div>
          }
        >
          <AgentBubble groupedWithPrev={props.groupedWithPrev} groupedWithNext={props.groupedWithNext} streamingEnter={props.streaming}>
            <div data-thread-find-text="true" data-assistant-citation-source={props.target} data-assistant-citation-thread={props.target ? props.sessionId : undefined} data-assistant-citation-environment={props.target ? CITATION_ENVIRONMENT : undefined}>
              {props.children}
            </div>
          </AgentBubble>
        </Show>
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
  const reveal = () => (props.always ? "opacity-100" : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100")
  return (
    <MessageRail class={"transition-opacity duration-(--speed-regularTransition) " + reveal() + (props.class ? " " + props.class : "")} time={props.streaming ? undefined : time()?.text} datetime={time()?.iso}>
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
