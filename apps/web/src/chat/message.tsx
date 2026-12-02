import { createMemo, createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"
import { AssistantStatusBadge, MessageCopyButton, MessageRail, MessageRow, ReplyButton } from "~/components/chat/message"
import { CITATION_ENVIRONMENT } from "./citation"

export interface ReplyTarget {
  readonly ref: string
  readonly side: "me" | "agent"
  readonly text: string
}

/**
 * Each chat's actions (Reply, and the text Copy takes), registered by that chat's ReplyActions and read by its own messages. Kept
 * chats stay mounted side by side, so one global handler was overwritten by the newest and cleared when any one left.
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

/** The rail time, t3code's timestampFormat: today reads only the time; other days lead with the day. */
const timeOf = (at: number) => formatDayAwareTimestamp(new Date(at).toISOString(), "locale", Date.now(), undefined, m)

/**
 * A message in the transcript with its hover rail, t3code's message actions: Copy message, Reply to this response and
 * the time. An agent message is a citation source (data-assistant-citation-*), so a selection in it can be cited.
 */
export function Message(props: { sessionId: string; side: "me" | "agent"; meta?: boolean; target?: string; at: number | null; text: string; status?: string; streaming?: boolean; copy?: boolean; children: JSX.Element }) {
  const actions = () => actionsBy().get(props.sessionId)
  /** The rail's time, formatted once per message rather than on every read. */
  const time = createMemo(() => (props.at ? { text: timeOf(props.at), iso: new Date(props.at).toISOString() } : undefined))
  const rail = () => {
    if (!props.target || !actions() || props.meta === false) return undefined
    return props.side === "agent" ? (
      <AssistantMessageMeta sessionId={props.sessionId} target={props.target} text={props.text} at={props.at} status={props.status} streaming={props.streaming} copy={props.copy} />
    ) : (
      <MessageRail time={time()?.text} datetime={time()?.iso}>
        <MessageCopyButton text={() => actions()!.text(messageRef(props.target!))} />
        <ReplyButton onReply={() => actions()!.reply({ ref: props.target!, side: "me", text: props.text })} />
      </MessageRail>
    )
  }
  return (
    <MessageRow side={props.side} rail={rail()}>
      {/* An agent message is one wrapper whether or not it has its ref yet: a streamed reply gets its ref when it commits,
          and wrapping it only then re-created the whole reply in that frame. Your message's parts are the row's own
          children, as t3code's UserTimelineRow, so each sizes against the row and not against a wrapper sized by them. */}
      {props.side === "agent" ? (
        // t3code's AssistantTimelineRow inset (TimelineAssistantRows.tsx:37-39): the row's own padding around the markdown.
        <div class="relative min-w-0 px-1 py-0.5">
          <div data-thread-find-text="true" data-assistant-citation-source={props.target} data-assistant-citation-thread={props.target ? props.sessionId : undefined} data-assistant-citation-environment={props.target ? CITATION_ENVIRONMENT : undefined}>
            {props.children}
          </div>
        </div>
      ) : (
        props.children
      )}
      {/* t3code's interrupted badge under a response with no meta row (TimelineAssistantRows.tsx:63-67). */}
      <Show when={props.side === "agent" && props.meta === false && props.status === "interrupted"}>
        <div class="mt-1.5 flex">
          <AssistantStatusBadge status="interrupted" />
        </div>
      </Show>
    </MessageRow>
  )
}

/**
 * t3code's AssistantMessageMeta (TimelineAssistantRows.tsx:228-274): the item's status while it is not completed, Copy
 * message, Reply to this response, then the time; revealed on hover of the assistant row, always on a meta row.
 */
export function AssistantMessageMeta(props: { sessionId: string; target?: string; text: string; at: number | null; status?: string; streaming?: boolean; copy?: boolean; always?: boolean; class?: string }) {
  const actions = () => actionsBy().get(props.sessionId)
  const time = createMemo(() => (props.at ? { text: timeOf(props.at), iso: new Date(props.at).toISOString() } : undefined))
  /**
   * t3code's resolveAssistantMessageCopyState (MessagesTimeline.logic.ts:747-762), inline so the timeline logic and the
   * Words chunk it would pull in stay out of the initial JS; copy takes the message's text as the rail already does.
   */
  const copyState = createMemo(() => {
    const hasText = props.text.trim().length > 0
    const visible = props.copy !== false && hasText && props.streaming !== true
    return { text: hasText ? props.text : null, visible }
  })
  const reveal = () => (props.always ? "opacity-100" : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100")
  return (
    <MessageRail class={"transition-opacity duration-200 " + reveal() + (props.class ? " " + props.class : "")} time={props.streaming ? undefined : time()?.text} datetime={time()?.iso}>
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
