import { PanelLeftOpen, PanelRightOpen } from "lucide-react"
import { lazy, Suspense, useEffect, type ReactNode } from "react"
import { cn } from "~/lib/utils"
import { newThreadId, openThread } from "~/state/app-store"
import { useWorkspaceStore } from "~/state/workspace-store"
import { LeftSidebar } from "./LeftSidebar"
import { RightSidebar } from "./RightSidebar"

const LazyCommandPalette = lazy(() =>
  import("./CommandPalette").then((m) => ({ default: m.CommandPalette })),
)
const LazyPreviewDialog = lazy(() =>
  import("./PreviewDialog").then((m) => ({ default: m.PreviewDialog })),
)
const LazyShortcutsDialog = lazy(() =>
  import("./ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })),
)

export interface AppShellProps {
  readonly children: ReactNode
  readonly onNavigateThread: (id: string) => void
  readonly renderMarkdown?: (markdown: string) => ReactNode
  readonly header?: ReactNode
  readonly className?: string
}

export function AppShell({
  children,
  onNavigateThread,
  renderMarkdown,
  header,
  className,
}: AppShellProps) {
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen)
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen)
  const paletteOpen = useWorkspaceStore((s) => s.paletteOpen)
  const hasQuickPeek = useWorkspaceStore((s) => s.quickPeek !== null)
  const shortcutsOpen = useWorkspaceStore((s) => s.shortcutsOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return

      const key = e.key.toLowerCase()

      if (key === "k" && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        const cur = useWorkspaceStore.getState().paletteOpen
        useWorkspaceStore.getState().setPaletteOpen(!cur)
        return
      }

      if (key === "b" && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        useWorkspaceStore.getState().toggleSidebar()
        return
      }

      if (e.key === "." && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        useWorkspaceStore.getState().toggleRightSidebar()
        return
      }

      if (e.key === "/" && !e.altKey) {
        e.preventDefault()
        const cur = useWorkspaceStore.getState().shortcutsOpen
        useWorkspaceStore.getState().setShortcutsOpen(!cur)
        return
      }

      if (key === "n" && !e.altKey) {
        const target = e.target
        if (
          target instanceof HTMLElement &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return
        }
        e.preventDefault()
        const id = newThreadId()
        openThread(id)
        onNavigateThread(id)
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onNavigateThread])

  return (
    <div
      className={cn(
        "relative flex h-dvh w-full overflow-hidden bg-page text-primary",
        className,
      )}
    >
      {/* Left sidebar: desktop rail + responsive mobile drawer */}
      {sidebarOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={() => toggleSidebar(false)}
            className="dialog-backdrop fixed inset-0 z-30 md:hidden"
          />
          <LeftSidebar
            onNavigateThread={onNavigateThread}
            className="fixed inset-y-0 left-0 z-40 md:static md:z-auto"
          />
        </>
      )}

      {/* Main center stage */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-page">
        {/* Optional caller header, or compact floating reveal triggers when a sidebar is hidden */}
        {header ? (
          <div className="glass-header flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-b border-hairline px-3">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => toggleSidebar(true)}
                title="Show channels sidebar (⌘B)"
                aria-label="Show channels sidebar"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
              >
                <PanelLeftOpen className="size-4" />
              </button>
            )}
            <div className="min-w-0 flex-1">{header}</div>
            {!rightSidebarOpen && (
              <button
                type="button"
                onClick={() => toggleRightSidebar(true)}
                title="Show workspace panel (⌘.)"
                aria-label="Show workspace panel"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
              >
                <PanelRightOpen className="size-4" />
              </button>
            )}
          </div>
        ) : (
          <>
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => toggleSidebar(true)}
                title="Show channels sidebar (⌘B)"
                aria-label="Show channels sidebar"
                className="glass-pill absolute top-2.5 left-3 z-20 flex size-8 items-center justify-center rounded-lg border border-hairline text-secondary transition-colors hover:text-primary"
              >
                <PanelLeftOpen className="size-4" />
              </button>
            )}
            {!rightSidebarOpen && (
              <button
                type="button"
                onClick={() => toggleRightSidebar(true)}
                title="Show workspace panel (⌘.)"
                aria-label="Show workspace panel"
                className="glass-pill absolute top-2.5 right-3 z-20 flex size-8 items-center justify-center rounded-lg border border-hairline text-secondary transition-colors hover:text-primary"
              >
                <PanelRightOpen className="size-4" />
              </button>
            )}
          </>
        )}

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </div>
      </main>

      {/* Right workspace sidebar */}
      {rightSidebarOpen && (
        <RightSidebar
          renderMarkdown={renderMarkdown}
          onNavigateThread={onNavigateThread}
          className="hidden lg:flex"
        />
      )}

      {/* Global overlays (code-split off initial bundle) */}
      {hasQuickPeek && (
        <Suspense fallback={null}>
          <LazyPreviewDialog renderMarkdown={renderMarkdown} />
        </Suspense>
      )}
      {paletteOpen && (
        <Suspense fallback={null}>
          <LazyCommandPalette onNavigateThread={onNavigateThread} />
        </Suspense>
      )}
      {shortcutsOpen && (
        <Suspense fallback={null}>
          <LazyShortcutsDialog />
        </Suspense>
      )}
    </div>
  )
}
