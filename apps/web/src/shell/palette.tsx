import { MAIN_THREAD_ID } from "@tock/protocol"
import { formatForDisplay, createHotkey } from "@tanstack/solid-hotkeys"
import { createEffect, createSignal, For, Show, untrack } from "solid-js"
import { dismissLayers } from "./layers"
import { useNavigate } from "@solidjs/router"
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@tock/ui/dialog"
import { Command, CommandEmpty, CommandFoot, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList, Keys } from "@tock/ui/command"
import { Icon, type IconName } from "@tock/ui/icon"
import { TockIcon } from "@tock/ui/tock-icon"
import { Orb } from "@tock/ui/orb"
import { tokens } from "@tock/tokens"
import { app, newThreadId, plainText, titleOf } from "../state/app"
import { glyphOf } from "../lib/glyph"
import { dirOf } from "../lib/dir"
import { shortTime } from "../lib/time"
import { minute } from "../lib/clock"
import { setShortcutsOpen } from "./shortcuts"
import { appHotkeys, keysFor } from "./hotkeys"

const [open, setOpen] = createSignal(false)
export const setPaletteOpen = setOpen

/** The palette's actions. Search Files and Open Settings stay disabled until those surfaces exist. */
const actions: readonly { value: string; label: string; icon: IconName; keys: readonly string[]; disabled?: boolean }[] = [
  { value: "action:new", label: "New Chat", icon: "note-pencil", keys: keysFor(["chats.new"]) },
  { value: "action:files", label: "Search Files…", icon: "folder-simple", keys: formatForDisplay("Mod+Shift+F", { parts: true }), disabled: true },
  { value: "action:settings", label: "Open Settings…", icon: "gear-six", keys: formatForDisplay("Mod+,", { parts: true }), disabled: true },
  { value: "action:shortcuts", label: "Keyboard Shortcuts", icon: "keyboard", keys: keysFor(["help.shortcuts"]) },
]

/**
 * ⌘K: one sheet on @tock/ui Dialog and Command (Capy's palette metrics, Tock's layout). It stays mounted, so opening is a
 * visibility flip and a focus; chat rows mount in idle batches after boot, never on open.
 */
export function Palette() {
  const navigate = useNavigate()
  const run = (value: string) => {
    setOpen(false)
    if (value === "action:new") return navigate("/t/" + newThreadId())
    if (value === "action:shortcuts") return setShortcutsOpen(true)
    navigate("/t/" + value.slice("chat:".length))
  }
  createHotkey(appHotkeys["chats.search"], () => {
    if (!untrack(open)) dismissLayers()
    setOpen((current) => !current)
  })
  const [shown, setShown] = createSignal<number>(tokens.limit["palette-first"])
  const more = () => {
    const total = app.sessions.length
    setShown((n) => Math.min(Math.max(total, n), n + tokens.limit["palette-batch"]))
    if (untrack(shown) < app.sessions.length) idle(more)
  }
  idle(more)
  createEffect(
    () => app.sessions.length,
    () => void (untrack(shown) < app.sessions.length && idle(more)),
  )
  const sessions = () => app.sessions.filter((session) => !session.meta.archived && session.id !== MAIN_THREAD_ID).slice(0, shown())
  return (
    <Dialog open={open()} onOpenChange={setOpen}>
      <DialogBackdrop />
      <DialogContent keepMounted initialFocus="input" class="max-h-105">
        <DialogTitle class="sr-only">Search or run a command</DialogTitle>
        <Command onAction={(value) => run(String(value))}>
          <CommandInput icon={<Icon name="magnifying-glass" size="menu" />} aria-label="Search or run a command" placeholder="Search or run a command" />
          <CommandList>
            <CommandEmpty>No matches. Try a chat name or a command.</CommandEmpty>
            <CommandGroup>
              <CommandGroupLabel>Actions</CommandGroupLabel>
              <For each={actions} keyed={false}>
                {(action) => (
                  <CommandItem value={action().value} disabled={action().disabled}>
                    <span class="flex size-icon-base flex-none items-center justify-center text-muted-foreground-1">
                      <Icon name={action().icon} size="menu" />
                    </span>
                    <span class="min-w-0 flex-1 truncate" dir="auto">{action().label}</span>
                    <Keys keys={action().keys} />
                  </CommandItem>
                )}
              </For>
            </CommandGroup>
            <Show when={sessions().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>Chats</CommandGroupLabel>
                <For each={sessions()} keyed={(session) => session.id}>
                  {(session) => (
                    <CommandItem value={"chat:" + session().id} keywords={[plainText(session().preview)]}>
                      <span class={"flex size-icon-base flex-none items-center justify-center " + glyphOf(session()).hue}>
                        <TockIcon name={glyphOf(session()).icon} color={glyphOf(session()).tone} size={16} />
                      </span>
                      <span class="min-w-0 flex-1 truncate" dir={dirOf(titleOf(session()))}>{titleOf(session())}</span>
                      <span class="flex-none text-xs text-muted-foreground-2 tabular-nums">
                        <Show when={session().busy} fallback={shortTime(session().updatedAt, minute())}>
                          <Orb status="working" />
                        </Show>
                      </span>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
          </CommandList>
          <CommandFoot hints={[[["↑", "↓"], "Move"], [["↵"], "Open"], [["esc"], "Close"]]} />
        </Command>
      </DialogContent>
    </Dialog>
  )
}

const idle = (fn: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(() => fn(), { timeout: 400 }) : setTimeout(fn))
