import { createSignal, For } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { Dialog, DialogContent, DialogHeader, DialogPanel, DialogTitle } from "~/components/ui/dialog"
import { Keys } from "~/components/ui/command"
import { shortcuts, useShortcut } from "~/components/ui/shortcuts"
import { cn } from "~/lib/utils"
import { app, newThreadId, updateThread } from "../state/app"
import { threadAction } from "./thread-menu"
import { appHotkeys, keysFor, sheet, type HotkeyId } from "./hotkeys"
import { holdFrame, stillKey } from "./resize"

const [open, setOpen] = createSignal(false)
/** The chords ui-sdk would run when the sheet was asked for. Read before it opens: a modal pauses the page's shortcuts. */
const [live, setLive] = createSignal<ReadonlySet<string>>(new Set())

export const setShortcutsOpen = (next: boolean) => {
  if (next) setLive(new Set(shortcuts.list().map((shortcut) => shortcut.keys)))
  setOpen(next)
}

/** Binds the app-wide shortcuts from the registry in ./hotkeys and renders the sheet from the same registry. */
export function Shortcuts() {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()

  const step = (delta: number) => {
    const rows = app.sessions.filter((session) => !session.meta.archived)
    if (rows.length === 0) return
    const at = rows.findIndex((session) => session.id === params.id)
    const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + delta))]
    if (next) navigate(`/t/${next.id}`)
  }
  const current = () => app.sessions.find((session) => session.id === params.id)
  /** The sidebar row that has focus, which Enter renames. */
  const focusedRow = () => {
    const row = document.activeElement?.matches("[data-row]") ? document.activeElement : undefined
    const id = row?.closest<HTMLElement>("[data-row-wrap]")?.dataset.id
    return id ? app.sessions.find((item) => item.id === id) : undefined
  }

  useShortcut(appHotkeys["chats.new"], stillKey(() => navigate(`/t/${newThreadId()}`)))
  useShortcut(appHotkeys["chats.previous"], stillKey(() => step(-1)))
  useShortcut(appHotkeys["chats.next"], stillKey(() => step(1)))
  useShortcut(
    appHotkeys["chat.unread"],
    stillKey(() => {
      const session = current()
      if (session) void updateThread(session.id, { unread: !session.meta.unread })
    }),
    { when: () => current() !== undefined },
  )
  useShortcut(
    appHotkeys["chat.rename"],
    () => {
      const session = focusedRow()
      if (!session) return
      holdFrame("hotkey")
      threadAction("rename", session, params.id, navigate)
    },
    { when: () => focusedRow() !== undefined },
  )
  useShortcut(appHotkeys["help.shortcuts"], () => setShortcutsOpen(!open()))

  const bound = (ids: readonly HotkeyId[]) => ids.every((id) => live().has(appHotkeys[id]))

  return (
    <Dialog open={open()} onOpenChange={(next) => setOpen(next)}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div class="flex flex-col">
            <For each={sheet} keyed={false}>
              {(entry) => (
                <div class={cn("flex h-7 items-center justify-between text-body", bound(entry().ids) ? "text-primary" : "text-secondary")} data-hotkeys={entry().ids.join(" ")} data-status={bound(entry().ids) ? "active" : "inactive"}>
                  <span>{entry().label}</span>
                  <Keys keys={keysFor(entry().keys ? [entry().keys!] : entry().ids.map((id) => appHotkeys[id]))} />
                </div>
              )}
            </For>
          </div>
        </DialogPanel>
      </DialogContent>
    </Dialog>
  )
}
