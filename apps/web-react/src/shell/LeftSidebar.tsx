import { MAIN_THREAD_ID } from "@kiko/protocol"
import { useNavigate, useRouterState } from "@tanstack/react-router"
import {
  Add01Icon,
  Archive01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  Cancel01Icon,
  Clock01Icon,
  DashboardSquare01Icon,
  Delete02Icon,
  FilterHorizontalIcon,
  Folder01Icon,
  Globe02Icon,
  HelpCircleIcon,
  InformationCircleIcon,
  KeyboardIcon,
  Logout01Icon,
  Mail01Icon,
  MailOpen01Icon,
  PaintBoardIcon,
  PencilEdit02Icon,
  PinIcon,
  PinOffIcon,
  Search01Icon,
  Settings01Icon,
  Tick01Icon,
} from "@hugeicons/core-free-icons"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react"
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  Button,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuShortcut,
  MenuSubmenu,
  MenuSubmenuTrigger,
  MenuTrigger,
  Orb,
  ScrollArea,
  buttonClass,
  menuItemClass,
  stackedThreadToast,
  toastManager,
} from "~/components/ui"
import { AppIcon, MoreDotsIcon } from "~/components/ui/huge-icon"
import { behavior } from "~/lib/behavior"
import { MAIN_CHAT_NAME, getChatDisplayTitle, isEmptyDraftChat } from "~/lib/chat-identity"
import { applyBubbleStrength, applyTheme, getStoredBubbleStrength, getStoredTheme, type YukiBubbleStrength, type YukiTheme } from "~/lib/theme"
import { dirOf } from "~/lib/dir"
import { lockAxis, rubberBand } from "~/lib/gesture"
import { glyphOf } from "~/lib/glyph"
import { limits } from "~/lib/limits"
import {
  THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
  clampThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
} from "~/lib/threadSidebarWidth"
import { cn } from "~/lib/utils"
import {
  createChannel,
  deleteThread,
  noMeta,
  openThread,
  pushAppToast,
  titleOf,
  updateThread,
  useActiveThreadId,
  useOwner,
  useSessions,
  useSubagentByChildThread,
  useThreadSidebarSubagents,
  warmThread,
  type OwnerProfile,
  type Session,
} from "~/state/app-store"
import { useRoutinesQuery } from "~/state/queries"
import { useWorkspaceStore } from "~/state/workspace-store"
import { ChannelIconColorDialog } from "./ChannelIconColorDialog"
import { hold } from "./resize"
import { SidebarPeek, hidePeek, peekEnter, peekLeave } from "./SidebarPeek"
import { YukiMonoFace } from "./YukiMonoFace"

export interface LeftSidebarProps {
  readonly onNavigateThread: (id: string) => void
  readonly peek?: boolean
  readonly onPeekPointerEnter?: () => void
  readonly onPeekPointerLeave?: () => void
  readonly onPeekClose?: () => void
  readonly className?: string
}

interface UndoNotice {
  readonly id: string
  readonly title: string
  readonly previousArchived: boolean
}

type SidebarFilter = "all" | "running" | "needs" | "pinned"

const SECTION_TINTS = [
  { id: "green", label: "Green", textClass: "text-(--yk-tint-green)", swatchClass: "bg-(--yk-tint-green)" },
  { id: "blue", label: "Blue", textClass: "text-(--yk-tint-blue)", swatchClass: "bg-(--yk-tint-blue)" },
  { id: "rose", label: "Rose", textClass: "text-(--yk-tint-rose)", swatchClass: "bg-(--yk-tint-rose)" },
  { id: "yellow", label: "Yellow", textClass: "text-(--yk-tint-yellow)", swatchClass: "bg-(--yk-tint-yellow)" },
  { id: "violet", label: "Violet", textClass: "text-(--yk-tint-violet)", swatchClass: "bg-(--yk-tint-violet)" },
  { id: "orange", label: "Orange", textClass: "text-(--yk-tint-orange)", swatchClass: "bg-(--yk-tint-orange)" },
  { id: "aqua", label: "Aqua", textClass: "text-(--yk-tint-aqua)", swatchClass: "bg-(--yk-tint-aqua)" },
] as const

type SectionTintId = (typeof SECTION_TINTS)[number]["id"]

interface StoredSection {
  readonly name: string
  readonly tint: SectionTintId
}

interface SectionOption {
  readonly name: string
  readonly tint: SectionTintId
  readonly inkClass: string
}

interface SectionFolderGroup extends SectionOption {
  readonly sessions: readonly Session[]
}

const SIDEBAR_SECTIONS_STORAGE_KEY = "kiko.sidebar.sections.v1"
const DEFAULT_SIDEBAR_WIDTH = 256
const MIN_SIDEBAR_WIDTH = 220
const MAX_SIDEBAR_WIDTH = 360

function isSectionTintId(value: unknown): value is SectionTintId {
  return typeof value === "string" && SECTION_TINTS.some((entry) => entry.id === value)
}

function sectionInkClass(tint: SectionTintId): string {
  return SECTION_TINTS.find((entry) => entry.id === tint)?.textClass ?? "text-(--yk-tint-green)"
}

function defaultTintForSectionName(name: string): SectionTintId {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return SECTION_TINTS[hash % SECTION_TINTS.length]?.id ?? "green"
}

function readStoredSections(): readonly StoredSection[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const result: StoredSection[] = []
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue
      const candidate = item as { readonly name?: unknown; readonly tint?: unknown }
      if (typeof candidate.name !== "string") continue
      const name = candidate.name.trim().slice(0, 80)
      if (!name) continue
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      result.push({
        name,
        tint: isSectionTintId(candidate.tint) ? candidate.tint : defaultTintForSectionName(name),
      })
    }
    return result
  } catch {
    return []
  }
}

function writeStoredSections(sections: readonly StoredSection[]): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(SIDEBAR_SECTIONS_STORAGE_KEY, JSON.stringify(sections))
  } catch {
    // Ignore storage quota errors.
  }
}

function isSessionRunning(session: Session): boolean {
  return Boolean(session.busy || session.status === "working")
}

function isSessionNeedsYou(session: Session): boolean {
  return session.status === "needs" || Boolean(session.meta?.unread)
}

function matchesSearchQuery(session: Session, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true
  const title = getChatDisplayTitle(session.id, titleOf(session)).toLowerCase()
  if (title.includes(normalizedQuery)) return true
  const preview = session.preview?.toLowerCase() ?? ""
  if (preview.includes(normalizedQuery)) return true
  const folder = session.meta?.folder?.toLowerCase() ?? ""
  return folder.includes(normalizedQuery)
}

function matchesSidebarFilter(session: Session, filter: SidebarFilter): boolean {
  switch (filter) {
    case "all":
      return true
    case "running":
      return isSessionRunning(session)
    case "needs":
      return isSessionNeedsYou(session)
    case "pinned":
      return Boolean(session.meta?.pinned)
    default: {
      const _exhaustive: never = filter
      return _exhaustive
    }
  }
}

const INITIAL_RECENTS_COUNT = 5

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })
const initialOf = (name: string) =>
  graphemes.segment(name.trim())[Symbol.iterator]().next().value?.segment.toLocaleUpperCase()

const rowEnd =
  "absolute end-1 top-1/2 -translate-y-1/2 flex gap-0 opacity-0 transition-opacity duration-fast group-hover/row:opacity-100 group-focus-within/row:opacity-100 group-has-[[aria-expanded=true]]/row:opacity-100 group-has-[[data-popup-open]]/row:opacity-100 pointer-coarse:opacity-100"

const rowTitleMask =
  "[--row-actions:--spacing(7)] group-hover/row:[mask-image:linear-gradient(to_left,transparent_var(--row-actions),black_calc(var(--row-actions)+--spacing(4)))] group-focus-within/row:[mask-image:linear-gradient(to_left,transparent_var(--row-actions),black_calc(var(--row-actions)+--spacing(4)))] group-has-[[aria-expanded=true]]/row:[mask-image:linear-gradient(to_left,transparent_var(--row-actions),black_calc(var(--row-actions)+--spacing(4)))] group-has-[[data-popup-open]]/row:[mask-image:linear-gradient(to_left,transparent_var(--row-actions),black_calc(var(--row-actions)+--spacing(4)))]"

function readStoredNumber(key: string): number | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === null) return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  } catch {
    return null
  }
}

function writeStoredNumber(key: string, value: number): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(key, String(Math.round(value)))
  } catch {
    // Ignore storage quota errors.
  }
}

function isSubagentThreadSession(session: Session): boolean {
  const extra = session as Session & {
    readonly threadKind?: string
    readonly parentThreadId?: string | null
  }
  return extra.threadKind === "subagent" || Boolean(extra.parentThreadId)
}

function RenameField({
  session,
  onClose,
}: {
  readonly session: Session
  readonly onClose: () => void
}) {
  const label = getChatDisplayTitle(session.id, titleOf(session))
  const [draft, setDraft] = useState(label)
  const inputRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    el.select()
  }, [])

  const commit = (value: string | undefined) => {
    if (doneRef.current) return
    doneRef.current = true
    onClose()
    const title = value?.trim()
    if (!title || title === label) return
    void updateThread(session.id, { title }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t rename chat",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation()
    if (e.key === "Enter") {
      e.preventDefault()
      commit(e.currentTarget.value)
    } else if (e.key === "Escape") {
      e.preventDefault()
      commit(undefined)
    }
  }

  return (
    <input
      ref={inputRef}
      data-rename=""
      maxLength={200}
      aria-label="Chat name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={handleKeyDown}
      onBlur={(e) => commit(e.currentTarget.value)}
      className="-mx-1 w-full rounded-sm bg-surface-2 px-1 text-base pointer-fine:text-body text-primary caret-(--cds-fill-accent) outline-none focus-visible:shadow-focus"
    />
  )
}

