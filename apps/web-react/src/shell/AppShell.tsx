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
      <a
        className="fixed start-3 top-3 z-20 -translate-x-[200vw] rounded-md bg-surface-panel px-3 py-1.5 text-body text-primary no-underline focus-visible:translate-x-0"
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById("main")?.focus()
        }}
      >
        Skip to chat
      </a>

      {sidebarOpen && (
        <div
          aria-hidden="true"
          onClick={() => toggleSidebar(false)}
          className="dialog-backdrop fixed inset-0 z-30 md:hidden"
        />
      )}

      <LeftSidebar
        onNavigateThread={onNavigateThread}
        className={cn(
          sidebarOpen && "max-md:fixed max-md:inset-y-0 max-md:start-0 max-md:z-40",
        )}
      />

      <main
        id="main"
        tabIndex={-1}
        className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-page"
      >
        {header && (
          <div className="glass-header flex h-[var(--workspace-topbar-height)] shrink-0 items-center gap-2 border-b border-hairline px-3">
            <div className="min-w-0 flex-1">{header}</div>
          </div>
        )}

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {children}
        </div>
      </main>

      {rightSidebarOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={() => toggleRightSidebar(false)}
            className="dialog-backdrop fixed inset-0 z-30 lg:hidden"
          />
          <RightSidebar
            renderMarkdown={renderMarkdown}
            onNavigateThread={onNavigateThread}
            className="max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-[min(24rem,92vw)] max-lg:shadow-popover"
          />
        </>
      )}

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
