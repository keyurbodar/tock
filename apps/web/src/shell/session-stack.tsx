import { createMemo, Show } from "solid-js"
import { Morph } from "~/components/ui/morph"
import { useNavigate } from "@solidjs/router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { Pressable } from "~/components/ui/button"
import { statusOf, type ChatStatus } from "../lib/status"
import { app, selectedChat } from "../state/app"

const IDLE = "here when you need me"

/**
 * The agent row: the toast mascot, its name, and a status only while something runs. A press opens the main toast chat.
 * (The hold-to-fan session stack is gone: neither Capy nor t3code has it, so it does not exist.)
 */
export function ToastRow(props: { show: boolean }) {
  const navigate = useNavigate()
  const live = createMemo(() => app.sessions.filter((session) => !session.meta.archived && session.id !== MAIN_THREAD_ID))
  const line = createMemo(() => {
    const count = (status: ChatStatus) => live().filter((session) => statusOf(session) === status).length
    const parts = [count("working") && count("working") + " working", count("needs") && count("needs") + " needs you", count("failed") && count("failed") + " failed"].filter(Boolean)
    return parts.length ? parts.join(", ") : IDLE
  })
  return (
    <Show when={props.show}>
      <Pressable
        class="mx-2.5 mt-2.5 flex h-11 flex-none touch-none items-center gap-4 rounded-12 px-2.5 text-left text-fg text-sm transition-colors hover:bg-sidebar-row-hover data-selected:bg-sidebar-row-active aria-expanded:bg-sidebar-row-active"
        aria-label={"toast, " + line()}
        title={line()}
        data-selected={selectedChat() === MAIN_THREAD_ID ? "" : undefined}
        onClick={() => navigate("/t/" + MAIN_THREAD_ID)}
      >
        <img src="/brand/toast-mascot-36.svg" alt="" class="size-7 flex-none rounded-8" draggable={false} />
        <span class="flex-none font-medium">toast</span>
        <span class="min-w-0 flex-1 text-right text-fg-muted text-xs tabular-nums [contain:layout_paint] *:block *:truncate" aria-hidden="true">
          <Morph text={line() === IDLE ? "" : line()} />
        </span>
      </Pressable>
    </Show>
  )
}
