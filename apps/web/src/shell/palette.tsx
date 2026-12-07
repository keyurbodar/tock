import { behavior } from "~/lib/behavior"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { useAsyncOptions } from "~/components/ui/async-options"
import { useDomainInvalidation } from "~/lib/live-sync"
import { rpc } from "../lib/rpc"
import { Dialog, DialogTitle } from "~/components/ui/dialog"
import { Command, CommandDialogPopup, CommandEmpty, CommandFoot, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandItemIcon, CommandItemTime, CommandItemTitle, CommandList, CommandShortcut, CommandStatus } from "~/components/ui/command"
import { useShortcut } from "~/components/ui/shortcuts"
import { Icon, type IconName } from "~/components/ui/icon"
import { Orb } from "~/components/ui/orb"
import { MAKE_KINDS, openPage, openRightTab, openTask, selectRightTab, setWorkspace, workspace } from "../state/workspace"
import { TaskMark } from "./panes"
import { app, newThreadId, plainText, titleOf, warmSync, type Session } from "../state/app"
import { glyphOf } from "../lib/glyph"
import { dirOf } from "../lib/dir"
import { shortTime } from "../lib/time"
import { minute } from "../lib/clock"
import { setShortcutsOpen } from "./shortcuts"
import { appHotkeys } from "./hotkeys"

const [open, setOpen] = createSignal(false)
export const setPaletteOpen = (next: boolean) => setOpen(next)

/** The palette's actions. Open Settings stays disabled until that surface exists. */
const actions: readonly { value: string; label: string; icon: IconName; keys: string; disabled?: boolean }[] = [
  { value: "action:new", label: "New Chat", icon: "note-pencil", keys: appHotkeys["chats.new"] },
  { value: "action:settings", label: "Open Settings…", icon: "gear-six", keys: "Mod+,", disabled: true },
  { value: "action:shortcuts", label: "Keyboard Shortcuts", icon: "keyboard", keys: appHotkeys["help.shortcuts"] },
]

/** t3code CommandPalette.logic.ts RECENT_THREAD_LIMIT: the chats an empty search lists. */
const RECENT_THREAD_LIMIT = 12
/** The tasks an empty search lists. */
const RECENT_TASK_LIMIT = 6
/** The artifacts and files an empty search lists. */
const RECENT_ARTIFACT_LIMIT = 6
const RECENT_FILE_LIMIT = 6
const RECENT_SCHEDULE_LIMIT = 4
/** Results the server's search returns for a typed search. */
const SEARCH_LIMIT = 20

/**
 * ⌘K: one sheet on ~/components/ui Dialog and Command (Duet's search dialog, Tock's layout). It stays mounted, so opening is a
 * visibility flip and a focus. As t3code's palette: an empty search lists the twelve most recent chats (the open one
 * left out); a typed search ranks the loaded chats with Command's own fuzzy filter and adds the server's matches as they
 * arrive, so a settled chat the sidebar has not loaded, or one whose match is in its messages, is found too.
 */