function DeleteChannelConfirmDialog({
  session,
  open,
  onOpenChange,
  onConfirm,
}: {
  readonly session: Session | null
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onConfirm: (session: Session) => void
}) {
  const label = session ? getChatDisplayTitle(session.id, titleOf(session)) : "chat"

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup className="max-w-100">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {label}?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently removes the chat and its message history. This cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose className={buttonClass("secondary", "sm")}>Cancel</AlertDialogClose>
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              if (!session) return
              onOpenChange(false)
              onConfirm(session)
            }}
          >
            Delete
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}

function SectionRenameField({
  currentName,
  onCommit,
  onCancel,
}: {
  readonly currentName: string
  readonly onCommit: (nextName: string) => void
  readonly onCancel: () => void
}) {
  const [draft, setDraft] = useState(currentName)
  const inputRef = useRef<HTMLInputElement>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    el.select()
  }, [])

  const finish = (value: string | undefined) => {
    if (doneRef.current) return
    doneRef.current = true
    const trimmed = value?.trim().slice(0, 80)
    if (!trimmed || trimmed === currentName) {
      onCancel()
      return
    }
    onCommit(trimmed)
  }

  return (
    <input
      ref={inputRef}
      maxLength={80}
      aria-label="Section name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === "Enter") {
          e.preventDefault()
          finish(e.currentTarget.value)
        } else if (e.key === "Escape") {
          e.preventDefault()
          finish(undefined)
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
      className="-mx-1 w-full rounded-sm bg-surface-2 px-1 text-base pointer-fine:text-footnote text-primary caret-(--cds-fill-accent) outline-none focus-visible:shadow-focus"
    />
  )
}

