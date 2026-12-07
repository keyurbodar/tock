import { createMemo, createSignal, For, Show } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { Button, IconButton, Pressable } from "~/components/ui/button"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "~/components/ui/empty"
import { Input } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { toast } from "~/components/ui/toast"
import { Toolbar, ToolbarGroup, ToolbarIconButton, ToolbarSeparator } from "~/components/ui/toolbar"
import { cn } from "~/lib/utils"
import { app, selectedChat, send, titleOf } from "~/state/app"
import {
  checkTask,
  closeRightTab,
  openRightTab,
  taskOpening,
  undoTask,
  workspace,
  type ArtifactSummary,
  type Task,
} from "~/state/workspace"
import { TaskMark } from "./tasks-tab"

const STATUS_META: Record<Task["status"], { label: string; ink: string }> = {
  working: { label: "Working", ink: "text-accent" },
  "needs-input": { label: "Needs input", ink: "text-warning" },
  ready: { label: "Ready for review", ink: "text-success" },
  idle: { label: "Idle", ink: "text-secondary" },
  done: { label: "Done", ink: "text-secondary" },
}

function channelNameFor(channelId: string | null | undefined): string {
  const id = channelId || selectedChat() || MAIN_THREAD_ID
  if (id === MAIN_THREAD_ID) return "Everything"
  const session = app.sessions.find((s) => s.id === id)
  return session ? titleOf(session) : "channel"
}

