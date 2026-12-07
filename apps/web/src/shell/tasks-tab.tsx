import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { Button, buttonClass, Pressable } from "~/components/ui/button"
import { CheckboxPrimitive } from "~/components/ui/checkbox"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Dialog, DialogClose, DialogDescription, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Input, Textarea } from "~/components/ui/field"
import { Field, FieldLabel } from "~/components/ui/form-field"
import { Icon, type IconName } from "~/components/ui/icon"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { Switch as ToggleSwitch } from "~/components/ui/switch"
import { PillTab, PillTabsList, Tabs } from "~/components/ui/tabs"
import { toast } from "~/components/ui/toast"
import { glyphOf } from "~/lib/glyph"
import { cn } from "~/lib/utils"
import { app, selectedChat, titleOf, type Session } from "~/state/app"
import {
  addTask,
  checkTask,
  createScheduleItem,
  openRightTab,
  postWorkspaceTaskAsk,
  setWorkspace,
  toggleScheduleEnabled,
  undoTask,
  workspace,
  type ArtifactSummary,
  type ScheduleEntry,
  type Task,
  type TaskTab,
} from "~/state/workspace"

const STATUS_META: Record<Task["status"], { label: string; ink: string }> = {
  working: { label: "Working", ink: "text-accent" },
  "needs-input": { label: "Needs input", ink: "text-warning" },
  ready: { label: "Ready for review", ink: "text-success" },
  idle: { label: "Idle", ink: "text-secondary" },
  done: { label: "Done", ink: "text-secondary" },
}

const CADENCE_PRESETS = [
  { label: "Daily 9am", cron: "0 9 * * *" },
  { label: "Weekdays 9am", cron: "0 9 * * 1-5" },
  { label: "Every hour", cron: "0 * * * *" },
  { label: "Weekly Mon", cron: "0 9 * * 1" },
]

export function TaskMark(props: { status: Task["status"]; class?: string }) {
  return (
    <Switch>
      <Match when={props.status === "working"}>
        <span class={cn("size-4 animate-spin rounded-full border-[1.5px] border-line border-t-fill-accent", props.class)} />
      </Match>
      <Match when={props.status === "needs-input"}>
        <svg viewBox="0 0 16 16" class={cn("size-4 text-warning", props.class)} aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5" />
          <path d="M8 1.75a6.25 6.25 0 0 1 0 12.5Z" fill="currentColor" />
        </svg>
      </Match>
      <Match when={props.status === "ready"}>
        <svg viewBox="0 0 16 16" class={cn("size-4 text-success", props.class)} aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5" />
          <circle cx="8" cy="8" r="2.25" fill="currentColor" />
        </svg>
      </Match>
      <Match when={props.status === "done"}>
        <span class={cn("grid size-4 place-items-center rounded-full bg-fill-success text-on-success", props.class)} aria-hidden="true">
          <Icon name="check" class="size-2.5" />
        </span>
      </Match>
      <Match when={true}>
        <svg viewBox="0 0 16 16" class={cn("size-4 text-secondary", props.class)} aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.2 2.6" />
        </svg>
      </Match>
    </Switch>
  )
}

function resolveSession(channelId: string | null | undefined): Session | undefined {
  const id = channelId || selectedChat() || MAIN_THREAD_ID
  return app.sessions.find((s) => s.id === id)
}

function channelNameFor(channelId: string | null | undefined): string {
  const id = channelId || selectedChat() || MAIN_THREAD_ID
  if (id === MAIN_THREAD_ID) return "Everything"
  const session = app.sessions.find((s) => s.id === id)
  return session ? titleOf(session) : "channel"
}

