import { createSignal, For, untrack } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { Dialog, DialogContent, DialogHeader, DialogPanel, DialogTitle } from "~/components/ui/dialog"
import { Keys } from "~/components/ui/command"
import { cn } from "~/lib/utils"
import { createAppHotkeyList, createHotkey } from "@tanstack/solid-hotkeys"
import { app, newThreadId } from "../state/app"
import { threadAction, selected, setSelected } from "./thread-menu"
import { hidePeek, peeking } from "./peek"
import { layersOpen } from "../lib/layers"
import { centreOpen } from "./centre"
import { undoNewestRow } from "./thread-menu"
import { appHotkeys, keysFor, sheet, typing } from "./hotkeys"
import { holdFrame, stillKey } from "./resize"

const [open, setOpen] = createSignal(false)
export const setShortcutsOpen = setOpen

/** Binds the app-wide shortcuts from the registry in ./hotkeys and renders the sheet from the same registry. */
export function Shortcuts() {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()
  const live = untrack(createAppHotkeyList)

  const step = (delta: number) => {
    const rows = app.sessions.filter((session) => !session.meta.archived)
    if (rows.length === 0) return
    const at = rows.findIndex((session) => session.id === params.id)
    const next = rows[at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + delta))]
    if (next) navigate(`/t/${next.id}`)
  }
  const current = () => app.sessions.find((session) => session.id === params.id)
  const onChat = (action: "archive" | "unread") => (event: KeyboardEvent) => {
    const session = current()
    if (!session || event.shiftKey) return
    event.preventDefault()
    holdFrame("hotkey")
    threadAction(action, session, params.id, navigate)
  }

  createHotkey(appHotkeys["chats.new"], stillKey(() => navigate(`/t/${newThreadId()}`)))
  createHotkey(appHotkeys["chats.previous"], stillKey(() => step(-1)))
  createHotkey(appHotkeys["chats.next"], stillKey(() => step(1)))
  createHotkey(appHotkeys["chat.archive"], onChat("archive"))
  createHotkey(appHotkeys["chat.unread"], onChat("unread"))
  createHotkey(appHotkeys["chat.rename"], (event) => {
    const row = event.target instanceof HTMLElement && event.target.matches("[data-row]") ? event.target : undefined
    const id = row?.closest<HTMLElement>("[data-row-wrap]")?.dataset.id
    const session = id ? app.sessions.find((item) => item.id === id) : undefined
    if (!session || event.isComposing) return
    event.preventDefault()
    holdFrame("hotkey")
    threadAction("rename", session, params.id, navigate)
  })
  createHotkey(
    appHotkeys["layer.escape"],
    (event) => {
      if (event.isComposing || event.defaultPrevented) return
      if (!selected().length && !peeking()) return
      holdFrame("hotkey")
      if (selected().length) return setSelected([])
      hidePeek()
    },
    () => ({ enabled: !layersOpen() && !centreOpen() }),
  )
  createHotkey(appHotkeys["toast.undo"], (event) => {
    if (typing(event.target) || event.shiftKey) return
    holdFrame("hotkey")
    if (undoNewestRow()) event.preventDefault()
  })
  createHotkey(appHotkeys["help.shortcuts"], (event) => {
    if (typing(event.target) || event.metaKey || event.ctrlKey) return
    event.preventDefault()
    setOpen((value) => !value)
  })

  const status = (ids: readonly string[]) => (ids.every((id) => live().find((item) => item.appHotkey.id === id)?.status === "active") ? "active" : "inactive")

  return (
    <Dialog modal="trap-focus" open={open()} onOpenChange={(next) => setOpen(next)}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div class="flex flex-col">
            <For each={sheet} keyed={false}>
              {(entry) => (
                <div class={cn("flex h-7 items-center justify-between text-sm", status(entry().ids) === "active" ? "text-fg" : "text-fg-muted")} data-hotkeys={entry().ids.join(" ")} data-status={status(entry().ids)}>
                  <span>{entry().label}</span>
                  <Keys keys={entry().keys ?? keysFor(entry().ids)} />
                </div>
              )}
            </For>
          </div>
        </DialogPanel>
      </DialogContent>
    </Dialog>
  )
}
