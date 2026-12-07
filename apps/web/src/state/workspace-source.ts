import type { ArtifactRecord } from "@tock/protocol"
import type { IconName } from "~/components/ui/icon"
import type { DomainChangeEvent } from "~/lib/live-sync"

export type PinnedTabId = "tasks" | "files"
export type RightSidebarTabKind = "task" | "artifact" | "file"

export interface RightSidebarTab {
  readonly id: string
  readonly kind: RightSidebarTabKind
  readonly title: string
  readonly subtitle?: string
  readonly icon?: IconName
  readonly taskId?: string
  readonly artifactId?: string
  readonly filePath?: string
  readonly fileUrl?: string
  readonly mime?: string
}

export interface ScheduleEntry {
  readonly id: string
  readonly name: string
  readonly cron: string
  readonly schedule: string
  readonly scheduleType?: "cron" | "interval" | "delayed" | "daily" | "rrule"
  readonly humanSchedule: string
  readonly channelId: string | null
  readonly nextRunAt: number | null
  readonly enabled: boolean
  readonly prompt: string
}

export type ArtifactSummary = ArtifactRecord

export interface CreateScheduleInput {
  readonly name: string
  readonly cron?: string
  readonly schedule?: string
  readonly scheduleType?: "cron" | "interval" | "delayed" | "daily" | "rrule"
  readonly prompt: string
  readonly channelId?: string | null
}

export type TaskStatus = "working" | "needs-input" | "idle" | "ready" | "done"

export interface Task {
  id: string
  title: string
  status: TaskStatus
  /** The line under the status: what the task is doing or asking. */
  note: string
  /** The row's time, as Duet writes it (now, 1h, 3h). */
  age: string
  /** Just added: the row glints while it settles. */
  fresh?: boolean
  /** Made from Add a task, so its page greets it as new. */
  made?: boolean
  /** All tab only: done earlier today. */
  resolved?: boolean
  channelId?: string | null
  dueAt?: number | null
  priority?: "low" | "medium" | "high" | "urgent"
  artifactId?: string | null
}

export type MakeKind = "Whiteboard" | "Design" | "Data" | "Presentation" | "Document" | "Web page"

export interface MakeItem {
  id: string
  title: string
  type: MakeKind
  when: string
  working?: boolean
}

export interface WorkspaceChangedItem {
  readonly id: string
  readonly title: string
  readonly type: MakeKind | "File"
  readonly when: string
}

export interface WorkspacePageBody {
  readonly lede: string
  readonly table?: { readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] }
}

export type FileKind = "doc" | "pdf" | "image" | "video" | "code" | "table" | "other"

export interface WorkspaceFile {
  readonly id: string
  readonly kind: FileKind
  readonly name: string
  /** The one useful fact: words, pages, lines, rows or length, then the size. */
  readonly meta: string
  readonly title?: string
  readonly sessionId?: string | null
  readonly size?: number
  readonly mime?: string
  readonly updatedAt?: number
}

export interface WorkspacePathEntry {
  readonly path: string
  readonly size: number
  readonly updatedAt: number
}

export const MAKE_KINDS: readonly { kind: MakeKind; icon: IconName; tone: "orange" | "purple" | "yellow" | "blue" }[] = [
  { kind: "Whiteboard", icon: "shapes", tone: "orange" },
  { kind: "Design", icon: "palette", tone: "purple" },
  { kind: "Data", icon: "chart-spline", tone: "purple" },
  { kind: "Presentation", icon: "presentation", tone: "yellow" },
  { kind: "Document", icon: "file-text", tone: "blue" },
  { kind: "Web page", icon: "globe", tone: "orange" },
]

/** The big card at the top of Make cycles through these, typing each prompt. */
export const MAKE_HERO: readonly { kind: MakeKind; prompt: string }[] = [
  { kind: "Document", prompt: "A one-page brief for Friday" },
  { kind: "Web page", prompt: "A booking page for my bike shop" },
  { kind: "Design", prompt: "A poster for the meetup" },
]

export const MAKE_TEMPLATES: readonly { name: string; note: string; prompt: string }[] = [
  { name: "Daily todo", note: "A checklist for your day", prompt: "Make me a page called “Daily todo”: today’s date, what’s on my calendar, what I’ve asked you to keep track of, and a short checklist for the day." },
  { name: "Emails to answer", note: "Mail that needs a reply", prompt: "Make me a page called “Emails to answer”: the mail that needs a reply, sorted by urgency, with who it’s from and what they want in a line each." },
  { name: "Calendar scheduler", note: "Find time for anything", prompt: "Make me a page that finds open time on my calendar for anything I ask." },
  { name: "Morning brief", note: "Your day at a glance", prompt: "Make me a page called “Morning brief”: the day ahead, first meeting and when to leave, the weather, and anything that came in overnight." },
]

/** What a task's page says when it opens. */
export const taskOpening = (task: Task) =>
  task.made
    ? { message: "Hi, I’ve picked this up. Is there anything you’d like done here, or is it another test?", check: "Check whether there’s anything to do or it’s a test" }
    : task.status === "needs-input"
      ? { message: "Got it, I’m on this one. Anything you’d like done here, or is it another test?", check: "Check what you’d like done" }
      : { message: `I’ve picked up your “${task.title}” task. What would you like done for it, or were you just trying out handing tasks over?`, check: "Find out what you’d like done for this task" }

/** Port isolating workspace data (Tasks & Make) from fixture vs. backend implementations. */
export interface WorkspaceSource {
  readonly initialTasks: () => readonly Task[]
  readonly initialMakes: () => readonly MakeItem[]
  readonly initialArtifacts?: () => readonly ArtifactSummary[]
  readonly initialSchedules?: () => readonly ScheduleEntry[]
  readonly changed?: () => readonly WorkspaceChangedItem[]
  readonly pageBody?: (id: string) => WorkspacePageBody | undefined
  readonly files?: () => readonly WorkspaceFile[]
  readonly workspaceFiles?: () => readonly WorkspacePathEntry[]
  readonly postTaskAsk?: (task: Task) => void
  readonly onTaskAdded?: (task: Task) => void
  readonly onTaskChecked?: (taskId: string) => void
  readonly onMakeStarted?: (item: MakeItem) => void
  readonly refresh?: () => Promise<void>
  readonly onTaskEvent?: (payload: unknown) => void
  readonly onDeliverableEvent?: (payload: unknown) => void
  readonly onWorkspaceEvent?: (payload: unknown) => void
  readonly onArtifactEvent?: (payload: unknown) => void
  readonly onDomainEvent?: (event: DomainChangeEvent) => void
  readonly toggleScheduleEnabled?: (id: string, enabled: boolean) => Promise<void>
  readonly createScheduleItem?: (input: CreateScheduleInput) => Promise<void>
  readonly refreshArtifactById?: (id: string) => Promise<void>
  readonly updateArtifactThemeById?: (id: string, patch: Record<string, unknown>) => Promise<void>
  readonly rollbackArtifactById?: (id: string, version: number) => Promise<void>
  readonly deleteArtifactById?: (id: string) => Promise<void>
}

export const EMPTY_WORKSPACE_SOURCE: WorkspaceSource = {
  initialTasks: () => [],
  initialMakes: () => [],
}
