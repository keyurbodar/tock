import { behavior } from "~/lib/behavior"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { formatForDisplay, createHotkey } from "@tanstack/solid-hotkeys"
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { hidePeek } from "./peek"
import { setCentreOpen } from "./centre"
import { closeLayers } from "../lib/layers"
import { useNavigate, useParams } from "@solidjs/router"
import { socket } from "../lib/socket"
import { adoptSessions } from "../state/older-settled"
import { Dialog, DialogTitle } from "~/components/ui/dialog"
import { Command, CommandDialogPopup, CommandEmpty, CommandFoot, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandItemIcon, CommandItemTime, CommandItemTitle, CommandList, CommandShortcut } from "~/components/ui/command"
import { Icon, type IconName } from "~/components/ui/icon"
import { TockIcon } from "~/components/ui/tock-icon"
import { Orb } from "~/components/ui/orb"
import { app, newThreadId, plainText, titleOf, type Session } from "../state/app"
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

/** t3code CommandPalette.logic.ts RECENT_THREAD_LIMIT: the chats an empty search lists. */
const RECENT_THREAD_LIMIT = 12
/** Results a typed search lists, from the loaded list and the server's search together. */
const SEARCH_LIMIT = 20

const matches = (session: Session, needle: string) => titleOf(session).toLowerCase().includes(needle) || plainText(session.preview).toLowerCase().includes(needle)

/**
 * ⌘K: one sheet on ~/components/ui Dialog and Command (Capy's palette metrics, Tock's layout). It stays mounted, so opening is a
 * visibility flip and a focus. As t3code's palette: an empty search lists the twelve most recent chats (the open one
 * left out); a typed search lists the loaded chats that match at once and the server's matches as they arrive, so a
 * settled chat the sidebar has not loaded is found too.
 */
export function Palette() {
  const navigate = useNavigate()
  const run = (value: string) => {
    setOpen(false)
    if (value === "action:new") return navigate("/t/" + newThreadId())
    if (value === "action:shortcuts") return setShortcutsOpen(true)
    const id = value.slice("chat:".length)
    adoptSessions(found().sessions.filter((session) => session.id === id))
    navigate("/t/" + id)
  }
  createHotkey(appHotkeys["chats.search"], () => {
    if (!untrack(open)) (hidePeek(), setCentreOpen(false), closeLayers())
    setOpen((current) => !current)
  })
  const params = useParams<{ id?: string }>()
  const [query, setQuery] = createSignal("")
  const [found, setFound] = createSignal<{ query: string; sessions: readonly Session[] }>({ query: "", sessions: [] })
  createEffect(
    () => query().trim().toLowerCase(),
    (needle) => {
      if (!needle) return
      const timer = setTimeout(
        () =>
          void socket.request<Session[]>("session.search", { query: needle, limit: SEARCH_LIMIT }).then(
            (rows) => setFound({ query: needle, sessions: rows }),
            () => undefined,
          ),
        behavior.searchDebounceMs,
      )
      return () => clearTimeout(timer)
    },
  )
  const sessions = createMemo(() => {
    const needle = query().trim().toLowerCase()
    const listed = app.sessions.filter((session) => session.id !== MAIN_THREAD_ID)
    if (!needle) return listed.filter((session) => session.id !== params.id).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, RECENT_THREAD_LIMIT)
    const local = listed.filter((session) => matches(session, needle))
    const known = new Set(local.map((session) => session.id))
    const remote = found().query === needle ? found().sessions.filter((session) => !known.has(session.id) && session.id !== MAIN_THREAD_ID) : []
    return [...local, ...remote].slice(0, SEARCH_LIMIT)
  })
  return (
    <Dialog open={open()} onOpenChange={(next) => (setOpen(next), next || setQuery(""))}>
      <CommandDialogPopup keepMounted>
        <DialogTitle class="sr-only">Search or run a command</DialogTitle>
        <Command query={query()} onQueryChange={(next) => setQuery(next)} onAction={(value) => run(String(value))}>
          <CommandInput icon={<Icon class="size-4" name="magnifying-glass" />} aria-label="Search or run a command" placeholder="Search or run a command" />
          <CommandList>
            <CommandEmpty>No matches. Try a chat name or a command.</CommandEmpty>
            <CommandGroup>
              <CommandGroupLabel>Actions</CommandGroupLabel>
              <For each={actions} keyed={false}>
                {(action) => (
                  <CommandItem value={action().value} disabled={action().disabled}>
                    <CommandItemIcon class="text-muted-foreground">
                      <Icon class="size-4" name={action().icon} />
                    </CommandItemIcon>
                    <CommandItemTitle dir="auto">{action().label}</CommandItemTitle>
                    <CommandShortcut keys={action().keys} />
                  </CommandItem>
                )}
              </For>
            </CommandGroup>
            <Show when={sessions().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>{query().trim() ? "Chats" : "Recent"}</CommandGroupLabel>
                <For each={sessions()} keyed={(session) => session.id}>
                  {(session) => (
                    <CommandItem value={"chat:" + session().id} keywords={[plainText(session().preview)]}>
                      <CommandItemIcon class={glyphOf(session()).hue}>
                        <TockIcon name={glyphOf(session()).icon} color={glyphOf(session()).tone} size={16} />
                      </CommandItemIcon>
                      <CommandItemTitle dir={dirOf(titleOf(session()))}>{titleOf(session())}</CommandItemTitle>
                      <CommandItemTime>
                        <Show when={session().busy} fallback={shortTime(session().updatedAt, minute())}>
                          <Orb status="working" />
                        </Show>
                      </CommandItemTime>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
          </CommandList>
          <CommandFoot hints={[[["↑", "↓"], "Navigate"], [["Enter"], "Open"], [["Esc"], "Close"]]} />
        </Command>
      </CommandDialogPopup>
    </Dialog>
  )
}
