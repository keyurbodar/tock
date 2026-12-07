import { PanelLeft, PanelRight, RefreshCw, Search, WifiOff } from "lucide-react"
import { dirOf } from "~/lib/dir"
import { channelIconComponent, channelToneClass } from "~/lib/glyph"
import { rpc, type ConnectionState } from "~/lib/rpc"
import { cn } from "~/lib/utils"
import { titleOf, useConnection, useSessionById } from "~/state/app-store"
import { useWorkspaceStore } from "~/state/workspace-store"

export interface ChatHeaderProps {
  readonly sessionId: string
  readonly className?: string
}

function ConnectionBadge({ state }: { readonly state: ConnectionState }) {
  if (state === "open") return null

  const label =
    state === "connecting"
      ? "Reconnecting…"
      : state === "unauthorized"
        ? "Sign in required"
        : "Offline"

  const isWarning = state === "connecting"

  return (
    <button
      type="button"
      onClick={() => rpc.reconnectNow(true)}
      title="Retry connection"
      className={cn(
        "inline-flex h-control-sm items-center gap-1.5 rounded-full border px-2.5 text-caption font-medium transition-colors duration-snap",
        isWarning
          ? "border-warning bg-warning text-warning"
          : "border-danger bg-danger text-danger",
      )}
    >
      {isWarning ? (
        <RefreshCw className="size-3 animate-spin" />
      ) : (
        <WifiOff className="size-3" />
      )}
      <span>{label}</span>
    </button>
  )
}

export function ChatHeader({ sessionId, className }: ChatHeaderProps) {
  const session = useSessionById(sessionId)
  const connection = useConnection()
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen)
  const rightSidebarOpen = useWorkspaceStore((s) => s.rightSidebarOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)
  const toggleRightSidebar = useWorkspaceStore((s) => s.toggleRightSidebar)
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen)

  const Icon = channelIconComponent(session?.meta?.icon, sessionId)
  const toneClass = channelToneClass(session?.meta?.tone, sessionId)
  const title = titleOf(session)

  return (
    <header
      className={cn(
        "glass-header z-20 flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-hairline px-3",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={() => toggleSidebar()}
          aria-label="Toggle left sidebar"
          aria-pressed={sidebarOpen}
          className={cn(
            "inline-flex size-control items-center justify-center rounded-lg text-secondary transition-colors duration-snap",
            "hover:bg-fill-ghost-hover hover:text-primary",
            sidebarOpen && "text-primary",
          )}
        >
          <PanelLeft className="size-4" />
        </button>

        <div className="flex min-w-0 items-center gap-2">
          <Icon className={cn("size-4 shrink-0", toneClass)} aria-hidden="true" />
          <h1
            className="truncate text-heading font-header text-primary"
            dir={dirOf(title)}
          >
            {title}
          </h1>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <ConnectionBadge state={connection} />

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search commands and chats"
          className={cn(
            "inline-flex h-control items-center gap-1.5 rounded-lg border border-hairline bg-fill-control px-2.5 text-caption font-medium text-secondary",
            "transition-colors duration-snap hover:bg-fill-control-hover hover:text-primary",
          )}
        >
          <Search className="size-3.5" />
          <kbd className="font-sans text-2xs text-muted">⌘K</kbd>
        </button>

        <button
          type="button"
          onClick={() => toggleRightSidebar()}
          aria-label="Toggle right sidebar"
          aria-pressed={rightSidebarOpen}
          className={cn(
            "inline-flex size-control items-center justify-center rounded-lg text-secondary transition-colors duration-snap",
            "hover:bg-fill-ghost-hover hover:text-primary",
            rightSidebarOpen && "text-primary",
          )}
        >
          <PanelRight className="size-4" />
        </button>
      </div>
    </header>
  )
}
