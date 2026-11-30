import { createSignal } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Icon } from "~/components/ui/icon"
import { MorphIcon } from "~/components/ui/morph-icon"
import { IconButton } from "~/components/ui/button"
import { MessageRail, MessageRow } from "~/components/chat/message"

export interface ReplyTarget {
  readonly ref: string
  readonly side: "me" | "agent"
  readonly text: string
}

/**
 * Each chat's actions (Reply, Copy, More), registered by that chat's ReplyActions and read by its own messages. Kept
 * chats stay mounted side by side, so one global handler was overwritten by the newest and cleared when any one left.
 */
export interface MessageActions {
  readonly reply: (target: ReplyTarget) => void
  readonly copy: (ref: string) => Promise<void>
  readonly menu: (ref: string, anchor: HTMLElement) => void
}
const [actionsBy, setActionsBy] = createSignal<ReadonlyMap<string, MessageActions>>(new Map())
export const registerActions = (sessionId: string, actions: MessageActions) => {
  setActionsBy((now) => new Map(now).set(sessionId, actions))
  return () => setActionsBy((now) => (now.get(sessionId) === actions ? new Map([...now].filter(([id]) => id !== sessionId)) : now))
}

/** A unit's ref is "<message ref>#<key>"; the message is the part before the #. */
export const messageRef = (ref: string) => ref.split("#", 1)[0]!

const DAY = 86_400_000
const dayOf = (at: number) => new Date(at).toDateString()
/** Capy's rail time: today reads only the time; other days lead with the day. */
const timeOf = (at: number) => {
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  const now = Date.now()
  if (dayOf(at) === dayOf(now)) return time
  return (dayOf(at) === dayOf(now - DAY) ? "Yesterday" : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })) + " " + time
}

/** A message in the transcript with its hover rail: time, Reply, Copy (answers on itself) and More. */
export function Message(props: { sessionId: string; side: "me" | "agent"; target?: string; at: number | null; text: string; children: JSX.Element }) {
  const [copied, setCopied] = createSignal(false)
  const actions = () => actionsBy().get(props.sessionId)
  const rail = () =>
    props.target && actions() ? (
      <MessageRail time={props.at ? timeOf(props.at) : undefined} datetime={props.at ? new Date(props.at).toISOString() : undefined}>
        <IconButton size="icon-xs" label="Reply" onClick={() => actions()!.reply({ ref: props.target!, side: props.side, text: props.text })}>
          <Icon name="arrow-bend-up-left" size="menu" />
        </IconButton>
        <IconButton
          size="icon-xs"
          label={copied() ? "Copied" : "Copy"}
          onClick={() =>
            void actions()!
              .copy(messageRef(props.target!))
              .then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1200)
              })
          }
        >
          <MorphIcon name={copied() ? "check" : "copy"} size="menu" />
        </IconButton>
        <IconButton size="icon-xs" label="More" aria-haspopup="menu" onClick={(event: MouseEvent) => actions()!.menu(messageRef(props.target!), event.currentTarget as HTMLElement)}>
          <Icon name="dots-three" size="menu" />
        </IconButton>
      </MessageRail>
    ) : undefined
  return (
    <MessageRow side={props.side} rail={rail()} class="tds-msg">
      {props.children}
    </MessageRow>
  )
}