function formatDueBadge(task: Task): string | null {
  const raw = task.dueAt
  if (raw === undefined || raw === null || !Number.isFinite(raw)) return null
  const date = new Date(raw)
  const now = new Date()
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((startTarget - startToday) / 86_400_000)
  if (dayDiff === 0) return "Today"
  if (dayDiff === 1) return "Tomorrow"
  if (dayDiff === -1) return "Yesterday"
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

function isUpcomingTask(task: Task): boolean {
  if (task.resolved || task.status === "done") return false
  if (typeof task.dueAt === "number" && Number.isFinite(task.dueAt)) {
    const now = new Date()
    const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime()
    return task.dueAt > endToday
  }
  return false
}

function normalizePriority(task: Task): { label: string; ink: string } | null {
  switch (task.priority) {
    case "urgent":
      return { label: "Urgent", ink: "text-danger" }
    case "high":
      return { label: "High", ink: "text-warning" }
    case "medium":
      return { label: "Medium", ink: "text-accent" }
    case "low":
      return { label: "Low", ink: "text-secondary" }
    default:
      return null
  }
}

function artifactVisualMeta(kind: string | undefined): { icon: IconName; chip: string; ink: string; label: string } {
  switch ((kind ?? "").toLowerCase()) {
    case "dashboard":
    case "data":
      return { icon: "chart-bar", chip: "bg-kind-violet", ink: "text-tint-violet", label: "Dashboard" }
    case "webpage":
    case "web page":
      return { icon: "globe", chip: "bg-kind-orange", ink: "text-tint-orange", label: "Page" }
    case "design":
      return { icon: "palette", chip: "bg-kind-violet", ink: "text-tint-violet", label: "Design" }
    case "presentation":
      return { icon: "presentation", chip: "bg-kind-yellow", ink: "text-tint-yellow", label: "Slides" }
    default:
      return { icon: "file-text", chip: "bg-kind-blue", ink: "text-tint-blue", label: "Document" }
  }
}

function formatHumanSchedule(item: ScheduleEntry): string {
  if (item.humanSchedule) return item.humanSchedule
  const raw = item.cron.trim()
  if (raw === "0 9 * * *") return "Every day at 9:00 AM"
  if (raw === "0 9 * * 1-5") return "Weekdays at 9:00 AM"
  if (raw === "0 9 * * 1") return "Mondays at 9:00 AM"
  if (raw === "0 * * * *") return "Every hour"
  return raw || "Scheduled"
}

function formatNextRun(item: ScheduleEntry): string | null {
  if (!item.nextRunAt || !Number.isFinite(item.nextRunAt)) return null
  const diff = item.nextRunAt - Date.now()
  if (diff <= 0) return "Due now"
  const mins = Math.round(diff / 60_000)
  if (mins < 60) return `in ${mins}m`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `in ${hours}h`
  return new Date(item.nextRunAt).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
}

function LinkedArtifactCard(props: { artifact: ArtifactSummary }) {
  const meta = () => artifactVisualMeta(props.artifact.kind)
  return (
    <div class="relative ms-7 mt-1 mb-1 ps-3 before:pointer-events-none before:absolute before:start-0 before:-top-1 before:h-5 before:w-2.5 before:rounded-es-md before:border-s before:border-b before:border-line">
      <Pressable
        onClick={() =>
          openRightTab({
            id: `artifact:${props.artifact.id}`,
            kind: "artifact",
            title: props.artifact.title,
            subtitle: meta().label,
            icon: meta().icon,
            artifactId: props.artifact.id,
          })
        }
        class="flex w-full items-center gap-2.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-start shadow-card-ring outline-hidden transition-[background-color] duration-fast hover:bg-fill-card-hover focus-visible:shadow-focus"
      >
        <span class={cn("grid size-7 shrink-0 place-items-center rounded-md", meta().chip)}>
          <Icon name={meta().icon} class={cn("size-3.5", meta().ink)} />
        </span>
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-footnote font-control text-primary">{props.artifact.title}</span>
          <span class="text-caption text-secondary">{meta().label}</span>
        </span>
        <Icon name="arrow-square-out" class="size-3.5 shrink-0 text-muted" />
      </Pressable>
    </div>
  )
}

function TaskRow(props: { task: Task; doneStyle?: boolean }) {
  const leaving = () => Boolean(workspace.leaving[props.task.id])
  const isDone = () => Boolean(props.doneStyle || props.task.status === "done" || props.task.resolved)
  const session = () => resolveSession(props.task.channelId)
  const glyph = () => (session() ? glyphOf(session()!) : null)
  const channelLabel = () => channelNameFor(props.task.channelId)
  const dueBadge = () => formatDueBadge(props.task)
  const priority = () => normalizePriority(props.task)
  const linkedArtifact = createMemo<ArtifactSummary | undefined>(() => {
    const id = props.task.artifactId
    if (!id) return undefined
    return workspace.artifacts.find((a) => a.id === id)
  })

  const openDetail = () =>
    openRightTab({
      id: `task:${props.task.id}`,
      kind: "task",
      title: props.task.title,
      subtitle: props.task.note || undefined,
      icon: "list-checks",
      taskId: props.task.id,
    })

  const handleRowAction = (action: unknown) => {
    if (action === "open") {
      openDetail()
    } else if (action === "done") {
      checkTask(props.task.id)
    } else if (action === "undo") {
      undoTask(props.task.id)
    } else if (action === "copy") {
      void writeTextToClipboard(props.task.title).then(
        () => toast({ type: "success", title: "Task title copied" }),
        () => undefined,
      )
    }
  }

  return (
    <li class="rounded-xl" data-row-id={props.task.id}>
      <div
        class={cn(
          "group/task relative isolate flex items-start overflow-hidden rounded-xl transition-[background-color] duration-fast hover:bg-fill-ghost-hover has-[[aria-expanded=true]]:bg-fill-ghost-hover",
          leaving() && "bg-task-done hover:bg-task-done",
        )}
      >
        <Show when={props.task.fresh}>
          <span class="pointer-events-none absolute inset-0 animate-glint rounded-xl bg-[linear-gradient(100deg,transparent_0%,var(--cds-fill-ghost-hover)_45%,var(--cds-fill-secondary)_50%,var(--cds-fill-ghost-hover)_55%,transparent_100%)] bg-[length:250%_100%]" />
        </Show>

        <CheckboxPrimitive
          data-part="task-state-tick"
          checked={leaving() || isDone()}
          onCheckedChange={(checked) => {
            if (checked) checkTask(props.task.id)
            else undoTask(props.task.id)
          }}
          aria-label={`Mark as done, ${props.task.title}`}
          class="absolute start-1 top-1.5 z-1 grid size-7 cursor-pointer place-items-center rounded-lg outline-hidden hover:bg-fill-ghost-hover focus-visible:shadow-focus"
        >
          <Show
            when={leaving() || isDone()}
            fallback={
              <span class="grid size-5 *:col-start-1 *:row-start-1" data-size="sm">
                <span class="grid place-items-center transition-opacity duration-fast group-hover/task:opacity-0 group-has-[:focus-visible]/task:opacity-0">
                  <TaskMark status={props.task.status} />
                </span>
                <span class="grid place-items-center opacity-0 transition-opacity duration-fast group-hover/task:opacity-100 group-has-[:focus-visible]/task:opacity-100">
                  <span class="size-(--cds-checkbox) rounded-(--cds-checkbox-radius) border border-strong" />
                </span>
              </span>
            }
          >
            <span class="grid size-5 place-items-center" data-size="sm">
              <span class="grid size-(--cds-checkbox) place-items-center rounded-(--cds-checkbox-radius) bg-fill-primary text-on-primary">
                <Icon class="size-3" name="check" />
              </span>
            </span>
          </Show>
        </CheckboxPrimitive>

        <Pressable
          class="flex w-full min-w-0 flex-1 items-start gap-sm rounded-xl p-sm text-start outline-hidden focus-visible:shadow-focus"
          onClick={openDetail}
          aria-label={`${props.task.title}, ${STATUS_META[props.task.status].label}`}
        >
          <span class="flex h-6 shrink-0 items-center self-start">
            <span class="size-5" />
          </span>
          <span class={cn("flex min-w-0 flex-1 flex-col gap-0.5", leaving() && "opacity-45")}>
            <span
              class={cn(
                "block min-w-0 truncate pe-7 text-body font-control",
                isDone() ? "text-muted line-through" : "text-primary",
              )}
            >
              {props.task.title}
            </span>
            <span class="flex items-baseline gap-1 text-footnote">
              <span class={cn("shrink-0", STATUS_META[props.task.status].ink)}>
                {STATUS_META[props.task.status].label}
                <Show when={props.task.note}> ·</Show>
              </span>
              <Show when={props.task.note}>
                <span class="min-w-0 truncate pe-4 text-secondary">{props.task.note}</span>
              </Show>
            </span>
            <Show when={!isDone()}>
              <span class="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-caption text-secondary">
                <span class="inline-flex min-w-0 items-center gap-1">
                  <Show when={glyph()} fallback={<Icon name="hash" class="size-3 text-muted" />}>
                    {(g) => <Icon name={g().icon} variant="duet" class={cn("size-3", g().hue)} />}
                  </Show>
                  <span class="max-w-28 truncate">{channelLabel()}</span>
                </span>
                <Show when={dueBadge()}>
                  {(badge) => (
                    <span class="inline-flex items-center gap-1 rounded-sm bg-neutral px-1.5 py-0.5 text-2xs text-secondary tabular-nums">
                      <Icon name="calendar-blank" class="size-2.5 text-muted" />
                      {badge()}
                    </span>
                  )}
                </Show>
                <Show when={priority()}>
                  {(p) => (
                    <span class={cn("inline-flex items-center gap-1 text-2xs font-medium", p().ink)}>
                      <Icon name="warning-circle" class="size-2.5" />
                      {p().label}
                    </span>
                  )}
                </Show>
              </span>
            </Show>
          </span>
          <span class="shrink-0 self-start pt-0.5 text-footnote text-muted tabular-nums transition-opacity duration-fast group-hover/task:opacity-0 group-focus-within/task:opacity-0 group-has-[[aria-expanded=true]]/task:opacity-0">
            {props.task.age}
          </span>
        </Pressable>

        <span class="absolute end-1.5 top-1.5 z-1">
          <Show
            when={!leaving()}
            fallback={
              <Button size="xs" variant="secondary" onClick={() => undoTask(props.task.id)}>
                Undo
              </Button>
            }
          >
            <span class="opacity-0 transition-opacity duration-fast group-hover/task:opacity-100 group-focus-within/task:opacity-100 group-has-[[aria-expanded=true]]/task:opacity-100 pointer-coarse:opacity-100">
              <Menu onAction={handleRowAction}>
                <MenuTrigger
                  aria-label={`More for ${props.task.title}`}
                  class={buttonClass("ghost", "icon-xs")}
                >
                  <Icon name="dots-three" />
                </MenuTrigger>
                <MenuContent align="end" width="content">
                  <MenuItem value="open">
                    <Icon name="arrow-square-out" />
                    Open in tab
                  </MenuItem>
                  <MenuItem value="done">
                    <Icon name="check" />
                    Mark as done
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem value="copy">
                    <Icon name="copy" />
                    Copy title
                  </MenuItem>
                </MenuContent>
              </Menu>
            </span>
          </Show>
        </span>
      </div>

      <Show when={linkedArtifact()}>
        {(artifact) => <LinkedArtifactCard artifact={artifact()} />}
      </Show>
    </li>
  )
}

function NewScheduleDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [name, setName] = createSignal("")
  const [cron, setCron] = createSignal("0 9 * * 1-5")
  const [prompt, setPrompt] = createSignal("")
  const [submitting, setSubmitting] = createSignal(false)

  const resetAndClose = () => {
    setName("")
    setCron("0 9 * * 1-5")
    setPrompt("")
    props.onOpenChange(false)
  }

  const submit = async () => {
    const trimmedName = name().trim()
    const trimmedCron = cron().trim()
    const trimmedPrompt = prompt().trim()
    if (!trimmedName || !trimmedCron || !trimmedPrompt || submitting()) return
    setSubmitting(true)
    try {
      await createScheduleItem({
        name: trimmedName,
        cron: trimmedCron,
        prompt: trimmedPrompt,
        channelId: selectedChat() ?? null,
      })
      toast({ type: "success", title: "Schedule created" })
      resetAndClose()
    } catch {
      toast({ type: "error", title: "Couldn’t create schedule" })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={(next: boolean) => void (next ? props.onOpenChange(true) : resetAndClose())}>
      <DialogPopup class="max-w-110" showCloseButton={false} initialFocus="input">
        <form
          class="flex flex-col"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div class="flex items-start gap-xs ps-6 pe-4.5 pt-4.5">
            <DialogTitle class="min-w-0 flex-1 text-title font-header text-primary">New schedule</DialogTitle>
            <DialogClose aria-label="Close" class={buttonClass("ghost", "icon-sm")}>
              <Icon class="size-5" name="x" />
            </DialogClose>
          </div>
          <div class="flex flex-col gap-md px-6 pt-1 pb-6">
            <DialogDescription>Run a recurring prompt automatically on a cadence.</DialogDescription>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input
                placeholder="Morning briefing"
                value={name()}
                onValueChange={(v: string) => setName(v)}
              />
            </Field>
            <Field>
              <FieldLabel>Cron or cadence</FieldLabel>
              <Input
                placeholder="0 9 * * 1-5"
                value={cron()}
                onValueChange={(v: string) => setCron(v)}
              />
              <div class="mt-1.5 flex flex-wrap gap-1.5">
                <For each={CADENCE_PRESETS}>
                  {(preset) => (
                    <Button
                      type="button"
                      size="xxs"
                      variant={cron() === preset.cron ? "secondary" : "ghost-muted"}
                      onClick={() => setCron(preset.cron)}
                    >
                      {preset.label}
                    </Button>
                  )}
                </For>
              </div>
            </Field>
            <Field>
              <FieldLabel>Prompt</FieldLabel>
              <Textarea
                rows={3}
                placeholder="Summarize yesterday’s updates and list open tasks..."
                value={prompt()}
                onValueChange={(v: string) => setPrompt(v)}
              />
            </Field>
          </div>
          <div class="flex justify-end gap-xs px-6 pb-6">
            <DialogClose class={buttonClass("secondary", "sm")}>Cancel</DialogClose>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={!name().trim() || !cron().trim() || !prompt().trim() || submitting()}
            >
              Create schedule
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  )
}

function ScheduleRow(props: { item: ScheduleEntry }) {
  const session = () => resolveSession(props.item.channelId)
  const glyph = () => (session() ? glyphOf(session()!) : null)
  const nextRun = () => formatNextRun(props.item)

  return (
    <li class="flex items-center gap-3 rounded-xl px-sm py-2.5 transition-[background-color] duration-fast hover:bg-fill-ghost-hover">
      <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-neutral text-secondary">
        <Icon name="arrow-clockwise" class="size-4" />
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class={cn("truncate text-body font-control", props.item.enabled ? "text-primary" : "text-secondary")}>
          {props.item.name}
        </span>
        <span class="truncate text-footnote text-secondary">{formatHumanSchedule(props.item)}</span>
        <span class="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-caption text-muted">
          <span class="inline-flex min-w-0 items-center gap-1">
            <Show when={glyph()} fallback={<Icon name="hash" class="size-3" />}>
              {(g) => <Icon name={g().icon} variant="duet" class={cn("size-3", g().hue)} />}
            </Show>
            <span class="max-w-28 truncate">{channelNameFor(props.item.channelId)}</span>
          </span>
          <Show when={nextRun()}>
            {(next) => (
              <span class="inline-flex items-center gap-1 tabular-nums">
                <Icon name="clock" class="size-3" />
                {next()}
              </span>
            )}
          </Show>
        </span>
      </span>
      <ToggleSwitch
        checked={props.item.enabled}
        label={`Toggle ${props.item.name}`}
        onCheckedChange={(checked) => void toggleScheduleEnabled(props.item.id, checked)}
      />
    </li>
  )
}

export function TasksTab() {
  const [channelFilter, setChannelFilter] = createSignal<string>("all")
  const [draft, setDraft] = createSignal("")
  const [scheduleDialogOpen, setScheduleDialogOpen] = createSignal(false)

  const currentChannelId = () => selectedChat() ?? MAIN_THREAD_ID
  const currentChannelLabel = () => channelNameFor(currentChannelId())

  const channelOptions = createMemo(() => {
    const list: Array<{ id: string; label: string }> = [{ id: MAIN_THREAD_ID, label: "Everything" }]
    const seen = new Set<string>([MAIN_THREAD_ID])
    for (const s of app.sessions) {
      if (!s.id || seen.has(s.id)) continue
      seen.add(s.id)
      list.push({ id: s.id, label: titleOf(s) })
    }
    return list
  })

  const filterLabel = createMemo(() => {
    const f = channelFilter()
    if (f === "all") return "All channels"
    if (f === MAIN_THREAD_ID) return "Everything"
    return `#${channelNameFor(f)}`
  })

  const filteredTasks = createMemo<Task[]>(() => {
    const all = workspace.tasks
    const f = channelFilter()
    if (f === "all") return [...all]
    if (f === MAIN_THREAD_ID) return all.filter((t) => !t.channelId || t.channelId === MAIN_THREAD_ID)
    return all.filter((t) => t.channelId === f)
  })

  const todayActive = createMemo(() =>
    filteredTasks().filter((t) => !t.resolved && t.status !== "done" && !isUpcomingTask(t)),
  )
  const upcomingTasks = createMemo(() => filteredTasks().filter(isUpcomingTask))
  const doneToday = createMemo(() => filteredTasks().filter((t) => Boolean(t.resolved || t.status === "done")))
  const allActive = createMemo(() => filteredTasks().filter((t) => !t.resolved && t.status !== "done"))

  const filteredSchedules = createMemo<ScheduleEntry[]>(() => {
    const list = workspace.schedules
    const f = channelFilter()
    if (f === "all") return [...list]
    if (f === MAIN_THREAD_ID) return list.filter((s) => !s.channelId || s.channelId === MAIN_THREAD_ID)
    return list.filter((s) => s.channelId === f)
  })

  const submitTask = () => {
    const text = draft().trim()
    if (!text) return
    addTask(text, postWorkspaceTaskAsk)
    setDraft("")
  }

  return (
    <div class="flex h-full min-h-0 flex-col">
      <div class="flex min-w-0 flex-none flex-wrap items-center justify-between gap-1.5 px-md pt-sm pb-sm">
        <Tabs
          value={workspace.tab}
          onValueChange={(value: unknown) => setWorkspace({ tab: value as TaskTab })}
        >
          <PillTabsList aria-label="Which tasks to show" class="mx-0 flex-wrap gap-0.5">
            <PillTab value="today" class="px-2">
              <span>Today</span>
              <Show when={todayActive().length > 0}>
                <span class="text-caption text-secondary tabular-nums">{todayActive().length}</span>
              </Show>
            </PillTab>
            <PillTab value="upcoming" class="px-2">
              <span>Upcoming</span>
              <Show when={upcomingTasks().length > 0}>
                <span class="text-caption text-secondary tabular-nums">{upcomingTasks().length}</span>
              </Show>
            </PillTab>
            <PillTab value="all" class="px-2">
              All
            </PillTab>
            <PillTab value="scheduled" class="px-2">
              Scheduled
            </PillTab>
          </PillTabsList>
        </Tabs>

        <Menu onAction={(val) => setChannelFilter(val || "all")}>
          <MenuTrigger
            aria-label="Filter tasks by channel"
            class={buttonClass("ghost-muted", "xs", "shrink-0 gap-1")}
          >
            <span class="max-w-28 truncate">{filterLabel()}</span>
            <Icon name="caret-down" class="size-3.5 text-secondary" />
          </MenuTrigger>
          <MenuContent align="end" width="content">
            <MenuItem value="all">
              <span class="flex-1">All channels</span>
              <Show when={channelFilter() === "all"}>
                <Icon name="check" class="size-3.5 text-accent" />
              </Show>
            </MenuItem>
            <For each={channelOptions()}>
              {(opt) => (
                <MenuItem value={opt.id}>
                  <span class="flex-1 truncate">
                    {opt.id === MAIN_THREAD_ID ? opt.label : `#${opt.label}`}
                  </span>
                  <Show when={channelFilter() === opt.id}>
                    <Icon name="check" class="size-3.5 text-accent" />
                  </Show>
                </MenuItem>
              )}
            </For>
          </MenuContent>
        </Menu>
      </div>

      <ScrollArea class="min-h-0 flex-1">
        <div class="px-sm pt-1 pb-4">
          <Switch>
            <Match when={workspace.tab === "today"}>
              <Show
                when={todayActive().length > 0}
                fallback={
                  <div class="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                    <Icon name="list-checks" class="size-6 text-muted" />
                    <p class="m-0 text-body font-control text-secondary">All clear for today</p>
                    <p class="m-0 text-footnote text-muted">Add a task below to hand work off.</p>
                  </div>
                }
              >
                <ul class="m-0 flex list-none flex-col gap-0.5 p-0">
                  <For each={todayActive()} keyed={(task) => task.id}>
                    {(task) => <TaskRow task={task()} />}
                  </For>
                </ul>
              </Show>

              <Show when={upcomingTasks().length > 0}>
                <Collapsible class="mt-4">
                  <CollapsibleTrigger class="group flex w-full items-center gap-1.5 rounded-lg px-sm py-1.5 text-footnote font-control text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus">
                    <Icon
                      name="caret-right"
                      class="size-3.5 text-muted transition-transform duration-snap group-data-open:rotate-90"
                    />
                    <span class="tabular-nums">{upcomingTasks().length} coming up</span>
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <ul class="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                      <For each={upcomingTasks()} keyed={(task) => task.id}>
                        {(task) => <TaskRow task={task()} />}
                      </For>
                    </ul>
                  </CollapsiblePanel>
                </Collapsible>
              </Show>

              <Show when={doneToday().length > 0}>
                <Collapsible class="mt-3">
                  <CollapsibleTrigger class="group flex w-full items-center gap-1.5 rounded-lg px-sm py-1.5 text-footnote font-control text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus">
                    <Icon
                      name="caret-right"
                      class="size-3.5 text-muted transition-transform duration-snap group-data-open:rotate-90"
                    />
                    <span>Done today</span>
                    <span class="text-caption text-muted tabular-nums">{doneToday().length}</span>
                  </CollapsibleTrigger>
                  <CollapsiblePanel>
                    <ul class="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                      <For each={doneToday()} keyed={(task) => task.id}>
                        {(task) => <TaskRow task={task()} doneStyle />}
                      </For>
                    </ul>
                  </CollapsiblePanel>
                </Collapsible>
              </Show>
            </Match>

            <Match when={workspace.tab === "upcoming"}>
              <Show
                when={upcomingTasks().length > 0}
                fallback={
                  <div class="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                    <Icon name="calendar-blank" class="size-6 text-muted" />
                    <p class="m-0 text-body font-control text-secondary">No upcoming tasks</p>
                    <p class="m-0 text-footnote text-muted">Tasks scheduled for later appear here.</p>
                  </div>
                }
              >
                <ul class="m-0 flex list-none flex-col gap-0.5 p-0">
                  <For each={upcomingTasks()} keyed={(task) => task.id}>
                    {(task) => <TaskRow task={task()} />}
                  </For>
                </ul>
              </Show>
            </Match>

            <Match when={workspace.tab === "all"}>
              <Show
                when={allActive().length > 0 || doneToday().length > 0}
                fallback={
                  <div class="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                    <Icon name="list-checks" class="size-6 text-muted" />
                    <p class="m-0 text-body font-control text-secondary">No tasks yet</p>
                  </div>
                }
              >
                <Show when={allActive().length > 0}>
                  <ul class="m-0 flex list-none flex-col gap-0.5 p-0">
                    <For each={allActive()} keyed={(task) => task.id}>
                      {(task) => <TaskRow task={task()} />}
                    </For>
                  </ul>
                </Show>
                <Show when={doneToday().length > 0}>
                  <Collapsible class="mt-3" defaultOpen={allActive().length === 0}>
                    <CollapsibleTrigger class="group flex w-full items-center gap-1.5 rounded-lg px-sm py-1.5 text-footnote font-control text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus">
                      <Icon
                        name="caret-right"
                        class="size-3.5 text-muted transition-transform duration-snap group-data-open:rotate-90"
                      />
                      <span>Completed</span>
                      <span class="text-caption text-muted tabular-nums">{doneToday().length}</span>
                    </CollapsibleTrigger>
                    <CollapsiblePanel>
                      <ul class="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0">
                        <For each={doneToday()} keyed={(task) => task.id}>
                          {(task) => <TaskRow task={task()} doneStyle />}
                        </For>
                      </ul>
                    </CollapsiblePanel>
                  </Collapsible>
                </Show>
              </Show>
            </Match>

            <Match when={workspace.tab === "scheduled"}>
              <Show
                when={filteredSchedules().length > 0}
                fallback={
                  <div class="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
                    <Icon name="arrow-clockwise" class="size-6 text-muted" />
                    <p class="m-0 text-body font-control text-secondary">No scheduled runs yet</p>
                    <p class="m-0 text-footnote text-muted">Automate recurring check-ins, briefs, and digests.</p>
                  </div>
                }
              >
                <ul class="m-0 flex list-none flex-col gap-0.5 p-0">
                  <For each={filteredSchedules()} keyed={(item) => item.id}>
                    {(item) => <ScheduleRow item={item()} />}
                  </For>
                </ul>
              </Show>
            </Match>
          </Switch>
        </div>
      </ScrollArea>

      <Show
        when={workspace.tab !== "scheduled"}
        fallback={
          <div class="flex-none border-t border-hairline p-3">
            <Button
              variant="secondary"
              size="sm"
              class="w-full"
              onClick={() => setScheduleDialogOpen(true)}
            >
              <Icon name="plus" class="size-4" />
              New schedule
            </Button>
            <NewScheduleDialog open={scheduleDialogOpen()} onOpenChange={setScheduleDialogOpen} />
          </div>
        }
      >
        <div class="relative flex-none p-3">
          <Input
            bare
            aria-label={`Add a task to #${currentChannelLabel()}`}
            placeholder={`Add a task to #${currentChannelLabel()}...`}
            value={draft()}
            onValueChange={(value: string) => setDraft(value)}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key === "Enter") {
                e.preventDefault()
                submitTask()
              }
            }}
            class="h-10 w-full rounded-full border border-hairline bg-fill-field px-4 pe-11 text-base text-primary outline-none placeholder:text-muted focus:border-fill-accent focus:shadow-focus pointer-fine:text-body"
          />
          <Show when={draft().trim()}>
            <Pressable
              aria-label="Add task"
              class="absolute end-5 top-4.5 grid size-6.5 animate-pop place-items-center rounded-full bg-fill-primary text-on-primary"
              onClick={submitTask}
            >
              <Icon class="size-3.5" name="arrow-up" />
            </Pressable>
          </Show>
        </div>
      </Show>
    </div>
  )
}
