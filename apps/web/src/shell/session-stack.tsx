import { createMemo, Show } from "solid-js"
import { useLocation, useNavigate } from "@solidjs/router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { TextMorph } from "~/lib/motion"
import { Pressable } from "~/components/ui/button"
import { statusOf, type ChatStatus } from "../lib/status"
import { app } from "../state/app"

const IDLE = "here when you need me"

/**
 * The agent row: the toast mascot, its name, and a status only while something runs. A press opens the main toast chat.
 * (The hold-to-fan session stack is gone: neither Capy nor t3code has it, so it does not exist.)
 */
export function ToastRow(props: { show: boolean }) {
  const navigate = useNavigate()
  const location = useLocation()
  const live = createMemo(() => app.sessions.filter((session) => !session.meta.archived && session.id !== MAIN_THREAD_ID))
  const line = createMemo(() => {
    const count = (status: ChatStatus) => live().filter((session) => statusOf(session) === status).length
    const parts = [count("working") && count("working") + " working", count("needs") && count("needs") + " needs you", count("failed") && count("failed") + " failed"].filter(Boolean)
    return parts.length ? parts.join(", ") : IDLE
  })
  return (
    <Show when={props.show}>
      <Pressable
        class="mx-2.5 mt-2.5 flex h-11 flex-none touch-none items-center gap-4 rounded-xl px-2.5 text-left text-foreground text-sm transition-colors hover:bg-sidebar-row-hover data-selected:bg-sidebar-row-selected aria-expanded:bg-sidebar-row-selected"
        aria-label={"toast, " + line()}
        data-selected={location.pathname === "/t/" + MAIN_THREAD_ID ? "" : undefined}
        onClick={() => navigate("/t/" + MAIN_THREAD_ID)}
      >
        <img src="/brand/toast-mascot-36.svg" alt="" class="size-7 flex-none rounded-lg" draggable={false} />
        <span class="flex-none font-medium">toast</span>
        <span class="min-w-0 flex-1 text-right text-muted-foreground text-xs *:block *:truncate" aria-hidden="true">
          <TextMorph value={line() === IDLE ? "" : line()} mode="calm" />
        </span>
      </Pressable>
    </Show>
  )
}
