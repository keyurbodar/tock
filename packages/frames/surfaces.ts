/**
 * Which Capy source owns which Tock surface. Capy's frames carry data-track-owner="<capy file>#<component>" on their
 * elements, so every element can be attributed to the Capy component that rendered it; this table maps those files to
 * the @tock/ui surface that must match them, or marks them out of scope (with the reason, so the inventory says why).
 */
export type Surface = { id: string; tock: string; owners: string[]; scope: "match" | "keep-layout" | "out"; why?: string }

export const surfaces: Surface[] = [
  { id: "work-log", tock: "packages/ui/src/chat/work-log.tsx", scope: "match", owners: ["features/thread/activity-line.tsx", "features/thread/activity-pill.tsx", "features/thread/tool-reference.tsx"] },
  { id: "agent-message", tock: "packages/ui/src/chat/message.tsx", scope: "match", owners: ["features/thread/agent-message.tsx", "features/thread/message-footer.tsx", "shared/clamped-body.tsx"] },
  { id: "user-message", tock: "packages/ui/src/chat/message.tsx", scope: "match", owners: ["features/thread/user-message.tsx"] },
  { id: "transcript-rows", tock: "packages/ui/src/chat/message.tsx", scope: "match", owners: ["features/thread/timeline-row.tsx", "features/thread/update-row.tsx", "features/thread/waiting-marker.tsx", "features/thread/summary-card.tsx"] },
  { id: "chips", tock: "packages/ui/src/chat/chips.css + chip-card.tsx", scope: "match", owners: ["shared/markdown/chips.tsx"] },
  { id: "prose", tock: "packages/ui/src/chat/prose.css + code.tsx", scope: "match", owners: ["shared/markdown/render.tsx", "shared/markdown/code-block.tsx", "shared/markdown/mermaid.tsx"] },
  { id: "ask", tock: "packages/ui/src/chat/ask.tsx", scope: "match", owners: ["features/thread/clarify-takeover.tsx", "features/thread/request-takeover.tsx"] },
  { id: "attachments", tock: "apps/web attachments -> @tock/ui", scope: "match", owners: ["features/thread/attachment-gallery.tsx", "shared/media-lightbox.tsx", "shared/media-context-menu.tsx", "shared/video-player.tsx"] },
  { id: "thread-header", tock: "packages/ui/src/alert.tsx + chat/scroll-pill.tsx", scope: "match", owners: ["features/thread/thread-view.tsx"] },
  { id: "toast", tock: "packages/ui/src/toast.tsx", scope: "match", owners: ["ui/sonner.tsx"] },
  { id: "menus", tock: "packages/ui/src/menu.tsx", scope: "match", owners: ["ui/responsive-menu.tsx", "ui/chip-menu.tsx"] },
  { id: "palette", tock: "packages/ui/src/command.tsx", scope: "keep-layout", why: "Tock keeps its palette layout; spacing, surfaces and states still match", owners: ["shared/command-menu-search.tsx"] },
  { id: "composer", tock: "apps/web composer", scope: "keep-layout", why: "Tock keeps its composer layout", owners: ["shared/composer/composer.tsx", "shared/composer/plus-menu.tsx", "features/thread/composer-footer.tsx", "shared/model-picker-lab/picker.tsx"] },
  { id: "sidebar", tock: "apps/web sidebar", scope: "keep-layout", why: "Tock keeps its sidebar layout", owners: ["shared/app-sidebar.tsx", "shared/sidebar-threads.tsx", "ui/sidebar.tsx", "shared/sidebar-mode-toggle.tsx", "shared/user-menu.tsx", "shared/thread-automation-row.tsx"] },
  { id: "out", tock: "", scope: "out", why: "Capy surface Tock does not have (right pane, tabs, issues, settings, captains, explore, drive, pulls, machines, cost)", owners: ["features/thread/pane/", "shared/issues/", "features/settings/", "features/captain/", "features/explore/", "features/drive/", "features/pulls/", "shared/pull-view/", "shared/files/", "shared/drive/", "shared/new-thread/", "features/threads/", "shared/overview-section.tsx", "shared/diff-stat.tsx", "features/thread/cost-badge.tsx", "features/thread/context-meter.tsx", "shared/thread-machine-mark.tsx", "shared/machine-config.tsx", "shared/minimap.tsx", "ui/right-panel.tsx", "features/auth/", "shared/share-dialog.tsx", "shared/thread-preview.tsx", "features/thread/thread-pane.tsx", "shared/app-top-bar.tsx", "shared/view-toolbar.tsx", "ui/", "features/thread/theme-preview-app.tsx", "shared/settings-sidebar.tsx", "features/thread/pane/"] },
]

/** The surface an owner file belongs to: the most specific matching entry wins, so ui/sonner.tsx beats the ui/ catch-all. */
export function surfaceOf(owner: string): Surface | undefined {
  let best: { s: Surface; len: number } | undefined
  for (const s of surfaces) for (const o of s.owners) if (owner.startsWith(o) && (!best || o.length > best.len)) best = { s, len: o.length }
  return best?.s
}
