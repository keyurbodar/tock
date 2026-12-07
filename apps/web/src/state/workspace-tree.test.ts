import { describe, expect, it } from "bun:test"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  buildWorkspaceTree,
  flattenWorkspaceTree,
  formatWorkspaceBreadcrumb,
  type WorkspaceTreeFolder,
} from "./workspace-tree"
import type { WorkspaceFile, WorkspacePathEntry } from "./workspace-source"

const sessions = [
  { id: MAIN_THREAD_ID, title: "Everything", meta: { title: "Everything" } },
  { id: "ch-test", title: "Fallback", meta: { title: "Test" } },
  { id: "ch-design", title: "Design Ops", meta: { title: null } },
]

describe("buildWorkspaceTree", () => {
  it("orders current channel (expanded), shared, and other channels with live titles and nested subfolders", () => {
    const workspaceFiles: WorkspacePathEntry[] = [
      { path: "/workspace/channels/ch-test/drafts/hominin.html", size: 28 * 1024, updatedAt: 100 },
      { path: "/workspace/channels/ch-test/research/2026/notes.md", size: 1200, updatedAt: 200 },
      { path: "/workspace/channels/ch-design/tokens.json", size: 500, updatedAt: 150 },
      { path: "/workspace/channels/main/inbox.md", size: 300, updatedAt: 180 },
      { path: "/workspace/shared/templates/brief.md", size: 900, updatedAt: 120 },
      { path: "/workspace/.scratch/spill-abc.json", size: 40_000, updatedAt: 300 },
    ]
    const files: WorkspaceFile[] = [
      { id: "f-1", kind: "image", name: "diagram.png", meta: "420 KB", sessionId: "ch-test", size: 430_080 },
      { id: "f-2", kind: "pdf", name: "handbook.pdf", meta: "1.2 MB", sessionId: null, size: 1_200_000 },
    ]

    const tree = buildWorkspaceTree({
      workspaceFiles,
      files,
      sessions,
      currentChannelId: "ch-test",
    })

    expect(tree.map((f) => ({ name: f.name, zone: f.zone, expanded: f.defaultExpanded }))).toEqual([
      { name: "Test", zone: "current-channel", expanded: true },
      { name: "shared", zone: "shared", expanded: false },
      { name: "Design Ops", zone: "other-channel", expanded: false },
      { name: "Everything", zone: "other-channel", expanded: false },
    ])

    // Current channel has nested drafts/ and research/2026/ subfolders plus uploaded diagram.png
    const current = tree[0]!
    expect(current.fileCount).toBe(3)
    const drafts = current.children.find((n): n is WorkspaceTreeFolder => n.kind === "folder" && n.name === "drafts")
    expect(drafts).toBeDefined()
    expect(drafts!.children[0]).toMatchObject({
      kind: "file",
      file: {
        source: "workspace",
        name: "hominin.html",
        breadcrumb: "Test › drafts › hominin.html",
        folderBreadcrumb: "Test › drafts",
      },
    })

    const research = current.children.find((n): n is WorkspaceTreeFolder => n.kind === "folder" && n.name === "research")
    const year2026 = research?.children[0]
    expect(year2026?.kind).toBe("folder")
    if (year2026?.kind === "folder") {
      expect(year2026.name).toBe("2026")
      expect(year2026.children[0]).toMatchObject({
        kind: "file",
        file: { name: "notes.md", breadcrumb: "Test › research › 2026 › notes.md" },
      })
    }

    // .scratch is hidden by default
    const flat = flattenWorkspaceTree(tree)
    expect(flat.some((f) => f.name === "spill-abc.json")).toBe(false)
    expect(flat.map((f) => f.name)).toContain("handbook.pdf")
    expect(flat.map((f) => f.name)).toContain("diagram.png")
  })

  it("deduplicates stored files that mirror workspace files in the same channel or shared zone", () => {
    const workspaceFiles: WorkspacePathEntry[] = [
      { path: "/workspace/channels/ch-test/drafts/hominin.html", size: 2048, updatedAt: 100 },
      { path: "/workspace/shared/brand.md", size: 512, updatedAt: 100 },
    ]
    const files: WorkspaceFile[] = [
      // Duplicate of workspace file in same channel -> deduplicated
      { id: "f-dup-1", kind: "code", name: "Hominin.html", meta: "2 KB", sessionId: "ch-test", size: 2048 },
      // Duplicate of shared workspace file -> deduplicated
      { id: "f-dup-2", kind: "doc", name: "brand.md", meta: "512 B", sessionId: null, size: 512 },
      // Same filename in a DIFFERENT channel -> preserved
      { id: "f-other", kind: "code", name: "hominin.html", meta: "2 KB", sessionId: "ch-design", size: 2048 },
      // Distinct binary in current channel -> preserved
      { id: "f-bin", kind: "image", name: "render.png", meta: "100 KB", sessionId: "ch-test", size: 102_400 },
    ]

    const tree = buildWorkspaceTree({
      workspaceFiles,
      files,
      sessions,
      currentChannelId: "ch-test",
    })
    const flat = flattenWorkspaceTree(tree)

    expect(flat.filter((f) => f.channelId === "ch-test" && f.name.toLowerCase() === "hominin.html")).toHaveLength(1)
    expect(flat.find((f) => f.channelId === "ch-test" && f.name === "hominin.html")?.source).toBe("workspace")
    expect(flat.filter((f) => f.channelId === null && f.name === "brand.md")).toHaveLength(1)
    expect(flat.some((f) => f.id === "f-other")).toBe(true)
    expect(flat.some((f) => f.id === "f-bin")).toBe(true)
  })

  it("includes .scratch only when includeScratch is explicitly true and formats breadcrumbs with live channel titles", () => {
    const treeWithScratch = buildWorkspaceTree({
      workspaceFiles: [{ path: "/workspace/.scratch/debug.json", size: 42, updatedAt: 1 }],
      files: [],
      sessions,
      includeScratch: true,
    })
    expect(flattenWorkspaceTree(treeWithScratch).map((f) => f.name)).toEqual(["debug.json"])

    expect(
      formatWorkspaceBreadcrumb(
        { folder: "channels/ch-test/drafts", channelId: "ch-test", name: "hominin.html" },
        sessions,
      ),
    ).toBe("Test › drafts › hominin.html")
    expect(
      formatWorkspaceBreadcrumb({ folder: "shared", channelId: null, name: "brand.md" }, sessions),
    ).toBe("shared › brand.md")
    expect(
      formatWorkspaceBreadcrumb({ folder: "channels/main/notes", channelId: MAIN_THREAD_ID }, sessions),
    ).toBe("Everything › notes")
  })
})
