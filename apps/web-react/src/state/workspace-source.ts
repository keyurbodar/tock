import type { ArtifactRefreshPolicy, ArtifactTheme } from "@kiko/protocol"

export type FileKind = "doc" | "pdf" | "image" | "video" | "code" | "table" | "other"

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
