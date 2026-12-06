/** Files the fixtures attach, drawn by chat/file-card.tsx: one of each kind Duet previews. */
export type FileKind = "doc" | "pdf" | "image" | "video" | "code" | "table" | "other"
export interface FixtureFile {
  id: string
  kind: FileKind
  name: string
  /** The one useful fact: words, pages, lines, rows or length, then the size. */
  meta: string
  title?: string
}

export const fixtureFiles: FixtureFile[] = [
  { id: "f-brief", kind: "doc", name: "mascot-brief.md", meta: "md · 142 words · 1.1 KB", title: "Mascot brief" },
  { id: "f-plan", kind: "pdf", name: "launch-plan.pdf", meta: "pdf · 4 pages · 1.2 MB", title: "Launch plan" },
  { id: "f-mood", kind: "image", name: "moodboard.png", meta: "png · 1600×1067 · 420 KB" },
  { id: "f-teaser", kind: "video", name: "teaser.mp4", meta: "mp4 · 0:12 · 2.4 MB" },
  { id: "f-growth", kind: "code", name: "growth.json", meta: "json · 8 lines · 92 B" },
  { id: "f-accounts", kind: "table", name: "accounts.csv", meta: "csv · 3 rows · 41 B" },
  { id: "f-zip", kind: "other", name: "landing-page.zip", meta: "zip · 14 files · 3.8 MB" },
]
