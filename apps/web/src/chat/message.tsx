import { createMemo, createSignal, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"
import { MessageCopyButton, MessageRail, MessageRow, ReplyButton } from "~/components/chat/message"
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
export function Message(props: { sessionId: string; side: "me" | "agent"; meta?: boolean; target?: string; at: number | null; text: string; children: JSX.Element }) {
  const actions = () => actionsBy().get(props.sessionId)
  /** The rail's time, formatted once per message rather than on every read. */
  const time = createMemo(() => (props.at ? { text: timeOf(props.at), iso: new Date(props.at).toISOString() } : undefined))
  const rail = () =>
    props.target && actions() && props.meta !== false ? (
      <MessageRail time={time()?.text} datetime={time()?.iso}>
        <MessageCopyButton text={() => actions()!.text(messageRef(props.target!))} />
        <Show when={props.side === "agent"}>
          <ReplyButton onReply={() => actions()!.reply({ ref: props.target!, side: props.side, text: props.text })} />
        </Show>
      </MessageRail>
    ) : undefined
  return (
    <MessageRow side={props.side} rail={rail()}>
      {/* An agent message is one wrapper whether or not it has its ref yet: a streamed reply gets its ref when it commits,
          and wrapping it only then re-created the whole reply in that frame. Your message's parts are the row's own
          children, as t3code's UserTimelineRow, so each sizes against the row and not against a wrapper sized by them. */}
      {props.side === "agent" ? (
        <div data-assistant-citation-source={props.target} data-assistant-citation-thread={props.target ? props.sessionId : undefined} data-assistant-citation-environment={props.target ? CITATION_ENVIRONMENT : undefined}>
          {props.children}
        </div>
      ) : (
        props.children
      )}
    </MessageRow>
  )
}
