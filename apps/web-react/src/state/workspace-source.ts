import type { ArtifactRefreshPolicy, ArtifactTheme } from "@tock/protocol"

export type FileKind = "doc" | "pdf" | "image" | "video" | "code" | "table" | "other"
export type TaskStatus = "working" | "needs-input" | "ready" | "idle" | "done"

export interface Task {
  readonly id: string
  readonly title: string
  readonly status: TaskStatus
  readonly note: string
  readonly age: string
  readonly resolved?: boolean
  readonly channelId?: string | null
  readonly dueAt?: number | null
  readonly priority?: "low" | "medium" | "high" | "urgent"
  readonly artifactId?: string | null
}

export interface ScheduleEntry {
  readonly id: string
  readonly name: string
  readonly cron: string
  readonly schedule: string
  readonly scheduleType: "cron" | "interval" | "delayed" | "daily" | "rrule"
  readonly humanSchedule: string
  readonly channelId: string | null
  readonly nextRunAt: number | null
  readonly enabled: boolean
  readonly prompt: string
}

export interface ArtifactSummary {
  readonly id: string
  readonly slug: string
  readonly title: string
  readonly kind: string
  readonly format: string
  readonly channelId: string | null
  readonly publishedVersion: number
  readonly activeDraftId: string | null
  readonly theme: ArtifactTheme
  readonly manifest: Record<string, unknown>
  readonly provenance: Record<string, unknown>
  readonly refreshPolicy: ArtifactRefreshPolicy
  readonly updatedAt: number
  readonly createdAt: number
  readonly lastRefreshedAt: number | null
}

export interface DeliverableSummary {
  readonly id: string
  readonly title: string
  readonly kind: string
  readonly when: string
  readonly summary: string
  readonly channelId: string | null
}

export interface WorkspaceFile {
  readonly id: string
  readonly kind: FileKind
  readonly name: string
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

export interface CreateScheduleInput {
  readonly name: string
  readonly cron?: string
  readonly schedule?: string
  readonly scheduleType?: "cron" | "interval" | "delayed" | "daily" | "rrule"
  readonly prompt: string
  readonly channelId?: string | null
}
