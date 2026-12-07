import { behavior } from "~/lib/behavior"
import { MAIN_THREAD_ID, type WorkspaceSearchHit } from "@tock/protocol"
import { createMemo, createSignal, For, Show } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { useAsyncOptions } from "~/components/ui/async-options"
import { rpc } from "../lib/rpc"
import { Dialog, DialogTitle } from "~/components/ui/dialog"
import { Command, CommandDialogPopup, CommandEmpty, CommandFoot, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandItemIcon, CommandItemTime, CommandItemTitle, CommandList, CommandShortcut, CommandStatus } from "~/components/ui/command"
import { Pressable } from "~/components/ui/button"
import { useShortcut } from "~/components/ui/shortcuts"
import { Icon, type IconName } from "~/components/ui/icon"
import { Orb } from "~/components/ui/orb"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { MAKE_KINDS, openFile, openPage, openTask, openWorkspaceFile, workspace } from "../state/workspace"
import { buildWorkspaceTree, flattenWorkspaceTree, formatFileSize, formatWorkspaceBreadcrumb } from "../state/workspace-tree"
import { TaskMark } from "./panes"
import { app, newThreadId, plainText, selectedChat, titleOf, warmSync, type Session } from "../state/app"
import { glyphOf } from "../lib/glyph"
import { dirOf } from "../lib/dir"
import { shortTime } from "../lib/time"
import { minute } from "../lib/clock"
import { setShortcutsOpen } from "./shortcuts"
import { appHotkeys } from "./hotkeys"

type PaletteMode = "all" | "files"

interface PaletteFileItem {
  readonly key: string
  readonly value: string
  readonly source: "workspace" | "file"
  readonly id: string
  readonly name: string
  readonly folderBreadcrumb: string
  readonly breadcrumb: string
  readonly sizeLabel: string
  readonly snippet?: string
  readonly serverMatched: boolean
}

const [open, setOpen] = createSignal(false)
const [mode, setMode] = createSignal<PaletteMode>("all")
export const setPaletteOpen = (next: boolean) => {
  if (next) setMode("all")
  setOpen(next)
}

/** The palette's actions. Open Settings stays disabled until that surface exists. */
const actions: readonly { value: string; label: string; icon: IconName; keys: string; disabled?: boolean }[] = [
  { value: "action:new", label: "New Chat", icon: "note-pencil", keys: appHotkeys["chats.new"] },
  { value: "action:files", label: "Search Files…", icon: "folder-simple", keys: appHotkeys["files.search"] },
  { value: "action:settings", label: "Open Settings…", icon: "gear-six", keys: "Mod+,", disabled: true },
  { value: "action:shortcuts", label: "Keyboard Shortcuts", icon: "keyboard", keys: appHotkeys["help.shortcuts"] },
]

/** t3code CommandPalette.logic.ts RECENT_THREAD_LIMIT: the chats an empty search lists. */
const RECENT_THREAD_LIMIT = 12
/** The tasks an empty search lists. */
const RECENT_TASK_LIMIT = 6
/** Results the server's search returns for a typed search. */
const SEARCH_LIMIT = 20

/**
 * ⌘K: one sheet on ~/components/ui Dialog and Command (Duet's search dialog, Tock's layout). It stays mounted, so opening is a
 * visibility flip and a focus. As t3code's palette: an empty search lists the twelve most recent chats (the open one
 * left out); a typed search ranks the loaded chats with Command's own fuzzy filter and adds the server's matches as they
 * arrive, so a settled chat the sidebar has not loaded, or one whose match is in its messages, is found too.
 * ⌘⇧F enters Files mode directly to navigate unified workspace + uploaded files with folder breadcrumbs.
 */
