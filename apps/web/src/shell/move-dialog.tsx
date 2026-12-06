import { createMemo, createSignal, For, Show } from "solid-js"
import { Dialog, DialogTitle } from "~/components/ui/dialog"
import { Command, CommandDialogPopup, CommandFoot, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from "~/components/ui/command"
import { Icon } from "~/components/ui/icon"
import { app, titleOf, updateThread } from "../state/app"
import { moving, setMoving } from "./thread-menu"
import { ackOn } from "../lib/ack"

interface Choice {
  readonly key: string
  readonly name: string
  readonly count: number
  readonly fresh: boolean
}

/** Move to…: a folder picker on t3code's CommandDialogPopup and Command, with a New Folder row for a name that does not exist yet. */
const plurals = new Intl.PluralRules()
const chats = (count: number) => (plurals.select(count) === "one" ? "# chat" : "# chats").replace("#", count.toLocaleString())

export function MoveDialog() {
  const [query, setQuery] = createSignal("")
  const choices = createMemo<Choice[]>(() => {
    const counts = new Map<string, number>()
    for (const session of app.sessions) if (session.meta.folder) counts.set(session.meta.folder, (counts.get(session.meta.folder) ?? 0) + 1)
    const q = query().trim()
    const hits = [...counts].filter(([name]) => name.toLowerCase().includes(q.toLowerCase())).map(([name, count]) => ({ key: "f:" + name, name, count, fresh: false }))
    const exact = hits.some((hit) => hit.name.toLowerCase() === q.toLowerCase())
    return q && !exact ? [...hits, { key: "n:" + q, name: q, count: 0, fresh: true }] : hits
  })
  const close = () => (setMoving(undefined), setQuery(""))
  const pick = (key: string) => {
    const session = moving()
    const choice = choices().find((c) => c.key === key)
    if (!choice || !session) return
    void updateThread(session.id, { folder: choice.name })
    close()
    // The chat's own row answers once the picker has gone, instead of a toast.
    requestAnimationFrame(() => ackOn(document.querySelector('[data-row-wrap][data-id="' + session.id + '"]'), "Moved " + titleOf(session) + " to " + choice.name))
  }
  return (
    <Dialog open={moving() !== undefined} onOpenChange={(next) => !next && close()}>
      <CommandDialogPopup>
        <DialogTitle class="sr-only">Move to a folder</DialogTitle>
        <Command filter={false} onAction={(value) => pick(String(value))}>
          <CommandInput icon={<Icon class="size-4" name="magnifying-glass" />} aria-label="Folder name" placeholder={"Move “" + titleOf(moving()) + "” to…"} onInput={(e: InputEvent) => setQuery((e.currentTarget as HTMLInputElement).value)} />
          <CommandList>
            <CommandGroup>
              <CommandGroupLabel>Folders</CommandGroupLabel>
              <Show when={choices().length > 0} fallback={<div class="px-2.5 py-3 text-body text-secondary">Type a name to make a folder</div>}>
                <For each={choices()} keyed={(choice) => choice.key}>
                  {(choice) => (
                    <CommandItem value={choice().key}>
                      <span class="flex-none text-secondary">
                        <Icon class="size-4" name={choice().fresh ? "plus" : "folder-simple"} />
                      </span>
                      <span class="min-w-0 flex-1 truncate">{choice().fresh ? "New Folder “" + choice().name + "”" : choice().name}</span>
                      <Show when={!choice().fresh}>
                        <span class="flex-none text-caption text-secondary tabular-nums">{moving()?.meta.folder === choice().name ? "Here now" : chats(choice().count)}</span>
                      </Show>
                    </CommandItem>
                  )}
                </For>
              </Show>
            </CommandGroup>
          </CommandList>
          <CommandFoot hints={[[["↑", "↓"], "Move"], [["↵"], "Choose"], [["esc"], "Close"]]} />
        </Command>
      </CommandDialogPopup>
    </Dialog>
  )
}