function SectionActionMenu({
  sectionName,
  onStartRename,
  onDelete,
}: {
  readonly sectionName: string
  readonly onStartRename: () => void
  readonly onDelete: () => void
}) {
  return (
    <Menu>
      <MenuTrigger
        data-row-more=""
        aria-label={`More for ${sectionName} section`}
        className={buttonClass("ghost", "icon-xs")}
        onClick={(e) => {
          e.stopPropagation()
          hidePeek()
        }}
      >
        <MoreDotsIcon size={15} />
      </MenuTrigger>
      <MenuContent side="bottom" align="start">
        <MenuItem onClick={() => requestAnimationFrame(onStartRename)}>
          <AppIcon icon={PencilEdit02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Rename section
          </span>
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={onDelete}>
          <AppIcon icon={Delete02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Delete section
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

function ChannelActionMenu({
  session,
  sections,
  onMoveToSection,
  onStartRename,
  onOpenIconPicker,
  onToggleArchive,
  onRequestDelete,
  triggerClassName,
  iconSize = 15,
}: {
  readonly session: Session
  readonly sections: readonly SectionOption[]
  readonly onMoveToSection: (folder: string | null) => void
  readonly onStartRename: () => void
  readonly onOpenIconPicker: () => void
  readonly onToggleArchive: () => void
  readonly onRequestDelete: () => void
  readonly triggerClassName: string
  readonly iconSize?: number
}) {
  const label = getChatDisplayTitle(session.id, titleOf(session))
  const unread = Boolean(session.meta?.unread)
  const pinned = Boolean(session.meta?.pinned)
  const archived = Boolean(session.meta?.archived)
  const currentFolder = session.meta?.folder?.trim() || null

  const handleTogglePin = () => {
    void updateThread(session.id, { pinned: !pinned }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t update pin",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }

  const handleToggleUnread = () => {
    void updateThread(session.id, { unread: !unread }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t update unread state",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }

  return (
    <Menu>
      <MenuTrigger
        data-row-more=""
        aria-label={`More for the ${label} chat`}
        className={triggerClassName}
        onClick={(e) => {
          e.stopPropagation()
          hidePeek()
        }}
      >
        <MoreDotsIcon size={iconSize} />
      </MenuTrigger>
      <MenuContent side="bottom" align="start">
        {!archived && (
          <MenuItem onClick={handleTogglePin}>
            <AppIcon icon={pinned ? PinOffIcon : PinIcon} size={15} />
            <span data-slot="menu-item-label" className="min-w-0 truncate">
              {pinned ? "Unpin" : "Pin"}
            </span>
          </MenuItem>
        )}
        {!archived && (
          <MenuSubmenu>
            <MenuSubmenuTrigger className={menuItemClass}>
              <AppIcon icon={Folder01Icon} size={15} />
              <span data-slot="menu-item-label" className="min-w-0 flex-1 truncate">
                Move to section
              </span>
              <AppIcon icon={ArrowRight01Icon} size={14} className="ms-auto text-muted" />
            </MenuSubmenuTrigger>
            <MenuContent side="right" align="start" sideOffset={4}>
              {sections.length > 0 ? (
                sections.map((section) => {
                  const isCurrent = currentFolder === section.name
                  return (
                    <MenuItem
                      key={section.name}
                      onClick={() => {
                        if (!isCurrent) onMoveToSection(section.name)
                      }}
                    >
                      <AppIcon icon={Folder01Icon} size={14} className={section.inkClass} />
                      <span data-slot="menu-item-label" className="min-w-0 flex-1 truncate">
                        {section.name}
                      </span>
                      {isCurrent && (
                        <AppIcon icon={Tick01Icon} size={14} className="ms-auto text-primary" />
                      )}
                    </MenuItem>
                  )
                })
              ) : (
                <MenuItem disabled>
                  <span className="text-muted">No sections yet</span>
                </MenuItem>
              )}
              {currentFolder && (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => onMoveToSection(null)}>
                    <AppIcon icon={Cancel01Icon} size={14} className="text-secondary" />
                    <span data-slot="menu-item-label" className="min-w-0 truncate">
                      Remove from section
                    </span>
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </MenuSubmenu>
        )}
        <MenuItem onClick={() => requestAnimationFrame(onStartRename)}>
          <AppIcon icon={PencilEdit02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Rename
          </span>
        </MenuItem>
        <MenuItem onClick={onOpenIconPicker}>
          <AppIcon icon={PaintBoardIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Icon &amp; color…
          </span>
        </MenuItem>
        {!archived && (
          <MenuItem onClick={handleToggleUnread}>
            <AppIcon icon={unread ? MailOpen01Icon : Mail01Icon} size={15} />
            <span data-slot="menu-item-label" className="min-w-0 truncate">
              {unread ? "Mark read" : "Mark unread"}
            </span>
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem onClick={onToggleArchive}>
          <AppIcon icon={Archive01Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            {archived ? "Unarchive" : "Archive"}
          </span>
        </MenuItem>
        <MenuItem variant="destructive" onClick={onRequestDelete}>
          <AppIcon icon={Delete02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Delete
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

function InlineSubagentFaces({
  threadId,
  hideOnHover = true,
  activeOnly = false,
}: {
  readonly threadId: string
  readonly hideOnHover?: boolean
  readonly activeOnly?: boolean
}) {
  const badges = useThreadSidebarSubagents(threadId)
  const sorted = useMemo(() => {
    const active = badges.filter((b) => b.status === "running" || b.status === "queued")
    const list = activeOnly ? active : active.length > 0 ? active : badges
    return list.slice(0, 3)
  }, [activeOnly, badges])

  if (sorted.length === 0) return null

  const activeCount = badges.filter((b) => b.status === "running" || b.status === "queued").length
  const ariaLabel =
    activeCount > 0
      ? `${activeCount} active ${activeCount === 1 ? "subagent" : "subagents"}`
      : `${badges.length} ${badges.length === 1 ? "subagent" : "subagents"}`

  return (
    <span
      aria-label={ariaLabel}
      className={cn(
        "flex shrink-0 items-center gap-[2px]",
        hideOnHover && "group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden",
      )}
    >
      {sorted.map((badge) => (
        <YukiMonoFace
          key={badge.taskId}
          name={badge.title || badge.taskId}
          hue={badge.hue}
          status={badge.status}
          size={15}
          bg="var(--yk-bg)"
          showDot={false}
        />
      ))}
    </span>
  )
}

function ChannelRow({
  session,
  open,
  renaming,
  showIcon,
  draggableToPin,
  sections,
  onMoveToSection,
  onStartRename,
  onFinishRename,
  onOpenIconPicker,
  onToggleArchive,
  onRequestDelete,
  onSelect,
  onDragPinState,
  onCommitPin,
}: {
  readonly session: Session
  readonly open: boolean
  readonly renaming: boolean
  readonly showIcon: boolean
  readonly draggableToPin: boolean
  readonly sections: readonly SectionOption[]
  readonly onMoveToSection: (folder: string | null) => void
  readonly onStartRename: () => void
  readonly onFinishRename: () => void
  readonly onOpenIconPicker: () => void
  readonly onToggleArchive: () => void
  readonly onRequestDelete: () => void
  readonly onSelect: () => void
  readonly onDragPinState: (overPins: boolean) => void
  readonly onCommitPin: (id: string) => void
}) {
  const g = glyphOf(session)
  const GlyphIcon = g.Icon
  const label = getChatDisplayTitle(session.id, titleOf(session))
  const unread = Boolean(session.meta?.unread)
  const subagents = useThreadSidebarSubagents(session.id)
  const hasActiveSubagents = subagents.some(
    (badge) => badge.status === "running" || badge.status === "queued",
  )
  const orbStatus =
    session.status === "working" || session.status === "needs" || session.status === "failed"
      ? session.status
      : session.busy
        ? "working"
        : null

  const rowRef = useRef<HTMLLIElement>(null)
  const warmTimerRef = useRef<number | undefined>(undefined)
  const suppressClickRef = useRef(false)

  useEffect(() => () => clearTimeout(warmTimerRef.current), [])

  const handlePointerDown = (e: ReactPointerEvent<HTMLAnchorElement>) => {
    if (renaming) return

    if (e.pointerType === "touch") {
      const target = rowRef.current
      const startX = e.clientX
      const startY = e.clientY
      let canceled = false
      const holdTimer = window.setTimeout(() => {
        if (canceled || !target) return
        suppressClickRef.current = true
        target.querySelector<HTMLElement>("[data-row-more]")?.click()
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            suppressClickRef.current = false
          }),
        )
      }, behavior.holdMs)

      const cancelHold = () => {
        canceled = true
        clearTimeout(holdTimer)
        window.removeEventListener("pointermove", onMove)
        window.removeEventListener("pointerup", cancelHold)
        window.removeEventListener("pointercancel", cancelHold)
      }
      const onMove = (ev: PointerEvent) => {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > limits["swipe-intent"]) {
          cancelHold()
        }
      }
      window.addEventListener("pointermove", onMove, { passive: true })
      window.addEventListener("pointerup", cancelHold, { once: true })
      window.addEventListener("pointercancel", cancelHold, { once: true })
      return
    }

    if (!draggableToPin || e.button !== 0 || e.pointerType !== "mouse") return
    const li = rowRef.current
    if (!li) return

    const startX = e.clientX
    const startY = e.clientY
    let axis: "x" | "y" | undefined
    let ghost: HTMLElement | null = null
    let overPins = false

    const cleanup = (didDrag: boolean) => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      window.removeEventListener("keydown", onKey)
      onDragPinState(false)
      if (didDrag) {
        suppressClickRef.current = true
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            suppressClickRef.current = false
          }),
        )
      }
    }

    const hitPinsZone = (clientX: number, clientY: number) => {
      const pinsEl = document.querySelector<HTMLElement>("[data-pins]")
      if (pinsEl) {
        const rect = pinsEl.getBoundingClientRect()
        return (
          clientX >= rect.left - 12 &&
          clientX <= rect.right + 12 &&
          clientY >= rect.top - 16 &&
          clientY <= rect.bottom + 16
        )
      }
      const navEl = li.closest("nav")
      if (!navEl) return false
      const navRect = navEl.getBoundingClientRect()
      return (
        clientX >= navRect.left &&
        clientX <= navRect.right &&
        clientY >= navRect.top + 40 &&
        clientY <= navRect.top + 150
      )
    }

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX
      const dy = ev.clientY - startY
      if (!axis) {
        axis = lockAxis(dx, dy)
        if (!axis) return
        if (axis === "x") {
          cleanup(false)
          return
        }
        hidePeek()
        const rect = li.getBoundingClientRect()
        const clone = li.cloneNode(true) as HTMLElement
        clone.style.position = "fixed"
        clone.style.left = `${rect.left}px`
        clone.style.top = `${rect.top}px`
        clone.style.width = `${rect.width}px`
        clone.style.margin = "0"
        clone.style.zIndex = "50"
        clone.style.pointerEvents = "none"
        clone.style.opacity = "0.92"
        clone.style.borderRadius = "6px"
        clone.style.background = "var(--cds-surface-popover)"
        clone.style.boxShadow = "0 12px 30px rgb(0 0 0 / 0.4)"
        document.body.appendChild(clone)
        ghost = clone
      }
      if (ghost) {
        ghost.style.transform = `translate3d(0, ${dy}px, 0)`
        const nowOver = hitPinsZone(ev.clientX, ev.clientY)
        if (nowOver !== overPins) {
          overPins = nowOver
          onDragPinState(nowOver)
        }
      }
    }

    const onUp = () => {
      const didDrag = ghost !== null
      if (ghost) {
        const gEl = ghost
        if (overPins) {
          const pinsEl = document.querySelector<HTMLElement>("[data-pins]")
          const targetRect = pinsEl?.getBoundingClientRect()
          const ghostRect = gEl.getBoundingClientRect()
          const toX = targetRect ? targetRect.left + targetRect.width / 2 - ghostRect.left - ghostRect.width / 2 : 0
          const toY = targetRect ? targetRect.top + targetRect.height / 2 - ghostRect.top - ghostRect.height / 2 : -40
          const anim = gEl.animate(
            [
              { transform: gEl.style.transform, opacity: 0.92 },
              { transform: `translate3d(${toX}px, ${toY}px, 0) scale(0.7)`, opacity: 0 },
            ],
            { duration: 180, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" },
          )
          anim.onfinish = () => gEl.remove()
          onCommitPin(session.id)
        } else {
          gEl.remove()
        }
        ghost = null
      }
      cleanup(didDrag)
    }

    const onCancel = () => {
      ghost?.remove()
      ghost = null
      cleanup(false)
    }

    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault()
        onCancel()
      }
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp, { once: true })
    window.addEventListener("pointercancel", onCancel, { once: true })
    window.addEventListener("keydown", onKey)
  }

  return (
    <li
      ref={rowRef}
      data-row-wrap=""
      data-id={session.id}
      className={cn(
        "group/row relative rounded-md transition-colors duration-fast",
        open
          ? "bg-selected hover:bg-selected-hover [--yk-bg:var(--yk-n-5)]"
          : "hover:bg-hover hover:[--yk-bg:var(--yk-n-4)]",
      )}
      onContextMenu={(e) => {
        e.preventDefault()
        hidePeek()
        e.currentTarget.querySelector<HTMLElement>("[data-row-more]")?.click()
      }}
    >
      <a
        href={`/t/${session.id}`}
        data-row=""
        className="flex h-8 w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-start text-body no-underline outline-hidden focus-visible:shadow-focus"
        aria-current={open ? "page" : undefined}
        aria-label={`${label} chat`}
        onPointerDown={handlePointerDown}
        onPointerEnter={(e) => {
          clearTimeout(warmTimerRef.current)
          warmTimerRef.current = window.setTimeout(
            () => warmThread(session.id),
            limits["preload-intent-ms"],
          )
          peekEnter(session, e.currentTarget, "side")
        }}
        onPointerLeave={() => {
          clearTimeout(warmTimerRef.current)
          peekLeave()
        }}
        onClick={(e) => {
          e.preventDefault()
          hidePeek()
          if (suppressClickRef.current) return
          if (!renaming) onSelect()
        }}
        onDoubleClick={() => onStartRename()}
      >
        {showIcon && (
          <span className="grid size-4.5 flex-none place-items-center">
            <GlyphIcon size={18} className="size-4.5" />
          </span>
        )}
        <span
          dir={dirOf(label)}
          className={cn(
            "min-w-0 flex-1 truncate font-medium",
            rowTitleMask,
            open ? "text-primary" : "text-primary/90",
          )}
          title={label}
        >
          {renaming ? <RenameField session={session} onClose={onFinishRename} /> : label}
        </span>
        {orbStatus === "needs" ? (
          <span
            aria-label="Needs you"
            className="size-[7px] flex-none rounded-full bg-(--yk-needs-you) group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden"
          />
        ) : subagents.length > 0 && (hasActiveSubagents || !orbStatus) ? (
          <InlineSubagentFaces threadId={session.id} />
        ) : orbStatus ? (
          <span className="flex-none group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden">
            <Orb status={orbStatus} />
          </span>
        ) : unread && !open ? (
          <span
            aria-label="Unread"
            className="size-[7px] flex-none rounded-full bg-(--yk-needs-you) group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden"
          />
        ) : null}
      </a>
      <span data-part="row-end" className={rowEnd}>
        <ChannelActionMenu
          session={session}
          sections={sections}
          onMoveToSection={onMoveToSection}
          onStartRename={onStartRename}
          onOpenIconPicker={onOpenIconPicker}
          onToggleArchive={onToggleArchive}
          onRequestDelete={onRequestDelete}
          triggerClassName={buttonClass("ghost", "icon-xs")}
        />
      </span>
    </li>
  )
}

function SettingsMenu({
  owner,
  onOpenShortcuts,
}: {
  readonly owner: OwnerProfile | null
  readonly onOpenShortcuts: () => void
}) {
  const displayName = owner?.name || "Owner"
  const [theme, setTheme] = useState<YukiTheme>(() => getStoredTheme())
  const [bubbles, setBubbles] = useState<YukiBubbleStrength>(() => getStoredBubbleStrength())

  const handleSelectTheme = (next: YukiTheme) => {
    setTheme(next)
    applyTheme(next)
  }

  const handleSelectBubbles = (next: YukiBubbleStrength) => {
    setBubbles(next)
    applyBubbleStrength(next)
  }

  return (
    <Menu>
      <MenuTrigger
        className="grid size-8 flex-none cursor-pointer place-items-center rounded-md text-secondary outline-hidden transition-colors duration-fast hover:bg-hover hover:text-primary aria-expanded:bg-hover data-popup-open:bg-hover focus-visible:shadow-focus"
        aria-label="Settings and account"
      >
        <AppIcon icon={Settings01Icon} size={18} />
      </MenuTrigger>
      <MenuContent side="top" align="end" className="w-65.5">
        <div className="flex items-center gap-2 px-2.5 pt-1.5 pb-2">
          <span
            className="grid size-avatar-sm flex-none place-items-center rounded-full bg-(--cds-fill-warning) text-2xs leading-none font-semibold text-inverse"
            aria-hidden="true"
          >
            {initialOf(displayName) ?? "·"}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-body font-control text-primary">{displayName}</div>
            {owner?.email && (
              <div className="truncate text-caption text-secondary">{owner.email}</div>
            )}
          </div>
        </div>
        <MenuSeparator />
        <div className="flex flex-col gap-2 px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption text-secondary">Theme</span>
            <div className="inline-flex rounded-md bg-sunken p-0.5">
              {(["neutral", "moss"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleSelectTheme(t)}
                  className={cn(
                    "cursor-pointer rounded-sm px-2 py-0.5 text-caption capitalize transition-colors duration-fast",
                    theme === t
                      ? "bg-selected text-primary font-medium"
                      : "text-secondary hover:bg-hover hover:text-primary",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption text-secondary">Bubbles</span>
            <div className="inline-flex rounded-md bg-sunken p-0.5">
              {(["soft", "medium", "deep"] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => handleSelectBubbles(b)}
                  className={cn(
                    "cursor-pointer rounded-sm px-1.5 py-0.5 text-caption capitalize transition-colors duration-fast",
                    bubbles === b
                      ? "bg-selected text-primary font-medium"
                      : "text-secondary hover:bg-hover hover:text-primary",
                  )}
                >
                  {b}
                </button>
              ))}
            </div>
          </div>
        </div>
        <MenuSeparator />
        <MenuItem>
          <AppIcon icon={Settings01Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Settings
          </span>
        </MenuItem>
        <MenuItem>
          <AppIcon icon={Globe02Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Language
          </span>
          <MenuShortcut>
            <AppIcon icon={ArrowRight01Icon} size={14} />
          </MenuShortcut>
        </MenuItem>
        <MenuItem onClick={onOpenShortcuts}>
          <AppIcon icon={KeyboardIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Keyboard shortcuts
          </span>
          <MenuShortcut>⌘ /</MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem>
          <AppIcon icon={HelpCircleIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Get help
          </span>
        </MenuItem>
        <MenuItem>
          <AppIcon icon={InformationCircleIcon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Learn more
          </span>
          <MenuShortcut>
            <AppIcon icon={ArrowRight01Icon} size={14} />
          </MenuShortcut>
        </MenuItem>
        <MenuSeparator />
        <MenuItem>
          <AppIcon icon={Logout01Icon} size={15} />
          <span data-slot="menu-item-label" className="min-w-0 truncate">
            Log out
          </span>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

export function LeftSidebar({
  onNavigateThread,
  peek = false,
  onPeekPointerEnter,
  onPeekPointerLeave,
  onPeekClose,
  className,
}: LeftSidebarProps) {
  const sessions = useSessions()
  const activeThreadId = useActiveThreadId()
  const activeSubagent = useSubagentByChildThread(activeThreadId)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()
  const isRoutinesRoute =
    pathname.startsWith("/routines") || pathname.startsWith("/scheduled")
  const isExploreRoute = pathname === "/explore" || pathname.startsWith("/explore/")
  const isNonThreadRoute = isRoutinesRoute || isExploreRoute
  const effectiveActiveThreadId = isNonThreadRoute
    ? null
    : (activeSubagent?.parentThreadId ?? activeThreadId)
  const owner = useOwner()
  const { data: routines = [] } = useRoutinesQuery()

  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen)
  const setStoreSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth)
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)

  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [iconPickerSession, setIconPickerSession] = useState<Session | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Session | null>(null)
  const [showAllRecents, setShowAllRecents] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [droppingPin, setDroppingPin] = useState(false)
  const [undoNotice, setUndoNotice] = useState<UndoNotice | null>(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [activeFilter, setActiveFilter] = useState<SidebarFilter>("all")
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set())
  const [storedSections, setStoredSections] = useState<readonly StoredSection[]>(() =>
    readStoredSections(),
  )
  const [creatingSection, setCreatingSection] = useState(false)
  const [newSectionName, setNewSectionName] = useState("")
  const [newSectionTint, setNewSectionTint] = useState<SectionTintId>("green")
  const [renamingSection, setRenamingSection] = useState<string | null>(null)

  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  )
  const [localWidth, setLocalWidth] = useState<number>(
    () => readStoredNumber(THREAD_SIDEBAR_WIDTH_STORAGE_KEY) ?? DEFAULT_SIDEBAR_WIDTH,
  )

  const asideRef = useRef<HTMLElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const createSectionInputRef = useRef<HTMLInputElement>(null)
  const undoTimerRef = useRef<number | undefined>(undefined)
  const mainWarmTimerRef = useRef<number | undefined>(undefined)

  const minSidebarWidth = MIN_SIDEBAR_WIDTH
  const maxSidebarWidth = Math.min(
    MAX_SIDEBAR_WIDTH,
    resolveThreadSidebarMaximumWidth(viewportWidth, minSidebarWidth),
  )
  const renderedWidth = clampThreadSidebarWidth(localWidth, minSidebarWidth, maxSidebarWidth)

  const commitSidebarWidth = useCallback(
    (next: number) => {
      const clamped = clampThreadSidebarWidth(
        next,
        minSidebarWidth,
        Math.min(
          MAX_SIDEBAR_WIDTH,
          resolveThreadSidebarMaximumWidth(
            typeof window === "undefined" ? viewportWidth : window.innerWidth,
            minSidebarWidth,
          ),
        ),
      )
      setLocalWidth(clamped)
      writeStoredNumber(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, clamped)
      setStoreSidebarWidth?.(clamped)
      asideRef.current?.style.setProperty("--sidebar-width", `${clamped}px`)
    },
    [minSidebarWidth, setStoreSidebarWidth, viewportWidth],
  )

  useEffect(() => {
    if (typeof window === "undefined") return
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener("resize", onResize, { passive: true })
    return () => window.removeEventListener("resize", onResize)
  }, [])

  useEffect(() => {
    asideRef.current?.style.setProperty("--sidebar-width", `${renderedWidth}px`)
  }, [renderedWidth])

  useEffect(() => {
    return () => {
      clearTimeout(undoTimerRef.current)
      clearTimeout(mainWarmTimerRef.current)
    }
  }, [])

  const mainSession = useMemo(
    () => sessions.find((s) => s.id === MAIN_THREAD_ID) ?? null,
    [sessions],
  )
  const mainPeekSession = useMemo<Session>(
    () =>
      mainSession ?? {
        id: MAIN_THREAD_ID,
        title: MAIN_CHAT_NAME,
        preview: "",
        messageCount: 0,
        updatedAt: null,
        busy: false,
        status: "idle",
        needs: null,
        needsKind: null,
        meta: noMeta,
      },
    [mainSession],
  )
  const mainSubagents = useThreadSidebarSubagents(MAIN_THREAD_ID)
  const activeMainSubagents = useMemo(
    () => mainSubagents.filter((b) => b.status === "running" || b.status === "queued"),
    [mainSubagents],
  )

  const channels = useMemo(
    () =>
      sessions.filter(
        (s) => s.id !== MAIN_THREAD_ID && !s.meta?.archived && !isSubagentThreadSession(s),
      ),
    [sessions],
  )
  const archivedChannels = useMemo(
    () =>
      sessions.filter(
        (s) => s.id !== MAIN_THREAD_ID && Boolean(s.meta?.archived) && !isSubagentThreadSession(s),
      ),
    [sessions],
  )

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const hasActiveFilter = normalizedQuery.length > 0 || activeFilter !== "all"

  const filterableChannels = useMemo(
    () => channels.filter((s) => Boolean(s.meta?.pinned) || Boolean(s.meta?.folder?.trim()) || !isEmptyDraftChat(s)),
    [channels],
  )

  const queryMatchedChannels = useMemo(
    () => filterableChannels.filter((s) => matchesSearchQuery(s, normalizedQuery)),
    [filterableChannels, normalizedQuery],
  )

  const filterCounts = useMemo(() => {
    let running = 0
    let needs = 0
    let pinned = 0
    for (const s of queryMatchedChannels) {
      if (isSessionRunning(s)) running++
      if (isSessionNeedsYou(s)) needs++
      if (s.meta?.pinned) pinned++
    }
    return {
      all: queryMatchedChannels.length,
      running,
      needs,
      pinned,
    }
  }, [queryMatchedChannels])

  const filteredChannels = useMemo(
    () => queryMatchedChannels.filter((s) => matchesSidebarFilter(s, activeFilter)),
    [activeFilter, queryMatchedChannels],
  )

  const allSectionOptions = useMemo<readonly SectionOption[]>(() => {
    const byLower = new Map<string, SectionOption>()
    for (const stored of storedSections) {
      byLower.set(stored.name.toLowerCase(), {
        name: stored.name,
        tint: stored.tint,
        inkClass: sectionInkClass(stored.tint),
      })
    }
    for (const session of channels) {
      const folder = session.meta?.folder?.trim()
      if (!folder) continue
      const key = folder.toLowerCase()
      if (byLower.has(key)) continue
      const tint = defaultTintForSectionName(folder)
      byLower.set(key, {
        name: folder,
        tint,
        inkClass: sectionInkClass(tint),
      })
    }
    return Array.from(byLower.values())
  }, [channels, storedSections])

  const folderGroups = useMemo<readonly SectionFolderGroup[]>(() => {
    const grouped = new Map<string, Session[]>()
    for (const session of filteredChannels) {
      const folder = session.meta?.folder?.trim()
      if (!folder) continue
      const key = folder.toLowerCase()
      const existing = grouped.get(key)
      if (existing) {
        existing.push(session)
      } else {
        grouped.set(key, [session])
      }
    }
    const groups = allSectionOptions.map((option) => ({
      ...option,
      sessions: grouped.get(option.name.toLowerCase()) ?? [],
    }))
    return hasActiveFilter ? groups.filter((g) => g.sessions.length > 0) : groups
  }, [allSectionOptions, filteredChannels, hasActiveFilter])

  const pinnedChannels = useMemo(
    () => filteredChannels.filter((s) => Boolean(s.meta?.pinned) && !s.meta?.folder?.trim()),
    [filteredChannels],
  )
  const unpinnedChannels = useMemo(
    () =>
      filteredChannels.filter(
        (s) => !s.meta?.pinned && !s.meta?.folder?.trim() && !isEmptyDraftChat(s),
      ),
    [filteredChannels],
  )

  const visibleUnpinnedChannels = useMemo(() => {
    if (hasActiveFilter || showAllRecents || unpinnedChannels.length <= INITIAL_RECENTS_COUNT) {
      return unpinnedChannels
    }
    const head = unpinnedChannels.slice(0, INITIAL_RECENTS_COUNT)
    if (head.some((s) => s.id === effectiveActiveThreadId)) return head
    const active = unpinnedChannels.find((s) => s.id === effectiveActiveThreadId)
    return active ? [...head, active] : head
  }, [effectiveActiveThreadId, hasActiveFilter, showAllRecents, unpinnedChannels])

  const filteredArchivedChannels = useMemo(
    () =>
      hasActiveFilter
        ? archivedChannels.filter(
            (s) => matchesSearchQuery(s, normalizedQuery) && matchesSidebarFilter(s, activeFilter),
          )
        : archivedChannels,
    [activeFilter, archivedChannels, hasActiveFilter, normalizedQuery],
  )

  const routineRunningCount = useMemo(
    () => routines.filter((r) => r.hasActiveRun || r.lastRunStatus === "running").length,
    [routines],
  )
  const routineFailedCount = useMemo(
    () => routines.filter((r) => r.enabled && r.lastRunStatus === "failed").length,
    [routines],
  )
  const routineAttentionCount = routineRunningCount + routineFailedCount

  const toggleFolderCollapsed = useCallback((folderName: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(folderName)) {
        next.delete(folderName)
      } else {
        next.add(folderName)
      }
      return next
    })
  }, [])

  const updateStoredSections = useCallback(
    (updater: (prev: readonly StoredSection[]) => readonly StoredSection[]) => {
      setStoredSections((prev) => {
        const next = updater(prev)
        writeStoredSections(next)
        return next
      })
    },
    [],
  )

  const handleOpenCreateSection = useCallback(() => {
    setCreatingSection(true)
    setNewSectionName("")
    requestAnimationFrame(() => {
      createSectionInputRef.current?.focus()
    })
  }, [])

  const handleCreateSection = useCallback(() => {
    const trimmed = newSectionName.trim().slice(0, 80)
    if (!trimmed) {
      setCreatingSection(false)
      setNewSectionName("")
      return
    }
    const existingOption = allSectionOptions.find(
      (opt) => opt.name.toLowerCase() === trimmed.toLowerCase(),
    )
    if (!existingOption) {
      updateStoredSections((prev) => [...prev, { name: trimmed, tint: newSectionTint }])
      const nextTintIndex =
        (SECTION_TINTS.findIndex((t) => t.id === newSectionTint) + 1) % SECTION_TINTS.length
      const nextTint = SECTION_TINTS[nextTintIndex]?.id ?? "green"
      setNewSectionTint(nextTint)
    } else {
      setCollapsedFolders((prev) => {
        if (!prev.has(existingOption.name)) return prev
        const next = new Set(prev)
        next.delete(existingOption.name)
        return next
      })
    }
    setCreatingSection(false)
    setNewSectionName("")
  }, [allSectionOptions, newSectionName, newSectionTint, updateStoredSections])

  const handleRenameSection = useCallback(
    (oldName: string, nextNameRaw: string) => {
      setRenamingSection(null)
      const nextName = nextNameRaw.trim().slice(0, 80)
      if (!nextName || nextName === oldName) return

      const existingTint =
        allSectionOptions.find((opt) => opt.name === oldName)?.tint ??
        defaultTintForSectionName(oldName)

      updateStoredSections((prev) => {
        const filtered = prev.filter(
          (entry) =>
            entry.name.toLowerCase() !== oldName.toLowerCase() &&
            entry.name.toLowerCase() !== nextName.toLowerCase(),
        )
        const idx = prev.findIndex((entry) => entry.name.toLowerCase() === oldName.toLowerCase())
        const renamed: StoredSection = { name: nextName, tint: existingTint }
        if (idx >= 0) {
          const insertAt = Math.min(idx, filtered.length)
          return [...filtered.slice(0, insertAt), renamed, ...filtered.slice(insertAt)]
        }
        return [...filtered, renamed]
      })

      setCollapsedFolders((prev) => {
        if (!prev.has(oldName)) return prev
        const next = new Set(prev)
        next.delete(oldName)
        next.add(nextName)
        return next
      })

      const affected = sessions.filter(
        (s) => s.meta?.folder?.trim().toLowerCase() === oldName.toLowerCase(),
      )
      if (affected.length > 0) {
        void Promise.all(
          affected.map((s) => updateThread(s.id, { folder: nextName })),
        ).catch((err) => {
          pushAppToast({
            type: "error",
            title: "Couldn’t rename section",
            description: err instanceof Error ? err.message : String(err),
          })
        })
      }
    },
    [allSectionOptions, sessions, updateStoredSections],
  )

  const handleDeleteSection = useCallback(
    (sectionName: string) => {
      updateStoredSections((prev) =>
        prev.filter((entry) => entry.name.toLowerCase() !== sectionName.toLowerCase()),
      )
      setCollapsedFolders((prev) => {
        if (!prev.has(sectionName)) return prev
        const next = new Set(prev)
        next.delete(sectionName)
        return next
      })
      if (renamingSection === sectionName) {
        setRenamingSection(null)
      }
      const affected = sessions.filter(
        (s) => s.meta?.folder?.trim().toLowerCase() === sectionName.toLowerCase(),
      )
      if (affected.length > 0) {
        void Promise.all(
          affected.map((s) => updateThread(s.id, { folder: null })),
        ).catch((err) => {
          pushAppToast({
            type: "error",
            title: "Couldn’t remove chats from section",
            description: err instanceof Error ? err.message : String(err),
          })
        })
      }
    },
    [renamingSection, sessions, updateStoredSections],
  )

  const handleMoveToSection = useCallback(
    (session: Session, folder: string | null) => {
      if (folder) {
        setCollapsedFolders((prev) => {
          if (!prev.has(folder)) return prev
          const next = new Set(prev)
          next.delete(folder)
          return next
        })
      }
      void updateThread(session.id, { folder }).catch((err) => {
        pushAppToast({
          type: "error",
          title: folder ? `Couldn’t move to ${folder}` : "Couldn’t remove from section",
          description: err instanceof Error ? err.message : String(err),
        })
      })
    },
    [],
  )

  const isEverything =
    !isNonThreadRoute && (!effectiveActiveThreadId || effectiveActiveThreadId === MAIN_THREAD_ID)

  const handleNavigatePath = useCallback(
    (to: "/scheduled" | "/explore") => {
      hidePeek()
      void navigate({ to })
      if (peek) {
        onPeekClose?.()
      } else if (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(max-width: 767px)").matches
      ) {
        toggleSidebar(false)
      }
    },
    [navigate, onPeekClose, peek, toggleSidebar],
  )

  const handleSelectThread = useCallback(
    (id: string) => {
      hidePeek()
      openThread(id)
      onNavigateThread(id)
      if (peek) {
        onPeekClose?.()
      } else if (
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(max-width: 767px)").matches
      ) {
        toggleSidebar(false)
      }
    },
    [onNavigateThread, onPeekClose, peek, toggleSidebar],
  )

  const handleCreateChat = useCallback(() => {
    const id = createChannel("")
    handleSelectThread(id)
  }, [handleSelectThread])

  const handleCommitPin = useCallback((id: string) => {
    void updateThread(id, { pinned: true }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t pin chat",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }, [])

  const showUndo = useCallback((notice: UndoNotice) => {
    clearTimeout(undoTimerRef.current)
    setUndoNotice(notice)
    undoTimerRef.current = window.setTimeout(() => {
      setUndoNotice(null)
    }, behavior.linger.undo)
  }, [])

  const handleUndoArchive = useCallback(() => {
    if (!undoNotice) return
    const current = undoNotice
    clearTimeout(undoTimerRef.current)
    setUndoNotice(null)
    void updateThread(current.id, { archived: current.previousArchived }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t undo archive",
        description: err instanceof Error ? err.message : String(err),
      })
    })
  }, [undoNotice])

  const handleToggleArchive = useCallback(
    (session: Session) => {
      const nextArchived = !session.meta?.archived
      const label = getChatDisplayTitle(session.id, titleOf(session))
      void updateThread(session.id, {
        archived: nextArchived,
        ...(nextArchived ? { pinned: false } : {}),
      })
        .then(() => {
          if (nextArchived && effectiveActiveThreadId === session.id) {
            handleSelectThread(MAIN_THREAD_ID)
          }
          if (nextArchived) {
            if (sidebarOpen || peek) {
              showUndo({ id: session.id, title: label, previousArchived: false })
            } else {
              toastManager.add(
                stackedThreadToast({
                  type: "info",
                  title: `Archived ${label}`,
                  timeout: behavior.linger.undo,
                  actionProps: {
                    children: "Undo",
                    onClick: () => {
                      void updateThread(session.id, { archived: false })
                    },
                  },
                }),
              )
            }
          }
        })
        .catch((err) => {
          pushAppToast({
            type: "error",
            title: nextArchived ? `Couldn’t archive ${label}` : `Couldn’t unarchive ${label}`,
            description: err instanceof Error ? err.message : String(err),
          })
        })
    },
    [effectiveActiveThreadId, handleSelectThread, peek, showUndo, sidebarOpen],
  )

  const handleConfirmDelete = useCallback(
    (session: Session) => {
      const label = getChatDisplayTitle(session.id, titleOf(session))
      const attempt = () => {
        void deleteThread(session.id)
          .then(() => {
            if (effectiveActiveThreadId === session.id) {
              handleSelectThread(MAIN_THREAD_ID)
            }
            pushAppToast({ type: "info", title: `Deleted ${label}` })
          })
          .catch((err) => {
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: `Couldn’t delete ${label}`,
                description: err instanceof Error ? err.message : String(err),
                actionProps: {
                  children: "Retry",
                  onClick: attempt,
                },
              }),
            )
          })
      }
      attempt()
    },
    [effectiveActiveThreadId, handleSelectThread],
  )

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (peek || e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    const aside = asideRef.current
    if (!aside) return

    handle.setPointerCapture(e.pointerId)
    const stopStill = hold("sidebar")
    const startX = e.clientX
    const startWidth = aside.getBoundingClientRect().width || renderedWidth
    let currentRaw = startWidth
    let finished = false

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onCancel)
      window.removeEventListener("keydown", onKey)
      if (handle.hasPointerCapture(e.pointerId)) {
        handle.releasePointerCapture(e.pointerId)
      }
      stopStill()
    }

    const onMove = (ev: PointerEvent) => {
      const maxW = Math.min(
        MAX_SIDEBAR_WIDTH,
        resolveThreadSidebarMaximumWidth(window.innerWidth, minSidebarWidth),
      )
      const raw = startWidth + (ev.clientX - startX)
      currentRaw = raw
      let visual = raw
      if (raw < minSidebarWidth) {
        visual = minSidebarWidth - rubberBand(minSidebarWidth - raw, window.innerWidth)
      } else if (raw > maxW) {
        visual = maxW + rubberBand(raw - maxW, window.innerWidth)
      }
      aside.style.setProperty("--sidebar-width", `${visual}px`)
    }

    const onUp = () => {
      if (finished) return
      finished = true
      cleanup()
      commitSidebarWidth(currentRaw)
    }

    const onCancel = () => {
      if (finished) return
      finished = true
      aside.style.setProperty("--sidebar-width", `${startWidth}px`)
      cleanup()
    }

    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault()
        onCancel()
      }
    }

    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp, { once: true })
    window.addEventListener("pointercancel", onCancel, { once: true })
    window.addEventListener("keydown", onKey)
  }

  const handleResizeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? behavior.sidebar.bigStep : behavior.sidebar.step
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      commitSidebarWidth(renderedWidth - step)
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      commitSidebarWidth(renderedWidth + step)
    } else if (e.key === "Home") {
      e.preventDefault()
      commitSidebarWidth(minSidebarWidth)
    } else if (e.key === "End") {
      e.preventDefault()
      commitSidebarWidth(DEFAULT_SIDEBAR_WIDTH)
    }
  }

  const displayName = owner?.name || "Owner"
  const hasMoreRecents = !hasActiveFilter && unpinnedChannels.length > INITIAL_RECENTS_COUNT
  const showSectionsGroup =
    !hasActiveFilter || folderGroups.length > 0 || pinnedChannels.length > 0 || droppingPin
  const showFilterBar = filterOpen || hasActiveFilter
  const hasNoFilterMatches =
    hasActiveFilter &&
    folderGroups.length === 0 &&
    pinnedChannels.length === 0 &&
    unpinnedChannels.length === 0

  const filterChips: ReadonlyArray<{
    readonly id: SidebarFilter
    readonly label: string
    readonly count: number
  }> = [
    { id: "all", label: "All", count: filterCounts.all },
    { id: "running", label: "Running", count: filterCounts.running },
    { id: "needs", label: "Needs you", count: filterCounts.needs },
    { id: "pinned", label: "Pinned", count: filterCounts.pinned },
  ]

  const handleToggleFilterBar = () => {
    if (showFilterBar) {
      setFilterOpen(false)
      if (hasActiveFilter) {
        setSearchQuery("")
        setActiveFilter("all")
      }
      return
    }
    setFilterOpen(true)
    requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
  }

  return (
    <>
      <aside
        ref={asideRef}
        data-app-sidebar=""
        data-peek={peek ? "" : undefined}
        data-collapsed={!peek && !sidebarOpen ? "" : undefined}
        inert={!peek && !sidebarOpen ? true : undefined}
        onPointerEnter={peek ? onPeekPointerEnter : undefined}
        onPointerLeave={peek ? onPeekPointerLeave : undefined}
        style={{ "--sidebar-width": `${renderedWidth}px` } as CSSProperties}
        className={cn(
          peek
            ? "glass-menu fixed inset-y-2 start-2 z-40 w-(--sidebar-width) overflow-hidden rounded-lg shadow-[0_24px_60px_rgb(0_0_0/0.5)]"
            : "relative min-h-0 w-(--sidebar-width) flex-none overflow-hidden bg-canvas transition-[width,opacity] duration-sheet ease-snap data-collapsed:w-0 data-collapsed:opacity-0",
          className,
        )}
      >
        <nav
          aria-label="Chats"
          data-ys=""
          style={{ width: "var(--sidebar-width)" }}
          className={cn(
            "flex h-full min-h-0 flex-col overflow-hidden [contain:layout_paint]",
            !peek && "bg-canvas",
          )}
        >
          {/* Top Action Bar: [+ New chat] + Search/Filter toggle */}
          <div className="flex shrink-0 items-center gap-1.5 px-2.5 pt-3 pb-2">
            <button
              type="button"
              onClick={handleCreateChat}
              className="flex h-8.5 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-control px-2.5 text-body text-primary outline-hidden transition-colors duration-fast hover:bg-control-hover focus-visible:shadow-focus"
            >
              <AppIcon icon={Add01Icon} size={15} className="shrink-0 text-secondary" />
              <span className="truncate">New chat</span>
            </button>
            <button
              type="button"
              aria-label={showFilterBar ? "Close search and filters" : "Search and filter chats"}
              aria-expanded={showFilterBar}
              title="Search & filter"
              onClick={handleToggleFilterBar}
              className={cn(
                "grid size-8.5 flex-none cursor-pointer place-items-center rounded-lg outline-hidden transition-colors duration-fast focus-visible:shadow-focus",
                showFilterBar
                  ? "bg-selected text-primary hover:bg-selected-hover"
                  : "bg-control text-secondary hover:bg-control-hover hover:text-primary",
              )}
            >
              <AppIcon icon={FilterHorizontalIcon} size={16} />
            </button>
          </div>

          {/* Inline Search & Filter bar */}
          {showFilterBar && (
            <div className="flex shrink-0 flex-col gap-1.5 px-2.5 pb-2">
              <div className="relative flex items-center">
                <AppIcon
                  icon={Search01Icon}
                  size={14}
                  className="pointer-events-none absolute start-2.5 text-muted"
                />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault()
                      if (hasActiveFilter) {
                        setSearchQuery("")
                        setActiveFilter("all")
                      } else {
                        setFilterOpen(false)
                      }
                    }
                  }}
                  placeholder="Filter chats…"
                  aria-label="Filter chats"
                  className="h-8 w-full rounded-md bg-sunken ps-8 pe-7 text-base pointer-fine:text-footnote text-primary placeholder:text-muted outline-hidden transition-shadow duration-fast focus-visible:shadow-focus"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchQuery("")
                      searchInputRef.current?.focus()
                    }}
                    className="absolute end-1 grid size-6 cursor-pointer place-items-center rounded-md text-muted transition-colors duration-fast hover:bg-hover hover:text-primary"
                  >
                    <AppIcon icon={Cancel01Icon} size={13} />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Chat filters">
                {filterChips.map((chip) => {
                  const selected = activeFilter === chip.id
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setActiveFilter(chip.id)}
                      className={cn(
                        "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-caption transition-colors duration-fast outline-hidden focus-visible:shadow-focus",
                        selected
                          ? "bg-selected font-medium text-primary hover:bg-selected-hover"
                          : "bg-soft text-secondary hover:bg-hover hover:text-primary",
                      )}
                    >
                      <span>{chip.label}</span>
                      <span className={cn("tabular-nums", selected ? "text-secondary" : "text-muted")}>
                        {chip.count}
                      </span>
                    </button>
                  )
                })}
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("")
                      setActiveFilter("all")
                    }}
                    className="ms-auto inline-flex h-6 cursor-pointer items-center rounded-md px-1.5 text-caption text-muted transition-colors duration-fast hover:bg-hover hover:text-primary focus-visible:shadow-focus"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          <ScrollArea
            className="min-h-28 flex-1"
            viewportClassName="overflow-x-hidden px-2.5 pt-0.5 pb-2.5"
            orientation="vertical"
          >
            <div className="flex flex-col" data-roster="">
              {/* Primary Navigation Block: Yuki, Routines, Explore */}
              <div className="flex flex-col gap-0.5">
                <a
                  href={`/t/${MAIN_THREAD_ID}`}
                  data-row=""
                  aria-current={isEverything ? "page" : undefined}
                  onPointerEnter={(e) => {
                    clearTimeout(mainWarmTimerRef.current)
                    mainWarmTimerRef.current = window.setTimeout(
                      () => warmThread(MAIN_THREAD_ID),
                      limits["preload-intent-ms"],
                    )
                    peekEnter(mainPeekSession, e.currentTarget, "side")
                  }}
                  onPointerLeave={() => {
                    clearTimeout(mainWarmTimerRef.current)
                    peekLeave()
                  }}
                  onClick={(e) => {
                    e.preventDefault()
                    handleSelectThread(MAIN_THREAD_ID)
                  }}
                  className={cn(
                    "flex h-8 w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-start text-body no-underline outline-hidden transition-colors duration-fast focus-visible:shadow-focus",
                    isEverything
                      ? "bg-selected hover:bg-selected-hover [--yk-bg:var(--yk-n-5)]"
                      : "hover:bg-hover hover:[--yk-bg:var(--yk-n-4)]",
                  )}
                >
                  <span className="grid size-5 flex-none place-items-center">
                    <img
                      src="/brand/yuki-avatar.svg"
                      alt=""
                      aria-hidden="true"
                      className="size-5 select-none"
                    />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-primary">
                    {MAIN_CHAT_NAME}
                  </span>
                  {mainSession?.status === "needs" ? (
                    <span
                      aria-label="Needs you"
                      className="size-[7px] flex-none rounded-full bg-(--yk-needs-you)"
                    />
                  ) : activeMainSubagents.length > 0 ? (
                    <InlineSubagentFaces threadId={MAIN_THREAD_ID} hideOnHover={false} activeOnly />
                  ) : mainSession?.busy ? (
                    <YukiMonoFace
                      name={MAIN_CHAT_NAME}
                      hue="var(--yk-tint-violet)"
                      status="running"
                      size={15}
                      bg="var(--yk-bg)"
                      showDot={false}
                    />
                  ) : null}
                </a>

                <a
                  href="/scheduled"
                  aria-current={isRoutinesRoute ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault()
                    handleNavigatePath("/scheduled")
                  }}
                  className={cn(
                    "flex h-8 w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-body text-primary no-underline outline-hidden transition-colors duration-fast focus-visible:shadow-focus",
                    isRoutinesRoute ? "bg-selected hover:bg-selected-hover" : "hover:bg-hover",
                  )}
                >
                  <span className="grid size-5 flex-none place-items-center text-secondary">
                    <AppIcon icon={Clock01Icon} size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">Routines</span>
                  {routineAttentionCount > 0 && (
                    <span
                      aria-label={
                        routineFailedCount > 0
                          ? `${routineAttentionCount} routines need attention`
                          : `${routineRunningCount} routines running`
                      }
                      className={cn(
                        "flex-none text-caption font-medium tabular-nums",
                        routineFailedCount > 0 ? "text-danger" : "text-accent",
                      )}
                    >
                      {routineAttentionCount}
                    </span>
                  )}
                </a>

                <a
                  href="/explore"
                  aria-current={isExploreRoute ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault()
                    handleNavigatePath("/explore")
                  }}
                  className={cn(
                    "flex h-8 w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-body text-primary no-underline outline-hidden transition-colors duration-fast focus-visible:shadow-focus",
                    isExploreRoute ? "bg-selected hover:bg-selected-hover" : "hover:bg-hover",
                  )}
                >
                  <span className="grid size-5 flex-none place-items-center text-secondary">
                    <AppIcon icon={DashboardSquare01Icon} size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate">Explore</span>
                </a>
              </div>

              {/* Empty state when search/filter matches nothing */}
              {hasNoFilterMatches ? (
                <div className="mt-4 flex flex-col items-start gap-2 rounded-md bg-soft px-3 py-2.5">
                  <span className="text-footnote text-secondary">No chats match this filter.</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("")
                      setActiveFilter("all")
                    }}
                    className="cursor-pointer rounded-md bg-selected px-2 py-1 text-caption font-medium text-primary transition-colors duration-fast hover:bg-selected-hover focus-visible:shadow-focus"
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                <>
                  {/* Sections Group: collapsible folders + inline creation + pinned chats */}
                  {showSectionsGroup && (
                    <section aria-label="Sections">
                      <div className="flex items-center justify-between px-2.5 pt-3.5 pb-1">
                        <span className="text-caption text-muted">Sections</span>
                        <button
                          type="button"
                          aria-label="New section"
                          title="New section"
                          onClick={() => {
                            if (creatingSection) {
                              setCreatingSection(false)
                              setNewSectionName("")
                            } else {
                              handleOpenCreateSection()
                            }
                          }}
                          className="grid size-5 cursor-pointer place-items-center rounded-sm text-muted outline-hidden transition-colors duration-fast hover:bg-hover hover:text-primary focus-visible:shadow-focus"
                        >
                          <AppIcon icon={Add01Icon} size={13} />
                        </button>
                      </div>

                      {creatingSection && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault()
                            handleCreateSection()
                          }}
                          className="mb-1.5 flex flex-col gap-2 rounded-md bg-soft p-2"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={cn(
                                "grid size-4.5 flex-none place-items-center",
                                sectionInkClass(newSectionTint),
                              )}
                            >
                              <AppIcon icon={Folder01Icon} size={15} />
                            </span>
                            <input
                              ref={createSectionInputRef}
                              type="text"
                              maxLength={80}
                              value={newSectionName}
                              onChange={(e) => setNewSectionName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  e.preventDefault()
                                  setCreatingSection(false)
                                  setNewSectionName("")
                                }
                              }}
                              placeholder="Section name…"
                              aria-label="New section name"
                              className="h-7 min-w-0 flex-1 rounded-sm bg-sunken px-2 text-base pointer-fine:text-footnote text-primary placeholder:text-muted outline-hidden focus-visible:shadow-focus"
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div
                              className="flex items-center gap-1.5"
                              role="radiogroup"
                              aria-label="Section color"
                            >
                              {SECTION_TINTS.map((tint) => {
                                const selected = newSectionTint === tint.id
                                return (
                                  <button
                                    key={tint.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    aria-label={tint.label}
                                    onClick={() => setNewSectionTint(tint.id)}
                                    className={cn(
                                      "size-3.5 cursor-pointer rounded-full transition-transform duration-fast outline-hidden focus-visible:shadow-focus",
                                      tint.swatchClass,
                                      selected
                                        ? "scale-110 ring-2 ring-(--yk-text-primary) ring-offset-1 ring-offset-(--yk-bg-canvas)"
                                        : "opacity-70 hover:opacity-100",
                                    )}
                                  />
                                )
                              })}
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setCreatingSection(false)
                                  setNewSectionName("")
                                }}
                                className="h-6 cursor-pointer rounded-sm px-2 text-caption text-secondary transition-colors duration-fast hover:bg-hover hover:text-primary focus-visible:shadow-focus"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={!newSectionName.trim()}
                                className="h-6 cursor-pointer rounded-sm bg-selected px-2 text-caption font-medium text-primary transition-colors duration-fast hover:bg-selected-hover disabled:pointer-events-none disabled:opacity-disabled focus-visible:shadow-focus"
                              >
                                Add
                              </button>
                            </div>
                          </div>
                        </form>
                      )}

                      {folderGroups.length > 0 && (
                        <div className="flex flex-col gap-0.5">
                          {folderGroups.map((group) => {
                            const collapsed = !hasActiveFilter && collapsedFolders.has(group.name)
                            const isRenamingThis = renamingSection === group.name
                            return (
                              <div key={group.name} className="flex flex-col gap-0.5">
                                <div
                                  className="group/row relative rounded-md transition-colors duration-fast hover:bg-hover"
                                  onContextMenu={(e) => {
                                    e.preventDefault()
                                    hidePeek()
                                    e.currentTarget
                                      .querySelector<HTMLElement>("[data-row-more]")
                                      ?.click()
                                  }}
                                >
                                  <button
                                    type="button"
                                    aria-expanded={!collapsed}
                                    onClick={() => {
                                      if (!isRenamingThis) toggleFolderCollapsed(group.name)
                                    }}
                                    onDoubleClick={(e) => {
                                      e.stopPropagation()
                                      setRenamingSection(group.name)
                                    }}
                                    className="flex h-8 w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 text-start text-body text-primary outline-hidden focus-visible:shadow-focus"
                                  >
                                    <span
                                      className={cn(
                                        "grid size-4.5 flex-none place-items-center",
                                        group.inkClass,
                                      )}
                                    >
                                      <AppIcon icon={Folder01Icon} size={16} />
                                    </span>
                                    <span
                                      className={cn(
                                        "min-w-0 flex-1 truncate font-medium",
                                        rowTitleMask,
                                      )}
                                      title={group.name}
                                    >
                                      {isRenamingThis ? (
                                        <SectionRenameField
                                          currentName={group.name}
                                          onCommit={(nextName) =>
                                            handleRenameSection(group.name, nextName)
                                          }
                                          onCancel={() => setRenamingSection(null)}
                                        />
                                      ) : (
                                        group.name
                                      )}
                                    </span>
                                    <span className="flex-none text-caption tabular-nums text-muted group-hover/row:hidden group-has-[[data-popup-open]]/row:hidden">
                                      {group.sessions.length}
                                    </span>
                                  </button>
                                  <span data-part="row-end" className={rowEnd}>
                                    <SectionActionMenu
                                      sectionName={group.name}
                                      onStartRename={() => setRenamingSection(group.name)}
                                      onDelete={() => handleDeleteSection(group.name)}
                                    />
                                  </span>
                                </div>
                                {!collapsed && group.sessions.length > 0 && (
                                  <ul className="m-0 flex shrink-0 list-none flex-col gap-0.5 p-0 pl-5">
                                    {group.sessions.map((session) => (
                                      <ChannelRow
                                        key={session.id}
                                        session={session}
                                        open={effectiveActiveThreadId === session.id}
                                        renaming={renamingId === session.id}
                                        showIcon={true}
                                        draggableToPin={false}
                                        sections={allSectionOptions}
                                        onMoveToSection={(folder) =>
                                          handleMoveToSection(session, folder)
                                        }
                                        onStartRename={() => setRenamingId(session.id)}
                                        onFinishRename={() => setRenamingId(null)}
                                        onOpenIconPicker={() => setIconPickerSession(session)}
                                        onToggleArchive={() => handleToggleArchive(session)}
                                        onRequestDelete={() => setDeleteTarget(session)}
                                        onSelect={() => handleSelectThread(session.id)}
                                        onDragPinState={setDroppingPin}
                                        onCommitPin={handleCommitPin}
                                      />
                                    ))}
                                  </ul>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {(pinnedChannels.length > 0 || droppingPin) && (
                        <ul
                          data-pins=""
                          data-drop={droppingPin ? "" : undefined}
                          className="m-0 flex shrink-0 list-none flex-col gap-0.5 rounded-md p-0 transition-colors data-drop:bg-accent-muted"
                        >
                          {pinnedChannels.map((session) => (
                            <ChannelRow
                              key={session.id}
                              session={session}
                              open={effectiveActiveThreadId === session.id}
                              renaming={renamingId === session.id}
                              showIcon={true}
                              draggableToPin={false}
                              sections={allSectionOptions}
                              onMoveToSection={(folder) => handleMoveToSection(session, folder)}
                              onStartRename={() => setRenamingId(session.id)}
                              onFinishRename={() => setRenamingId(null)}
                              onOpenIconPicker={() => setIconPickerSession(session)}
                              onToggleArchive={() => handleToggleArchive(session)}
                              onRequestDelete={() => setDeleteTarget(session)}
                              onSelect={() => handleSelectThread(session.id)}
                              onDragPinState={setDroppingPin}
                              onCommitPin={handleCommitPin}
                            />
                          ))}
                          {pinnedChannels.length === 0 && droppingPin && (
                            <li className="flex h-8 items-center justify-center rounded-md text-caption text-secondary">
                              Drop to pin
                            </li>
                          )}
                        </ul>
                      )}
                    </section>
                  )}

                  {/* Recents Section */}
                  {(visibleUnpinnedChannels.length > 0 ||
                    (!hasActiveFilter && archivedChannels.length > 0) ||
                    (hasActiveFilter && filteredArchivedChannels.length > 0)) && (
                    <section aria-label="Recents">
                      <div className="px-2.5 pt-3.5 pb-1 text-caption text-muted">Recents</div>
                      <ul className="m-0 flex shrink-0 list-none flex-col gap-0.5 p-0">
                        {visibleUnpinnedChannels.map((session) => (
                          <ChannelRow
                            key={session.id}
                            session={session}
                            open={effectiveActiveThreadId === session.id}
                            renaming={renamingId === session.id}
                            showIcon={false}
                            draggableToPin={!peek && !hasActiveFilter}
                            sections={allSectionOptions}
                            onMoveToSection={(folder) => handleMoveToSection(session, folder)}
                            onStartRename={() => setRenamingId(session.id)}
                            onFinishRename={() => setRenamingId(null)}
                            onOpenIconPicker={() => setIconPickerSession(session)}
                            onToggleArchive={() => handleToggleArchive(session)}
                            onRequestDelete={() => setDeleteTarget(session)}
                            onSelect={() => handleSelectThread(session.id)}
                            onDragPinState={setDroppingPin}
                            onCommitPin={handleCommitPin}
                          />
                        ))}
                      </ul>

                      {hasMoreRecents && (
                        <button
                          type="button"
                          onClick={() => setShowAllRecents((prev) => !prev)}
                          className="mt-1 w-full cursor-pointer rounded-md px-2.5 py-1.5 text-start text-footnote font-medium text-muted outline-hidden transition-colors duration-fast hover:bg-hover hover:text-primary focus-visible:shadow-focus"
                        >
                          {showAllRecents ? "Show less" : "Show all"}
                        </button>
                      )}

                      {filteredArchivedChannels.length > 0 && (
                        <div className="mt-3">
                          <button
                            type="button"
                            aria-expanded={showArchived}
                            onClick={() => setShowArchived((prev) => !prev)}
                            className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-start text-caption font-medium text-muted outline-hidden transition-colors duration-fast hover:bg-hover hover:text-primary focus-visible:shadow-focus"
                          >
                            <AppIcon
                              icon={ArrowDown01Icon}
                              size={13}
                              className={cn(
                                "shrink-0 transition-transform duration-fast",
                                !showArchived && "-rotate-90",
                              )}
                            />
                            <span>Archived ({filteredArchivedChannels.length})</span>
                          </button>
                          {showArchived && (
                            <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0 opacity-80">
                              {filteredArchivedChannels.map((session) => (
                                <ChannelRow
                                  key={session.id}
                                  session={session}
                                  open={effectiveActiveThreadId === session.id}
                                  renaming={renamingId === session.id}
                                  showIcon={false}
                                  draggableToPin={false}
                                  sections={allSectionOptions}
                                  onMoveToSection={(folder) =>
                                    handleMoveToSection(session, folder)
                                  }
                                  onStartRename={() => setRenamingId(session.id)}
                                  onFinishRename={() => setRenamingId(null)}
                                  onOpenIconPicker={() => setIconPickerSession(session)}
                                  onToggleArchive={() => handleToggleArchive(session)}
                                  onRequestDelete={() => setDeleteTarget(session)}
                                  onSelect={() => handleSelectThread(session.id)}
                                  onDragPinState={setDroppingPin}
                                  onCommitPin={handleCommitPin}
                                />
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </>
              )}
            </div>
          </ScrollArea>

          {/* Borderless bottom footer: [avatar] [name] [optional Undo] [gear] */}
          <div className="flex shrink-0 items-center gap-2.5 px-3 py-2.5">
            {undoNotice ? (
              <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md bg-soft px-2.5 py-1 text-footnote">
                <span className="min-w-0 truncate text-secondary">
                  Archived {undoNotice.title}
                </span>
                <button
                  type="button"
                  onClick={handleUndoArchive}
                  className="shrink-0 cursor-pointer font-medium text-primary hover:underline focus-visible:shadow-focus"
                >
                  Undo
                </button>
              </div>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="grid size-[26px] flex-none place-items-center rounded-full bg-(--cds-fill-warning) text-caption font-semibold text-inverse"
                >
                  {initialOf(displayName) ?? "·"}
                </span>
                <span className="min-w-0 flex-1 truncate text-body text-primary">
                  {displayName}
                </span>
              </>
            )}
            <SettingsMenu owner={owner} onOpenShortcuts={() => setShortcutsOpen(true)} />
          </div>
        </nav>

        {!peek && sidebarOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            aria-valuemin={minSidebarWidth}
            aria-valuemax={maxSidebarWidth}
            aria-valuenow={Math.round(renderedWidth)}
            tabIndex={0}
            onPointerDown={handleResizePointerDown}
            onDoubleClick={() => commitSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
            onKeyDown={handleResizeKeyDown}
            className="group/resize absolute inset-y-0 end-0 z-20 hidden w-2 cursor-col-resize select-none outline-hidden md:block"
          >
            <span className="pointer-events-none absolute inset-y-0 end-0 w-[1.5px] bg-transparent transition-colors duration-fast group-hover/resize:bg-fill-accent/60 group-focus-visible/resize:bg-fill-accent" />
          </div>
        )}
      </aside>

      {!peek && <SidebarPeek onOpenThread={handleSelectThread} />}

      {iconPickerSession && (
        <ChannelIconColorDialog
          session={iconPickerSession}
          open={Boolean(iconPickerSession)}
          onOpenChange={(next) => {
            if (!next) setIconPickerSession(null)
          }}
        />
      )}

      <DeleteChannelConfirmDialog
        session={deleteTarget}
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next) setDeleteTarget(null)
        }}
        onConfirm={handleConfirmDelete}
      />
    </>
  )
}