export function Palette() {
  const navigate = useNavigate()
  const params = useParams<{ id?: string }>()
  const [query, setQuery] = createSignal("")
  const found = useAsyncOptions<Session>(
    async (text, { signal }) => {
      const needle = text.trim().toLowerCase()
      if (!needle || mode() === "files") return []
      const result = await rpc.call("session.search", { query: needle, limit: SEARCH_LIMIT })
      signal.throwIfAborted()
      return (result.threads as unknown as Session[]).filter((session) => session.id !== MAIN_THREAD_ID)
    },
    { debounce: behavior.searchDebounceMs, minLength: 1 },
  )
  const foundFiles = useAsyncOptions<WorkspaceSearchHit>(
    async (text, { signal }) => {
      const needle = text.trim()
      if (!needle) return []
      const result = await rpc.call("workspace.search", { query: needle, limit: SEARCH_LIMIT })
      signal.throwIfAborted()
      return [...result.hits]
    },
    { debounce: behavior.searchDebounceMs, minLength: 1 },
  )
  const search = (next: string) => {
    setQuery(next)
    found.setQuery(next)
    foundFiles.setQuery(next)
  }
  const show = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setMode("all")
      search("")
    }
  }
  const openFilesMode = () => {
    setMode("files")
    search("")
    setOpen(true)
    queueMicrotask(() => input?.focus())
  }
  const exitFilesMode = () => {
    setMode("all")
    search("")
    queueMicrotask(() => input?.focus())
  }
  const run = (value: string) => {
    if (value === "action:files") {
      openFilesMode()
      return
    }
    show(false)
    if (value === "action:new") return navigate("/t/" + newThreadId())
    if (value === "action:shortcuts") return setShortcutsOpen(true)
    if (value.startsWith("wsfile:")) return openWorkspaceFile(value.slice("wsfile:".length))
    if (value.startsWith("file:")) return openFile(value.slice("file:".length))
    if (value.startsWith("task:")) return openTask(value.slice("task:".length))
    if (value.startsWith("page:")) return openPage(value.slice("page:".length))
    const id = value.slice("chat:".length)
    warmSync(id)
    navigate("/t/" + id)
  }

  let input: HTMLInputElement | undefined
  useShortcut(appHotkeys["chats.search"], () => {
    setMode("all")
    show(true)
  })
  useShortcut(appHotkeys["files.search"], () => openFilesMode())
  // The sheet is modal, which pauses the page's shortcuts; these belong to the sheet so the same keys toggle it.
  useShortcut(appHotkeys["chats.search"], () => show(false), { layer: () => input })
  useShortcut(
    appHotkeys["files.search"],
    () => (mode() === "files" ? show(false) : openFilesMode()),
    { layer: () => input },
  )

  const typed = () => query().trim() !== ""
  const filesOnly = () => mode() === "files"
  /** What the server matched, by id: its match may be in a chat's messages, which the fuzzy filter cannot see. */
  const matched = createMemo(() => new Set(found.items.map((session) => session.id)))
  const sessions = createMemo(() => {
    if (!open() || filesOnly()) return []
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
  const tasks = createMemo(() => (open() && !filesOnly() ? (typed() ? workspace.tasks : workspace.tasks.slice(0, RECENT_TASK_LIMIT)) : []))
  const pages = createMemo(() => (open() && !filesOnly() ? workspace.changed : []))

  const localFiles = createMemo(() => {
    if (!open()) return []
    const tree = buildWorkspaceTree({
      workspaceFiles: workspace.workspaceFiles,
      files: workspace.files,
      sessions: app.sessions,
      currentChannelId: selectedChat(),
    })
    return flattenWorkspaceTree(tree)
  })

  const fileItems = createMemo((): PaletteFileItem[] => {
    if (!open()) return []
    if (!filesOnly() && !typed()) return []
    const serverByKey = new Map<string, WorkspaceSearchHit>()
    for (const hit of foundFiles.items) {
      serverByKey.set(`${hit.source}:${hit.id}`, hit)
    }

    const out: PaletteFileItem[] = []
    const seen = new Set<string>()
    for (const ref of localFiles()) {
      const key = `${ref.source}:${ref.id}`
      seen.add(key)
      const serverHit = serverByKey.get(key)
      out.push({
        key,
        value: ref.source === "workspace" ? `wsfile:${ref.path}` : `file:${ref.id}`,
        source: ref.source,
        id: ref.id,
        name: ref.name,
        folderBreadcrumb: ref.folderBreadcrumb,
        breadcrumb: ref.breadcrumb,
        sizeLabel: ref.source === "workspace" ? formatFileSize(ref.size) : ref.meta,
        snippet: serverHit?.snippet,
        serverMatched: serverHit !== undefined,
      })
    }

    for (const hit of foundFiles.items) {
      const key = `${hit.source}:${hit.id}`
      if (seen.has(key)) continue
      seen.add(key)
      const folderBreadcrumb = formatWorkspaceBreadcrumb(
        { folder: hit.folder, channelId: hit.channelId },
        app.sessions,
      )
      out.push({
        key,
        value: hit.source === "workspace" ? `wsfile:${hit.id}` : `file:${hit.id}`,
        source: hit.source,
        id: hit.id,
        name: hit.name,
        folderBreadcrumb,
        breadcrumb: `${folderBreadcrumb} › ${hit.name}`,
        sizeLabel: formatFileSize(hit.size),
        snippet: hit.snippet,
        serverMatched: true,
      })
    }
    return out
  })

  const fileKeywords = (item: PaletteFileItem) => [
    item.folderBreadcrumb,
    item.breadcrumb,
    ...(item.snippet ? [item.snippet] : []),
    ...(item.serverMatched && typed() ? [query()] : []),
  ]

  const combinedStatus = () =>
    found.status === "loading" || foundFiles.status === "loading" ? "loading" : "idle"

  const onInputKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === "Backspace" && filesOnly() && query() === "") {
      e.preventDefault()
      exitFilesMode()
      return
    }
    if (e.key === "Escape" && filesOnly()) {
      e.preventDefault()
      e.stopPropagation()
      exitFilesMode()
    }
  }

  return (
    <Dialog open={open()} onOpenChange={show}>
      <CommandDialogPopup keepMounted>
        <DialogTitle class="sr-only">{filesOnly() ? "Search files" : "Search or run a command"}</DialogTitle>
        <Command query={query()} onQueryChange={search} status={combinedStatus()} onAction={(value) => run(String(value))}>
          <CommandInput
            ref={(el: HTMLInputElement) => (input = el)}
            icon={<Icon class="size-4" name={filesOnly() ? "folder-simple" : "magnifying-glass"} />}
            badge={
              <Show when={filesOnly()}>
                <span class="inline-flex h-6 items-center gap-1 rounded-md bg-fill-secondary px-2 text-caption font-control text-primary">
                  Files
                  <Pressable
                    aria-label="Exit files mode"
                    class="grid size-3.5 place-items-center rounded-xs text-secondary hover:text-primary"
                    onClick={exitFilesMode}
                  >
                    <Icon class="size-3" name="x" />
                  </Pressable>
                </span>
              </Show>
            }
            onKeyDown={onInputKeyDown}
            aria-label={filesOnly() ? "Search files" : "Search or run a command"}
            placeholder={filesOnly() ? "Search files by name, folder, or content…" : "Search or run a command"}
          />
          <CommandStatus>{(state) => (state.loading ? "Searching…" : null)}</CommandStatus>
          <CommandEmpty>
            {(state) =>
              state.empty && !state.loading
                ? filesOnly()
                  ? "No files match your search."
                  : "No matches. Try a channel name, file, or command."
                : null
            }
          </CommandEmpty>
          <CommandList>
            <Show when={!filesOnly()}>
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
            </Show>
            <Show when={fileItems().length > 0}>
              <CommandGroup>
                <CommandGroupLabel>Files</CommandGroupLabel>
                <For each={fileItems()} keyed={(item) => item.key}>
                  {(item) => (
                    <CommandItem value={item().value} label={item().name} keywords={fileKeywords(item())}>
                      <CommandItemIcon>
                        <PierreEntryIcon pathValue={item().name} kind="file" class="size-4" />
                      </CommandItemIcon>
                      <CommandItemTitle dir="auto">{item().name}</CommandItemTitle>
                      <span class="min-w-0 max-w-[45%] truncate text-caption text-secondary">{item().folderBreadcrumb}</span>
                      <CommandItemTime>{item().sizeLabel}</CommandItemTime>
                    </CommandItem>
                  )}
                </For>
              </CommandGroup>
            </Show>
            <Show when={!filesOnly()}>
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
            </Show>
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
          <CommandFoot
            hints={
              filesOnly()
                ? [[["↑", "↓"], "Navigate"], [["Enter"], "Open"], [["Esc"], "Exit files"]]
                : [[["↑", "↓"], "Navigate"], [["Enter"], "Open"], [["Esc"], "Close"]]
            }
          />
        </Command>
      </CommandDialogPopup>
    </Dialog>
  )
}
