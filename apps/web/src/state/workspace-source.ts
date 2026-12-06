import type { IconName } from "~/components/ui/icon"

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
}

export type MakeKind = "Whiteboard" | "Design" | "Data" | "Presentation" | "Document" | "Web page"

export interface MakeItem {
  id: string
  title: string
  type: MakeKind
  when: string
  working?: boolean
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

/** Port isolating workspace data (Tasks & Make) from fixture vs. backend implementations. */
export interface WorkspaceSource {
  readonly initialTasks: () => readonly Task[]
  readonly initialMakes: () => readonly MakeItem[]
  readonly onTaskAdded?: (task: Task) => void
  readonly onTaskChecked?: (taskId: string) => void
  readonly onMakeStarted?: (item: MakeItem) => void
}

export const EMPTY_WORKSPACE_SOURCE: WorkspaceSource = {
  initialTasks: () => [],
  initialMakes: () => [],
}