export function Palette() {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()
  const [query, setQuery] = createSignal("")
  const found = useAsyncOptions<Session>(
    async (text, { signal }) => {
      const needle = text.trim().toLowerCase()
      if (!needle) return []
      const result = await rpc.call("session.search", { query: needle, limit: SEARCH_LIMIT })
      signal.throwIfAborted()
      return (result.threads as unknown as Session[]).filter((session) => session.id !== MAIN_THREAD_ID)
    },
    { debounce: behavior.searchDebounceMs, minLength: 1 },
  )
  const search = (next: string) => {
    setQuery(next)
    found.setQuery(next)
  }
  const show = (next: boolean) => {
    setOpen(next)
    if (!next) search("")
  }
  const run = (value: string) => {
    show(false)
    if (value === "action:new") return navigate("/t/" + newThreadId())
    if (value === "action:shortcuts") return setShortcutsOpen(true)
    if (value.startsWith("task:")) return openTask(value.slice("task:".length))
    if (value.startsWith("page:")) return openPage(value.slice("page:".length))
    if (value.startsWith("artifact:")) {
      const artifactId = value.slice("artifact:".length)
      const artifact = workspace.artifacts.find((item) => item.id === artifactId)
      return openRightTab({
        id: `artifact:${artifactId}`,
        kind: "artifact",
        title: artifact?.title ?? "Artifact",
        subtitle: artifact?.kind,
        icon: "sparkle",
        artifactId,
      })
    }
    if (value.startsWith("wsfile:")) {
      const filePath = value.slice("wsfile:".length)
      const name = filePath.split("/").filter(Boolean).at(-1) || filePath
      return openRightTab({
        id: `file:${filePath}`,
        kind: "file",
        title: name,
        subtitle: filePath,
        filePath,
      })
    }
    if (value.startsWith("file:")) {
      const fileId = value.slice("file:".length)
      const file = workspace.files.find((item) => item.id === fileId)
      if (!file) return selectRightTab("files")
      return openRightTab({
        id: `file:${file.id}`,
        kind: "file",
        title: file.name,
        subtitle: file.meta,
        fileUrl: `/api/files/${encodeURIComponent(file.id)}`,
        mime: file.mime,
      })
    }
    if (value.startsWith("schedule:")) {
      setWorkspace({ tab: "scheduled" })
      return selectRightTab("tasks")
    }
    const id = value.slice("chat:".length)
    warmSync(id)
    navigate("/t/" + id)
  }

  // Keep server-backed typed thread search live while the palette is open.
  useDomainInvalidation(
    "threads",
    () => {
      const current = query().trim()
      if (!current) return
      found.setQuery("")
      found.setQuery(current)
    },
    { enabled: () => open() && typed() },
  )

  let input: HTMLInputElement | undefined
  useShortcut(appHotkeys["chats.search"], () => show(true))
  // The sheet is modal, which pauses the page's shortcuts; these belong to the sheet so the same keys toggle it.
  useShortcut(appHotkeys["chats.search"], () => show(false), { layer: () => input })

  const typed = () => query().trim() !== ""
  /** What the server matched, by id: its match may be in a chat's messages, which the fuzzy filter cannot see. */
  const matched = createMemo(() => new Set(found.items.map((session) => session.id)))
  const sessions = createMemo(() => {
    if (!open()) return []
    const loaded = app.sessions.filter((session) => session.id !== MAIN_THREAD_ID)
    if (!typed()) {
      const others = loaded.filter((session) => session.id !== params.id)
      const list = others.length > 0 ? others : loaded
      return [...list].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, RECENT_THREAD_LIMIT)
    }
    const known = new Set(loaded.map((session) => session.id))
    return [...loaded, ...found.items.filter((session) => !known.has(session.id))]
  })
  /** The words Command's filter matches a chat on beside its title. A chat the server found carries the search itself, so the filter keeps it. */
  const keywords = (session: Session) => [plainText(session.preview), ...(matched().has(session.id) ? [query()] : [])]
  const tasks = createMemo(() => (open() ? (typed() ? workspace.tasks : workspace.tasks.slice(0, RECENT_TASK_LIMIT)) : []))
  const artifacts = createMemo(() =>
    open() ? (typed() ? workspace.artifacts : workspace.artifacts.slice(0, RECENT_ARTIFACT_LIMIT)) : [],
  )
  const paletteFiles = createMemo(() => {
    if (!open()) return []
    const items: {
      readonly value: string
      readonly label: string
      readonly detail: string
      readonly keywords: readonly string[]
      readonly updatedAt: number
    }[] = []
    for (const entry of workspace.workspaceFiles) {
      const name = entry.path.split("/").filter(Boolean).at(-1) || entry.path
      items.push({
        value: `wsfile:${entry.path}`,
        label: name,
        detail: entry.path,
        keywords: [entry.path],
        updatedAt: entry.updatedAt,
      })
    }
    for (const file of workspace.files) {
      items.push({
        value: `file:${file.id}`,
        label: file.name,
        detail: file.meta,
        keywords: [file.kind, file.meta],
        updatedAt: file.updatedAt ?? 0,
      })
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt)
    return typed() ? items : items.slice(0, RECENT_FILE_LIMIT)
  })
  const schedules = createMemo(() =>
    open() ? (typed() ? workspace.schedules : workspace.schedules.slice(0, RECENT_SCHEDULE_LIMIT)) : [],
  )
  const pages = createMemo(() => {
    if (!open()) return []
    const artifactIds = new Set(workspace.artifacts.map((item) => item.id))
    return workspace.changed.filter((item) => !artifactIds.has(item.id))
  })

  return (
    <Dialog open={open()} onOpenChange={show}>
      <CommandDialogPopup keepMounted>
        <DialogTitle class="sr-only">Search or run a command</DialogTitle>
        <Command query={query()} onQueryChange={search} status={found.status === "loading" ? "loading" : "idle"} onAction={(value) => run(String(value))}>
          <CommandInput
            ref={(el: HTMLInputElement) => (input = el)}
            icon={<Icon class="size-4" name="magnifying-glass" />}
            aria-label="Search or run a command"
            placeholder="Search or run a command"
          />
          <CommandStatus>{(state) => (state.loading ? "Searching…" : null)}</CommandStatus>
          <CommandEmpty>
            {(state) => (state.empty && !state.loading ? "No matches. Try a channel name or command." : null)}
          </CommandEmpty>
          <CommandList>
            <CommandGroup>
              <CommandGroupLabel>Actions</CommandGroupLabel>
              <For each={actions} keyed={false}>
                {(action) => (
                  <CommandItem value={action().value} label={action().label} disabled={action().disabled}>
                    <CommandItemIcon>
                      <Icon class="size-4" name={action().icon} />
                    </CommandItemIcon>
                    <CommandItemTitle dir="auto">{action().label}</CommandItemTitle>
                    <CommandShortcut keys={action().keys} />
                  </CommandItem>
                )}
              </For>
            </CommandGroup>
            <CommandGroup>
              <CommandGroupLabel>{typed() ? "Channels" : "Recent"}</CommandGroupLabel>
              <For each={sessions()} keyed={(session) => session.id}>
                {(session) => (
                  <CommandItem value={"chat:" + session().id} label={titleOf(session())} keywords={keywords(session())}>
                    <CommandItemIcon class={glyphOf(session()).hue}>
                      <Icon name={glyphOf(session()).icon} variant="duet" class="size-4" />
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
              <CommandItem value={"chat:" + MAIN_THREAD_ID} label="Everything" keywords={["main", "channel"]}>
                <CommandItemIcon class="text-channel-clay-ink">
                  <Icon name="layers" class="size-4 [--icon-fill-opacity:0.3] [--icon-fill:currentColor]" />
                </CommandItemIcon>
                <CommandItemTitle>Everything</CommandItemTitle>
              </CommandItem>
            </CommandGroup>
            <Show when={tasks().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>Tasks</CommandGroupLabel>
                <For each={tasks()} keyed={(task) => task.id}>
                  {(task) => (
                    <CommandItem value={"task:" + task().id} label={task().title}>
                      <CommandItemIcon>
                        <TaskMark status={task().status} />
                      </CommandItemIcon>
                      <CommandItemTitle dir={dirOf(task().title)}>{task().title}</CommandItemTitle>
                      <Show when={task().status === "needs-input"}>
                        <span class="shrink-0 text-caption text-accent">Needs input</span>
                      </Show>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
            <Show when={artifacts().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>Artifacts</CommandGroupLabel>
                <For each={artifacts()} keyed={(artifact) => artifact.id}>
                  {(artifact) => (
                    <CommandItem value={"artifact:" + artifact().id} label={artifact().title} keywords={[artifact().kind, artifact().slug]}>
                      <CommandItemIcon>
                        <Icon name="sparkle" class="size-4" />
                      </CommandItemIcon>
                      <CommandItemTitle dir={dirOf(artifact().title)}>{artifact().title}</CommandItemTitle>
                      <CommandItemTime>{shortTime(artifact().updatedAt, minute())}</CommandItemTime>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
            <Show when={paletteFiles().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>Files</CommandGroupLabel>
                <For each={paletteFiles()} keyed={(item) => item.value}>
                  {(item) => (
                    <CommandItem value={item().value} label={item().label} keywords={[...item().keywords]}>
                      <CommandItemIcon>
                        <Icon name="file-text" class="size-4" />
                      </CommandItemIcon>
                      <CommandItemTitle dir={dirOf(item().label)}>{item().label}</CommandItemTitle>
                      <span class="max-w-44 shrink-0 truncate text-caption text-muted">{item().detail}</span>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
            <Show when={schedules().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>Schedules</CommandGroupLabel>
                <For each={schedules()} keyed={(entry) => entry.id}>
                  {(entry) => (
                    <CommandItem value={"schedule:" + entry().id} label={entry().name} keywords={[entry().humanSchedule, entry().cron]}>
                      <CommandItemIcon>
                        <Icon name="clock" class="size-4" />
                      </CommandItemIcon>
                      <CommandItemTitle dir={dirOf(entry().name)}>{entry().name}</CommandItemTitle>
                      <span class="shrink-0 text-caption text-muted">{entry().humanSchedule}</span>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
            <Show when={pages().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>Pages</CommandGroupLabel>
                <For each={pages()} keyed={(page) => page.id}>
                  {(page) => (
                    <CommandItem value={"page:" + page().id} label={page().title}>
                      <CommandItemIcon>
                        <Icon name={MAKE_KINDS.find((kind) => kind.kind === page().type)?.icon ?? "file-text"} class="size-4" />
                      </CommandItemIcon>
                      <CommandItemTitle dir={dirOf(page().title)}>{page().title}</CommandItemTitle>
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
