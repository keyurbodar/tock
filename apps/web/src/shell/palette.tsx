import { behavior } from "~/lib/behavior"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {  createHotkey } from "@tanstack/solid-hotkeys"
import { createEffect, createMemo, createSignal, For, Show, untrack } from "solid-js"
import { closeLayers } from "../lib/layers"
import { useNavigate, useParams } from "@solidjs/router"
import { rpc } from "../lib/rpc"
import { Dialog, DialogTitle } from "~/components/ui/dialog"
import { Command, CommandDialogPopup, CommandEmpty, CommandInput, CommandItem, CommandItemIcon, CommandList } from "~/components/ui/command"
import { MAKE_KINDS, fixtureChanged } from "../fixtures/workspace"
import { openPage, openTask, workspace } from "../state/workspace"
import { TaskMark } from "./panes"
import { Icon } from "~/components/ui/icon"
import { app, plainText, titleOf, warmSync, type Session } from "../state/app"
import { glyphOf } from "../lib/glyph"
import { appHotkeys } from "./hotkeys"

const [open, setOpen] = createSignal(false)
export const setPaletteOpen = setOpen

/** t3code CommandPalette.logic.ts RECENT_THREAD_LIMIT: the chats an empty search lists. */
const RECENT_THREAD_LIMIT = 12
/** Results a typed search lists, from the loaded list and the server's search together. */
const SEARCH_LIMIT = 20

const matches = (session: Session, needle: string) => titleOf(session).toLowerCase().includes(needle) || plainText(session.preview).toLowerCase().includes(needle)

/** A result's line, as Duet's: the title, then " · " and the kind in secondary (a task's "Needs input" in accent). */
function Kind(props: { title: string; kind?: string; note?: string }) {
  return (
    <span class="min-w-0 flex-1 truncate text-body text-primary">
      {props.title}
      <Show when={props.note}>
        <span class="text-secondary"> · </span>
        <span class="text-accent">{props.note}</span>
      </Show>
      <Show when={props.kind}>
        <span class="text-secondary"> · {props.kind}</span>
      </Show>
    </span>
  )
}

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
    if (value.startsWith("task:")) return openTask(value.slice("task:".length))
    if (value.startsWith("page:")) return openPage(value.slice(5))
    if (value === "main") return navigate("/t/" + MAIN_THREAD_ID)
    const id = value.slice("chat:".length)
    warmSync(id)
    navigate("/t/" + id)
  }
  createHotkey(appHotkeys["chats.search"], () => {
    if (!untrack(open)) closeLayers()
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
          void rpc.call("session.search", { query: needle, limit: SEARCH_LIMIT }).then(
            (found) => setFound({ query: needle, sessions: found.threads as unknown as Session[] }),
            () => undefined,
          ),
        behavior.searchDebounceMs,
      )
      return () => clearTimeout(timer)
    },
  )
  const sessions = createMemo(() => {
    if (!open()) return []
    const needle = query().trim().toLowerCase()
    const listed = app.sessions.filter((session) => session.id !== MAIN_THREAD_ID)
    if (!needle) return listed.filter((session) => session.id !== params.id).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, RECENT_THREAD_LIMIT)
    const local = listed.filter((session) => matches(session, needle))
    const known = new Set(local.map((session) => session.id))
    const remote = found().query === needle ? found().sessions.filter((session) => !known.has(session.id) && session.id !== MAIN_THREAD_ID) : []
    return [...local, ...remote].slice(0, SEARCH_LIMIT)
  })
  const needle = () => query().trim().toLowerCase()
  const tasks = createMemo(() => (open() ? workspace.tasks.filter((task) => !needle() || task.title.toLowerCase().includes(needle())).slice(0, 6) : []))
  const pages = createMemo(() => (open() ? fixtureChanged.filter((page) => !needle() || page.title.toLowerCase().includes(needle())) : []))
  return (
    <Dialog open={open()} onOpenChange={(next) => (setOpen(next), next || setQuery(""))}>
      <CommandDialogPopup keepMounted>
        <DialogTitle class="sr-only">Search</DialogTitle>
        <Command query={query()} onQueryChange={(next) => setQuery(next)} onAction={(value) => run(String(value))}>
          <CommandInput aria-label="Search channels, tasks, and pages" placeholder="Search channels, tasks, and pages" />
          <CommandList>
            <CommandEmpty>Nothing matches that.</CommandEmpty>
            <For each={tasks()} keyed={(task) => task.id}>
              {(task) => (
                <CommandItem value={"task:" + task().id}>
                  <CommandItemIcon>
                    <span class="grid size-5 place-items-center">
                      <TaskMark status={task().status} />
                    </span>
                  </CommandItemIcon>
                  <Kind title={task().title} kind="Task" note={task().status === "needs-input" ? "Needs input" : undefined} />
                </CommandItem>
              )}
            </For>
            <For each={sessions()} keyed={(session) => session.id}>
              {(session) => (
                <CommandItem value={"chat:" + session().id} keywords={[plainText(session().preview)]}>
                  <CommandItemIcon class={glyphOf(session()).hue}>
                    <Icon name={glyphOf(session()).icon} variant="duet" class="size-5" />
                  </CommandItemIcon>
                  <Kind title={titleOf(session())} kind="Channel" />
                </CommandItem>
              )}
            </For>
            <Show when={!query().trim() || "main channel everything".includes(query().trim().toLowerCase())}>
              <CommandItem value="main">
                <CommandItemIcon class="text-channel-clay-ink">
                  <Icon name="layers" class="size-5 [--icon-fill-opacity:0.3] [--icon-fill:currentColor]" />
                </CommandItemIcon>
                <Kind title="Main channel" />
              </CommandItem>
            </Show>
            <For each={pages()} keyed={(page) => page.id}>
              {(page) => (
                <CommandItem value={"page:" + page().id}>
                  <CommandItemIcon class="text-secondary">
                    <Icon name={page().type === "File" ? "file-text" : (MAKE_KINDS.find((kind) => kind.kind === page().type)?.icon ?? "file-text")} class="size-5" />
                  </CommandItemIcon>
                  <Kind title={page().title} kind="Page" />
                </CommandItem>
              )}
            </For>
          </CommandList>
        </Command>
      </CommandDialogPopup>
    </Dialog>
  )
}
