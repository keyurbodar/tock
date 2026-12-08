import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  Add01Icon,
  Archive01Icon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  Delete02Icon,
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
} from "@hugeicons/core-free-icons"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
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
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  Input,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  Orb,
  ScrollArea,
  buttonClass,
  stackedThreadToast,
  toastManager,
} from "~/components/ui"
import { AppIcon, MoreDotsIcon } from "~/components/ui/huge-icon"
import { behavior } from "~/lib/behavior"
import { dirOf } from "~/lib/dir"
import { lockAxis, rubberBand } from "~/lib/gesture"
import { glyphOf } from "~/lib/glyph"
import { limits } from "~/lib/limits"
import {
  THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
} from "~/lib/threadSidebarWidth"
import { cn } from "~/lib/utils"
import {
  createChannel,
  deleteThread,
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

const PINS_HEIGHT_STORAGE_KEY = "tock.pins.height"
const INITIAL_RECENTS_COUNT = 5
const DEFAULT_SIDEBAR_WIDTH = resolveInitialThreadSidebarWidth(null)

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
  const label = titleOf(session)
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
        title: "Couldn’t rename channel",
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
      aria-label="Channel name"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onKeyDown={handleKeyDown}
      onBlur={(e) => commit(e.currentTarget.value)}
      className="-mx-1 w-full rounded-sm bg-surface-2 px-1 text-primary caret-(--cds-fill-accent) outline-none"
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
  const label = session ? titleOf(session) : "channel"

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogPopup className="max-w-100">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {label}?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently removes the channel and its message history. This cannot be undone.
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

function ChannelActionMenu({
  session,
  onStartRename,
  onOpenIconPicker,
  onToggleArchive,
  onRequestDelete,
  triggerClassName,
  iconSize = 15,
}: {
  readonly session: Session
  readonly onStartRename: () => void
  readonly onOpenIconPicker: () => void
  readonly onToggleArchive: () => void
  readonly onRequestDelete: () => void
  readonly triggerClassName: string
  readonly iconSize?: number
}) {
  const label = titleOf(session)
  const unread = Boolean(session.meta?.unread)
  const pinned = Boolean(session.meta?.pinned)
  const archived = Boolean(session.meta?.archived)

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
        aria-label={`More for the ${label} channel`}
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
}: {
  readonly threadId: string
  readonly hideOnHover?: boolean
}) {
  const badges = useThreadSidebarSubagents(threadId)
  const sorted = useMemo(() => {
    const active = badges.filter((b) => b.status === "running" || b.status === "queued")
    const list = active.length > 0 ? active : badges
    return list.slice(0, 3)
  }, [badges])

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

/** Compact Capy AI pinned tile: 36px tinted circle + circular cutout status badge + single-line label. */
function PinnedTile({
  session,
  open,
  renaming,
  onStartRename,
  onFinishRename,
  onOpenIconPicker,
  onToggleArchive,
  onRequestDelete,
  onSelect,
}: {
  readonly session: Session
  readonly open: boolean
  readonly renaming: boolean
  readonly onStartRename: () => void
  readonly onFinishRename: () => void
  readonly onOpenIconPicker: () => void
  readonly onToggleArchive: () => void
  readonly onRequestDelete: () => void
  readonly onSelect: () => void
}) {
  const g = glyphOf(session)
  const GlyphIcon = g.Icon
  const label = titleOf(session)
  const unread = Boolean(session.meta?.unread)
  const needsAttention = session.status === "needs" || unread
  const working = session.status === "working" || session.busy
  const tileStyle = { "--pin-tint": g.pinTintVar } as CSSProperties
  const warmTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => () => clearTimeout(warmTimerRef.current), [])

  return (
    <div
      data-pin-cell=""
      data-id={session.id}
      style={tileStyle}
      className={cn(
        "group/row relative flex min-w-0 flex-col items-center gap-1 rounded-[10px] px-1 pt-2 pb-1.5 transition-[background-color,scale] duration-fast active:scale-(--tock-scale-press)",
        open
          ? "bg-(--yk-row-selected) [--yk-pin-cutout:#2e2f2c]"
          : "hover:bg-fill-ghost-hover hover:[--yk-pin-cutout:#252624]",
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
        aria-current={open ? "page" : undefined}
        aria-label={`${label} pinned channel`}
        onPointerEnter={(e) => {
          clearTimeout(warmTimerRef.current)
          warmTimerRef.current = window.setTimeout(
            () => warmThread(session.id),
            limits["preload-intent-ms"],
          )
          peekEnter(session, e.currentTarget, "below")
        }}
        onPointerLeave={() => {
          clearTimeout(warmTimerRef.current)
          peekLeave()
        }}
        onClick={(e) => {
          e.preventDefault()
          hidePeek()
          if (!renaming) onSelect()
        }}
        onDoubleClick={() => onStartRename()}
        className="flex w-full min-w-0 cursor-pointer flex-col items-center gap-1 text-center no-underline outline-hidden focus-visible:shadow-focus"
      >
        <span
          style={{
            backgroundColor: open
              ? `color-mix(in srgb, ${g.pinTintVar} 18%, var(--cds-surface-0))`
              : `color-mix(in srgb, ${g.pinTintVar} 13%, var(--cds-surface-0))`,
          }}
          className="relative grid size-9 flex-none place-items-center rounded-full transition-colors duration-fast"
        >
          <GlyphIcon size={20} className="size-5" />
          {needsAttention && !open ? (
            <span
              aria-label="Needs attention"
              className="absolute -end-0.5 -top-0.5 size-[9px] rounded-full bg-(--yk-needs-you) shadow-[0_0_0_2.5px_var(--yk-pin-cutout)]"
            />
          ) : working ? (
            <span
              aria-label="Working"
              className="absolute -end-0.5 -top-0.5 grid size-[13px] place-items-center rounded-full bg-(--yk-pin-cutout) shadow-[0_0_0_1.5px_var(--yk-pin-cutout)]"
            >
              <Orb status="working" size="sm" className="size-[11px]" />
            </span>
          ) : null}
        </span>
        <span
          dir={dirOf(label)}
          title={label}
          className={cn(
            "w-full truncate px-0.5 text-center text-[11.5px] leading-[14px] font-medium",
            open || unread ? "text-primary" : "text-secondary group-hover/row:text-primary",
          )}
        >
          {renaming ? <RenameField session={session} onClose={onFinishRename} /> : label}
        </span>
      </a>
      <span className="absolute end-0.5 top-0.5 opacity-0 transition-opacity duration-fast group-hover/row:opacity-100 group-has-[[data-popup-open]]/row:opacity-100">
        <ChannelActionMenu
          session={session}
          onStartRename={onStartRename}
          onOpenIconPicker={onOpenIconPicker}
          onToggleArchive={onToggleArchive}
          onRequestDelete={onRequestDelete}
          triggerClassName={buttonClass("ghost", "icon-xs", "size-5")}
          iconSize={14}
        />
      </span>
    </div>
  )
}

function ChannelRow({
  session,
  open,
  renaming,
  draggableToPin,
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
  readonly draggableToPin: boolean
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
  const label = titleOf(session)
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
        clone.style.borderRadius = "9px"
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
        "group/row relative rounded-[9px] transition-colors duration-fast",
        open
          ? "bg-(--yk-row-selected) [--yk-bg:#2e2f2c]"
          : "hover:bg-fill-ghost-hover hover:[--yk-bg:#252624]",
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
        className="flex h-[34px] w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-[9px] px-2.5 text-start text-[14px] no-underline outline-hidden focus-visible:shadow-focus"
        aria-current={open ? "page" : undefined}
        aria-label={`${label} channel`}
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
        <span className="grid size-[18px] flex-none place-items-center">
          <GlyphIcon size={18} className="size-[18px]" />
        </span>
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

function NewChannelDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  readonly open: boolean
  readonly onOpenChange: (next: boolean) => void
  readonly onCreate: (name: string) => void
}) {
  const [name, setName] = useState("")
  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => {
        formRef.current?.querySelector<HTMLInputElement>("input")?.focus()
      })
    } else {
      setName("")
    }
  }, [open])

  const close = () => {
    onOpenChange(false)
    setName("")
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    const title = name.trim()
    if (!title) return
    close()
    onCreate(title)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogPopup className="max-w-100">
        <form ref={formRef} className="flex min-h-0 flex-col" onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New channel</DialogTitle>
            <DialogDescription>
              A place to talk about one topic. Your main channel stays as it is.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel scrollFade={false}>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-channel-name" className="text-footnote font-control text-primary">
                Name
              </label>
              <Input
                id="new-channel-name"
                autoFocus
                placeholder="Q4 planning"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <DialogClose className={buttonClass("secondary", "sm")}>Cancel</DialogClose>
            <Button type="submit" size="sm" variant="primary" disabled={!name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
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

  return (
    <Menu>
      <MenuTrigger
        className="grid size-[30px] flex-none cursor-pointer place-items-center rounded-[8px] text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary aria-expanded:bg-fill-ghost-hover data-popup-open:bg-fill-ghost-hover focus-visible:shadow-focus"
        aria-label="Settings and account"
      >
        <AppIcon icon={Settings01Icon} size={18} />
      </MenuTrigger>
      <MenuContent side="top" align="end" className="w-65.5">
        <div className="flex items-center gap-2 px-2.5 pt-1.5 pb-2">
          <span
            className="grid size-avatar-sm flex-none place-items-center rounded-full bg-(--cds-fill-warning) text-[0.6875rem] leading-none font-semibold text-[#1b1c1a]"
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
  const effectiveActiveThreadId = activeSubagent?.parentThreadId ?? activeThreadId
  const owner = useOwner()

  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen)
  const storeSidebarWidth = useWorkspaceStore((s) => s.sidebarWidth)
  const setStoreSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth)
  const setPaletteOpen = useWorkspaceStore((s) => s.setPaletteOpen)
  const setShortcutsOpen = useWorkspaceStore((s) => s.setShortcutsOpen)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)

  const [naming, setNaming] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [iconPickerSession, setIconPickerSession] = useState<Session | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Session | null>(null)
  const [showAllRecents, setShowAllRecents] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [droppingPin, setDroppingPin] = useState(false)
  const [undoNotice, setUndoNotice] = useState<UndoNotice | null>(null)
  const [reservedPinsHeight, setReservedPinsHeight] = useState<number | null>(() =>
    readStoredNumber(PINS_HEIGHT_STORAGE_KEY),
  )

  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  )
  const [localWidth, setLocalWidth] = useState<number>(() =>
    resolveInitialThreadSidebarWidth(readStoredNumber(THREAD_SIDEBAR_WIDTH_STORAGE_KEY)),
  )

  const asideRef = useRef<HTMLElement>(null)
  const pinsGridRef = useRef<HTMLDivElement>(null)
  const undoTimerRef = useRef<number | undefined>(undefined)
  const mainWarmTimerRef = useRef<number | undefined>(undefined)

  const preferredWidth =
    typeof storeSidebarWidth === "number" && Number.isFinite(storeSidebarWidth)
      ? storeSidebarWidth
      : localWidth
  const minSidebarWidth = resolveThreadSidebarMinimumWidth(0)
  const maxSidebarWidth = resolveThreadSidebarMaximumWidth(viewportWidth, minSidebarWidth)
  const renderedWidth = clampThreadSidebarWidth(preferredWidth, minSidebarWidth, maxSidebarWidth)

  const commitSidebarWidth = useCallback(
    (next: number) => {
      const clamped = clampThreadSidebarWidth(
        next,
        minSidebarWidth,
        resolveThreadSidebarMaximumWidth(
          typeof window === "undefined" ? viewportWidth : window.innerWidth,
          minSidebarWidth,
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
  const mainSubagents = useThreadSidebarSubagents(MAIN_THREAD_ID)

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
  const pinnedChannels = useMemo(
    () => channels.filter((s) => Boolean(s.meta?.pinned)),
    [channels],
  )
  const unpinnedChannels = useMemo(
    () => channels.filter((s) => !s.meta?.pinned),
    [channels],
  )

  const visibleUnpinnedChannels = useMemo(() => {
    if (showAllRecents || unpinnedChannels.length <= INITIAL_RECENTS_COUNT) {
      return unpinnedChannels
    }
    const head = unpinnedChannels.slice(0, INITIAL_RECENTS_COUNT)
    if (head.some((s) => s.id === effectiveActiveThreadId)) return head
    const active = unpinnedChannels.find((s) => s.id === effectiveActiveThreadId)
    return active ? [...head, active] : head
  }, [effectiveActiveThreadId, showAllRecents, unpinnedChannels])

  useEffect(() => {
    const el = pinsGridRef.current
    if (!el || pinnedChannels.length === 0 || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => {
      const h = el.offsetHeight
      if (h > 0) {
        writeStoredNumber(PINS_HEIGHT_STORAGE_KEY, h)
        setReservedPinsHeight(h)
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [pinnedChannels.length])

  const isEverything = !effectiveActiveThreadId || effectiveActiveThreadId === MAIN_THREAD_ID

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

  const handleCreateChannel = (title: string) => {
    const id = createChannel(title)
    handleSelectThread(id)
  }

  const handleCommitPin = useCallback((id: string) => {
    void updateThread(id, { pinned: true }).catch((err) => {
      pushAppToast({
        type: "error",
        title: "Couldn’t pin channel",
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
      const label = titleOf(session)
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
      const label = titleOf(session)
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
      const maxW = resolveThreadSidebarMaximumWidth(window.innerWidth, minSidebarWidth)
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
  const mainPreview =
    mainSession?.preview?.trim() ||
    (mainSession?.busy ? "Working…" : "Main workspace thread")
  const hasMoreRecents = unpinnedChannels.length > INITIAL_RECENTS_COUNT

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
            ? "glass-menu fixed inset-y-2 start-2 z-40 w-(--sidebar-width) overflow-hidden rounded-[14px] shadow-[0_24px_60px_rgb(0_0_0/0.5)]"
            : "relative min-h-0 w-(--sidebar-width) flex-none overflow-hidden border-e border-(--yk-sidebar-border) bg-surface-sidebar transition-[width,opacity] duration-sheet ease-snap data-collapsed:w-0 data-collapsed:border-e-0 data-collapsed:opacity-0",
          className,
        )}
      >
        <nav
          aria-label="Channels"
          data-ys=""
          style={{ width: "var(--sidebar-width)" }}
          className={cn(
            "flex h-full min-h-0 flex-col overflow-hidden [contain:layout_paint]",
            !peek && "bg-surface-sidebar",
          )}
        >
          {/* Top bar: Search + New channel (+) */}
          <div className="flex shrink-0 items-center gap-1 pt-3 pe-2.5 pb-1 ps-3">
            <button
              type="button"
              onClick={() => {
                hidePeek()
                if (peek) onPeekClose?.()
                setPaletteOpen(true)
              }}
              className="flex h-[34px] min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-start text-[14px] text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus"
            >
              <AppIcon icon={Search01Icon} size={16} className="shrink-0" />
              <span className="flex-1 truncate">Search</span>
            </button>
            <button
              type="button"
              aria-label="New channel"
              title="New channel"
              onClick={() => {
                hidePeek()
                setNaming(true)
              }}
              className="grid size-[30px] flex-none cursor-pointer place-items-center rounded-[8px] text-secondary outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus"
            >
              <AppIcon icon={Add01Icon} size={18} />
            </button>
          </div>

          <ScrollArea
            className="min-h-28 flex-1"
            viewportClassName="overflow-x-hidden px-2.5 pt-1 pb-2.5"
            orientation="vertical"
          >
            <div className="flex flex-col" data-roster="">
              {/* 1. Yuki Main Row */}
              <a
                href={`/t/${MAIN_THREAD_ID}`}
                data-row=""
                aria-current={isEverything ? "page" : undefined}
                onPointerEnter={() => {
                  clearTimeout(mainWarmTimerRef.current)
                  mainWarmTimerRef.current = window.setTimeout(
                    () => warmThread(MAIN_THREAD_ID),
                    limits["preload-intent-ms"],
                  )
                }}
                onPointerLeave={() => clearTimeout(mainWarmTimerRef.current)}
                onClick={(e) => {
                  e.preventDefault()
                  handleSelectThread(MAIN_THREAD_ID)
                }}
                className={cn(
                  "mt-1 flex w-full min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-start no-underline outline-hidden transition-colors duration-fast focus-visible:shadow-focus",
                  isEverything
                    ? "bg-(--yk-row-selected) [--yk-bg:#2e2f2c]"
                    : "hover:bg-fill-ghost-hover hover:[--yk-bg:#252624]",
                )}
              >
                <span className="-mx-1 grid size-9 flex-none place-items-center">
                  <img
                    src="/brand/yuki-avatar.svg"
                    alt=""
                    aria-hidden="true"
                    className="size-9 select-none"
                  />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14.5px] leading-5 font-semibold text-primary">
                    Yuki
                  </span>
                  <span className="truncate text-[12.5px] leading-[17px] text-secondary">
                    {mainPreview}
                  </span>
                </span>
                {mainSession?.status === "needs" ? (
                  <span
                    aria-label="Needs you"
                    className="size-[7px] flex-none rounded-full bg-(--yk-needs-you)"
                  />
                ) : mainSubagents.length > 0 ? (
                  <InlineSubagentFaces threadId={MAIN_THREAD_ID} hideOnHover={false} />
                ) : mainSession?.busy ? (
                  <YukiMonoFace
                    name="Yuki"
                    hue="#A78BFA"
                    status="running"
                    size={15}
                    bg="var(--yk-bg)"
                    showDot={false}
                  />
                ) : null}
              </a>

              {/* 2. Pinned Section */}
              {(pinnedChannels.length > 0 || droppingPin) && (
                <section aria-label="Pinned channels">
                  <div className="mt-5 mb-2 px-2.5 text-[12.5px] font-medium text-muted">
                    Pinned
                  </div>
                  <div
                    ref={pinsGridRef}
                    data-pins=""
                    data-pin-grid=""
                    data-drop={droppingPin ? "" : undefined}
                    style={
                      pinnedChannels.length > 0 && reservedPinsHeight
                        ? { minHeight: reservedPinsHeight }
                        : undefined
                    }
                    className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(18),1fr))] gap-1.5 rounded-[10px] transition-colors data-drop:bg-accent-muted"
                  >
                    {pinnedChannels.map((session) => (
                      <PinnedTile
                        key={session.id}
                        session={session}
                        open={effectiveActiveThreadId === session.id}
                        renaming={renamingId === session.id}
                        onStartRename={() => setRenamingId(session.id)}
                        onFinishRename={() => setRenamingId(null)}
                        onOpenIconPicker={() => setIconPickerSession(session)}
                        onToggleArchive={() => handleToggleArchive(session)}
                        onRequestDelete={() => setDeleteTarget(session)}
                        onSelect={() => handleSelectThread(session.id)}
                      />
                    ))}
                    {pinnedChannels.length === 0 && droppingPin && (
                      <div className="col-span-full flex h-14 items-center justify-center rounded-[10px] text-[12px] text-secondary">
                        Drop to pin
                      </div>
                    )}
                  </div>
                </section>
              )}

              {/* 3. Recents Section */}
              <section aria-label="Recents">
                <div className="mt-6 mb-2 px-2.5 text-[12.5px] font-medium text-muted">
                  Recents
                </div>
                <ul className="m-0 flex shrink-0 list-none flex-col gap-0.5 p-0">
                  {visibleUnpinnedChannels.map((session) => (
                    <ChannelRow
                      key={session.id}
                      session={session}
                      open={effectiveActiveThreadId === session.id}
                      renaming={renamingId === session.id}
                      draggableToPin={!peek}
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
                    className="mt-1 w-full cursor-pointer rounded-[8px] px-2.5 py-1.5 text-start text-[12.5px] font-medium text-muted outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus"
                  >
                    {showAllRecents ? "Show less" : "Show all"}
                  </button>
                )}

                {archivedChannels.length > 0 && (
                  <div className="mt-4">
                    <button
                      type="button"
                      aria-expanded={showArchived}
                      onClick={() => setShowArchived((prev) => !prev)}
                      className="flex w-full cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-start text-[12px] font-medium text-muted outline-hidden transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus"
                    >
                      <AppIcon
                        icon={ArrowDown01Icon}
                        size={13}
                        className={cn(
                          "shrink-0 transition-transform duration-fast",
                          !showArchived && "-rotate-90",
                        )}
                      />
                      <span>Archived ({archivedChannels.length})</span>
                    </button>
                    {showArchived && (
                      <ul className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0 opacity-80">
                        {archivedChannels.map((session) => (
                          <ChannelRow
                            key={session.id}
                            session={session}
                            open={effectiveActiveThreadId === session.id}
                            renaming={renamingId === session.id}
                            draggableToPin={false}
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
            </div>
          </ScrollArea>

          {/* Borderless bottom footer: [avatar] [name] [optional Undo] [gear] */}
          <div className="flex shrink-0 items-center gap-2.5 px-3.5 py-3">
            {undoNotice ? (
              <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[8px] bg-fill-control px-2.5 py-1 text-[12.5px]">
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
                  className="grid size-[26px] flex-none place-items-center rounded-full bg-(--cds-fill-warning) text-[12px] font-semibold text-[#1b1c1a]"
                >
                  {initialOf(displayName) ?? "·"}
                </span>
                <span className="min-w-0 flex-1 truncate text-[14px] text-primary">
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

      <NewChannelDialog
        open={naming}
        onOpenChange={setNaming}
        onCreate={handleCreateChannel}
      />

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