export function TaskDetailTab(props: { taskId: string }) {
  const navigate = useNavigate()
  const [reply, setReply] = createSignal("")
  const [replies, setReplies] = createSignal<{ id: string; text: string; at: string }[]>([])

  const task = createMemo<Task | undefined>(
    () => workspace.tasks.find((t) => t.id === props.taskId),
  )

  const linkedArtifact = createMemo<ArtifactSummary | undefined>(() => {
    const id = task()?.artifactId
    if (!id) return undefined
    return workspace.artifacts.find((a) => a.id === id)
  })

  const sendReply = () => {
    const text = reply().trim()
    if (!text) return
    setReplies((prev) => [...prev, { id: crypto.randomUUID(), text, at: "now" }])
    setReply("")
    if (!import.meta.env.VITE_FIXTURES) {
      const targetChannelId = task()?.channelId || selectedChat() || MAIN_THREAD_ID
      void send(targetChannelId, text)
    }
  }

  return (
    <Show
      when={task()}
      keyed
      fallback={
        <div class="flex h-full flex-col items-center justify-center p-6">
          <Empty size="compact">
            <EmptyHeader>
              <EmptyTitle>Task not found</EmptyTitle>
              <EmptyDescription>This task may have been completed or removed.</EmptyDescription>
            </EmptyHeader>
            <Button size="sm" variant="secondary" onClick={() => closeRightTab(`task:${props.taskId}`)}>
              Close tab
            </Button>
          </Empty>
        </div>
      }
    >
      {(t) => {
        const opening = () => (import.meta.env.VITE_FIXTURES ? taskOpening(t) : null)
        const leaving = () => Boolean(workspace.leaving[t.id])
        const channelId = () => t.channelId || selectedChat() || MAIN_THREAD_ID
        const channelName = () => channelNameFor(t.channelId)
        const detailText = () => (t.note || (opening() ? `${opening()!.check}.` : "")).trim()

        const handleMenuAction = (action: unknown) => {
          if (action === "copy") {
            void writeTextToClipboard(t.title).then(
              () => toast({ type: "success", title: "Task title copied" }),
              () => undefined,
            )
          } else if (action === "artifact" && linkedArtifact()) {
            const art = linkedArtifact()!
            openRightTab({
              id: `artifact:${art.id}`,
              kind: "artifact",
              title: art.title,
              artifactId: art.id,
            })
          } else if (action === "close") {
            closeRightTab(`task:${t.id}`)
          }
        }

        return (
          <div class="flex h-full min-h-0 flex-col">
            <header class="flex flex-none items-start justify-between gap-3 border-b border-hairline px-lg py-sm">
              <div class="flex min-w-0 flex-1 items-start gap-2.5 pt-0.5">
                <span class="mt-0.5 shrink-0">
                  <TaskMark status={leaving() ? "done" : t.status} />
                </span>
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <h2 class="m-0 truncate text-body font-header text-primary">{t.title}</h2>
                  <span class={cn("text-caption font-control", leaving() ? "text-success" : STATUS_META[t.status].ink)}>
                    {leaving() ? "Marked as done" : STATUS_META[t.status].label}
                  </span>
                </div>
              </div>

              <Toolbar aria-label="Task actions" class="shrink-0">
                <ToolbarGroup aria-label="Actions" class="rounded">
                  <Menu onAction={handleMenuAction}>
                    <MenuTrigger
                      render={(trigger) => (
                        <ToolbarIconButton
                          {...(trigger as object)}
                          variant="secondary"
                          label={`More for ${t.title}`}
                          class="rounded-e-none"
                        >
                          <Icon class="size-4" name="dots-three" />
                        </ToolbarIconButton>
                      )}
                    />
                    <MenuContent align="end" width="content">
                      <Show when={linkedArtifact()}>
                        <MenuItem value="artifact">
                          <Icon name="arrow-square-out" />
                          Open artifact
                        </MenuItem>
                      </Show>
                      <MenuItem value="copy">
                        <Icon name="copy" />
                        Copy title
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem value="close">
                        <Icon name="x" />
                        Close tab
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                  <ToolbarSeparator />
                  <ToolbarIconButton
                    variant="secondary"
                    label={leaving() ? "Undo mark as done" : "Mark as done"}
                    class="rounded-s-none"
                    onClick={() => {
                      if (leaving()) {
                        undoTask(t.id)
                      } else {
                        checkTask(t.id)
                        closeRightTab(`task:${t.id}`)
                      }
                    }}
                  >
                    <Icon class="size-4" name="check" />
                  </ToolbarIconButton>
                </ToolbarGroup>
              </Toolbar>
            </header>

            <Show when={leaving()}>
              <div class="flex flex-none items-center justify-between gap-2 bg-task-done px-lg py-2 text-footnote text-primary">
                <span>Task marked as done.</span>
                <Button size="xs" variant="secondary" onClick={() => undoTask(t.id)}>
                  Undo
                </Button>
              </div>
            </Show>

            <ScrollArea class="min-h-0 flex-1">
              <section class="flex flex-col animate-fade-in px-lg py-md">
                <Show when={detailText()}>
                  <div class="pb-3">
                    <p class="m-0 text-body text-primary">{detailText()}</p>
                  </div>
                </Show>

                <Show when={linkedArtifact()}>
                  {(art) => (
                    <Pressable
                      onClick={() =>
                        openRightTab({
                          id: `artifact:${art().id}`,
                          kind: "artifact",
                          title: art().title,
                          artifactId: art().id,
                        })
                      }
                      class="mb-3 flex w-full items-center gap-2.5 rounded-xl bg-surface-2 px-3 py-2.5 text-start shadow-card-ring outline-hidden transition-[background-color] duration-fast hover:bg-fill-card-hover focus-visible:shadow-focus"
                    >
                      <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-kind-blue text-tint-blue">
                        <Icon name="file-text" class="size-4" />
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="truncate text-body font-control text-primary">{art().title}</span>
                        <span class="text-caption text-secondary">Linked artifact</span>
                      </span>
                      <Icon name="arrow-square-out" class="size-4 shrink-0 text-secondary" />
                    </Pressable>
                  )}
                </Show>

                <p class="m-0 flex flex-wrap items-center justify-end gap-x-2 border-b border-hairline pb-4 text-footnote text-secondary">
                  <span>Made from a message</span>
                  <span aria-hidden="true">·</span>
                  <a
                    href={`/t/${channelId()}`}
                    class="rounded-xs underline underline-offset-2 outline-hidden hover:text-primary focus-visible:shadow-focus"
                    onClick={(e) => {
                      e.preventDefault()
                      navigate(`/t/${channelId()}`)
                    }}
                  >
                    Show in #{channelName()}
                  </a>
                </p>

                <div aria-label={`Updates from ${channelName()}`} class="pt-4 pb-2">
                  <ul class="m-0 flex list-none flex-col gap-3 p-0">
                    <Show when={opening()}>
                      {(fixtureOpening) => (
                        <li class="flex flex-col gap-1">
                          <div class="flex items-center gap-2 px-1 text-footnote text-secondary">
                            <span>#{channelName()}</span>
                            <span aria-hidden="true">·</span>
                            <time class="tabular-nums">{t.age === "now" ? "now" : t.age}</time>
                          </div>
                          <p class="tk-bubble-agent m-0 self-start" style={{ "max-width": "min(100%, 34rem)" }}>
                            {fixtureOpening().message}
                          </p>
                        </li>
                      )}
                    </Show>

                    <Show when={!opening() && replies().length === 0}>
                      <li class="px-1 text-footnote text-secondary">
                        Replies sent here post directly to #{channelName()}.
                      </li>
                    </Show>

                    <For each={replies()} keyed={(item) => item.id}>
                      {(item) => (
                        <li class="flex flex-col items-end gap-0.5">
                          <p class="tk-bubble-me m-0" data-tail="true">
                            {item().text}
                          </p>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </section>
            </ScrollArea>

            <div class="flex-none px-3 pb-3">
              <div class="flex min-h-11 items-end gap-1 rounded-composer bg-surface-popover p-2 shadow-composer">
                <Input
                  bare
                  aria-label="Add a reply"
                  placeholder="Add a reply"
                  value={reply()}
                  onValueChange={(value: string) => setReply(value)}
                  onKeyDown={(e: KeyboardEvent) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      sendReply()
                    }
                  }}
                  class="h-7 min-w-0 flex-1 bg-transparent ps-1.5 text-base text-primary outline-none placeholder:text-muted pointer-fine:text-body"
                />
                <IconButton
                  variant={reply().trim() ? "primary" : "ghost-muted"}
                  size="icon-xs"
                  label="Send reply"
                  disabled={!reply().trim()}
                  onClick={sendReply}
                >
                  <Icon class="size-4" name="arrow-up" />
                </IconButton>
              </div>
            </div>
          </div>
        )
      }}
    </Show>
  )
}
