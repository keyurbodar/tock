import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import type { ToolActivityIcon } from "@tock/client/contracts/index"
import type { WorkEntryIconName } from "@tock/client/timeline/TimelineToolActivityIcon"
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"
import {
  AlertCircle,
  Brain,
  Check,
  ChevronRight,
  Code2,
  Eye,
  GitPullRequest,
  Globe,
  Hammer,
  ListChecks,
  MessageCircle,
  Monitor,
  Search,
  Smartphone,
  Sparkles,
  SquarePen,
  Terminal,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { prefersReducedMotion, speed } from "~/lib/motion"
import { cn } from "~/lib/utils"

/**
 * t3code's work log parts (ported verbatim from apps/web/src/components/chat/timeline-work-log.tsx)
 * in React 19. Structure and class strings match t3code exactly.
 */

export const ariaBool = (value: boolean | undefined): "true" | "false" | undefined =>
  value === undefined ? undefined : value ? "true" : "false"

export const ChevronRightIcon = ({ className }: { readonly className?: string }) => (
  <ChevronRight className={className} aria-hidden="true" />
)
export const CircleAlertIcon = ({ className }: { readonly className?: string }) => (
  <AlertCircle className={className} aria-hidden="true" />
)
export const XIcon = ({ className }: { readonly className?: string }) => (
  <X className={className} aria-hidden="true" />
)

// ---- WorkLog.tsx ----

const GroupedRows = createContext(false)

/** Groups may span virtualized timeline items. Each part owns its trailing space. */
export function WorkLogBlock({
  layout,
  continues,
  children,
}: {
  readonly layout?: "standalone" | "group-header" | "group-content"
  readonly continues?: boolean | undefined
  readonly children: ReactNode
}) {
  return (
    <div
      className={
        continues || layout === "group-header"
          ? "pb-0"
          : layout === "group-content"
            ? "pb-1"
            : "pb-2"
      }
    >
      {children}
    </div>
  )
}

export function WorkLogList({ children }: { readonly children: ReactNode }) {
  return (
    <GroupedRows value={true}>
      <div className="flex min-w-0 flex-col">{children}</div>
    </GroupedRows>
  )
}

type RowContent = {
  readonly icon?: ReactNode
  readonly label: ReactNode
  readonly trailing?: ReactNode
  readonly wrapLabel?: boolean
}

const focusRingClassName =
  "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent"

export type LineProps = {
  readonly role?: "button"
  readonly tabIndex?: 0
  readonly "aria-label"?: string
  readonly "aria-expanded"?: boolean
  readonly "aria-controls"?: string
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}

function WorkLogLine(props: RowContent & LineProps) {
  return (
    <div
      role={props.role}
      tabIndex={props.tabIndex}
      aria-label={props["aria-label"]}
      aria-expanded={props["aria-expanded"]}
      aria-controls={props["aria-controls"]}
      onKeyDown={(event) => props.onKeyDown?.(event)}
      className={cn(
        "flex min-h-6 min-w-0 gap-1.5 text-body select-none [&_*]:select-none",
        props.wrapLabel ? "items-start" : "items-center",
        props.role === "button" && focusRingClassName,
      )}
    >
      <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
        {props.icon && (
          <span className="relative w-6 shrink-0 leading-0">
            <span className="inline-block size-6 overflow-hidden align-[calc(0.5cap_-_0.75rem)]">
              <span className="flex size-full items-center justify-center">{props.icon}</span>
            </span>
          </span>
        )}
        <div
          className={cn(
            "min-w-0 flex-1 text-secondary",
            !props.wrapLabel && "truncate [&_*]:whitespace-nowrap",
          )}
        >
          {props.label}
        </div>
      </div>
      {props.trailing}
    </div>
  )
}

function rowClassName(grouped: boolean, interactive: boolean, focusable = interactive) {
  return cn(
    "group/timeline-row relative w-full min-w-0 rounded-md px-0.5 text-left transition-colors",
    grouped ? "py-0" : "py-0.5",
    interactive && "cursor-pointer",
    focusable && focusRingClassName,
  )
}

export function WorkLogButton(
  props: RowContent & {
    readonly "aria-label"?: string
    readonly "aria-expanded"?: boolean
    readonly onClick: () => void
  },
) {
  const grouped = useContext(GroupedRows)
  return (
    <button
      type="button"
      className={rowClassName(grouped, true)}
      aria-label={props["aria-label"]}
      aria-expanded={props["aria-expanded"]}
      onClick={() => props.onClick()}
    >
      <WorkLogLine
        icon={props.icon}
        label={props.label}
        trailing={props.trailing}
        wrapLabel={props.wrapLabel}
      />
    </button>
  )
}

/**
 * Div disclosure permits selectable detail and nested actions. `toggle` goes on
 * the header line only: assistive tech hides a button's children.
 */
export function WorkLogRow(
  props: RowContent & {
    readonly toggle?: LineProps | undefined
    readonly onClick?: (() => void) | undefined
    readonly children?: ReactNode
    readonly entryId?: string
    readonly itemType?: string
    readonly visibility?: string
    readonly role?: "group"
    readonly "aria-label"?: string
  },
) {
  const grouped = useContext(GroupedRows)
  const detailsId = useId()
  return (
    <div
      role={props.role}
      aria-label={props["aria-label"]}
      className={rowClassName(grouped, props.onClick !== undefined, false)}
      onClick={() => props.onClick?.()}
      data-work-entry-id={props.entryId}
      data-v2-item-type={props.itemType}
      data-v2-item-visibility={props.visibility}
    >
      <WorkLogLine
        aria-controls={props.toggle ? detailsId : undefined}
        {...props.toggle}
        icon={props.icon}
        label={props.label}
        trailing={props.trailing}
        wrapLabel={props.wrapLabel}
      />
      {props.toggle ? <div id={detailsId}>{props.children}</div> : props.children}
    </div>
  )
}

const LIVE_EDGE_PX = 4

export function AnimatedHeight({
  open,
  children,
  className,
}: {
  readonly open: boolean
  readonly children: ReactNode
  readonly className?: string
}) {
  const [rendered, setRendered] = useState(open)
  const animateOnMountRef = useRef(!open)

  useEffect(() => {
    if (open) {
      setRendered(true)
      return
    }
    animateOnMountRef.current = true
    if (!rendered) return
    if (prefersReducedMotion()) {
      setRendered(false)
      return
    }
    const timer = setTimeout(() => setRendered(false), speed("snap") + 40)
    return () => clearTimeout(timer)
  }, [open, rendered])

  if (!rendered) return null

  return (
    <div
      data-slot="animated-height"
      data-state={open ? "open" : "closed"}
      onTransitionEnd={(event) => {
        if (!open && event.target === event.currentTarget && event.propertyName === "grid-template-rows") {
          setRendered(false)
        }
      }}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-snap ease-out",
        open
          ? cn(
              "grid-rows-[1fr] opacity-100",
              animateOnMountRef.current && "starting:grid-rows-[0fr] starting:opacity-0",
            )
          : "grid-rows-[0fr] opacity-0",
        className,
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}

export function WorkLogDetails({
  children,
  kind = "text",
  followLive,
}: {
  readonly children: ReactNode
  readonly kind?: "text" | "panel" | "media"
  readonly followLive?: boolean
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const atLiveEdgeRef = useRef(true)
  const followLiveRef = useRef(followLive)
  followLiveRef.current = followLive

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const pin = () => {
      if (followLiveRef.current && atLiveEdgeRef.current) {
        scroller.scrollTop = scroller.scrollHeight
      }
    }
    const observer = new MutationObserver(pin)
    observer.observe(scroller, { childList: true, subtree: true, characterData: true })
    pin()
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={scrollerRef}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
        atLiveEdgeRef.current = scrollHeight - scrollTop - clientHeight <= LIVE_EDGE_PX
      }}
      data-scrollable={kind === "text" ? "" : undefined}
      className={cn(
        "cursor-auto",
        kind === "text"
          ? "ms-7 flex max-h-96 flex-col gap-3 overflow-auto px-0.5 py-1 select-text"
          : kind === "panel"
            ? "mt-0.5 mb-1.5 pb-2"
            : "mt-1",
      )}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  )
}

// ---- TimelineRowParts.tsx ----

export const MESSAGE_HEADING_LEVEL = 3

/** Tock has no timestamp-format setting, so rows use t3code's default ("locale"). */
export function TimelineRowTimestamp({
  createdAt,
  className,
  alwaysVisible,
}: {
  readonly createdAt: string
  readonly className?: string
  readonly alwaysVisible?: boolean
}) {
  const shortLabel = formatDayAwareTimestamp(createdAt, "locale", undefined, undefined, m)
  if (!shortLabel) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "pointer-events-none absolute me-1 shrink-0 whitespace-nowrap rounded-md text-secondary text-caption tabular-nums opacity-0 group-hover/timeline-row:pointer-events-auto group-hover/timeline-row:static group-hover/timeline-row:opacity-100 group-focus-within/timeline-row:pointer-events-auto group-focus-within/timeline-row:static group-focus-within/timeline-row:opacity-100",
              alwaysVisible && "pointer-events-auto static opacity-100",
              className,
            )}
          />
        }
      >
        {shortLabel}
      </TooltipTrigger>
      <TooltipPopup>{formatChatTimestampTooltip(createdAt, "locale", m)}</TooltipPopup>
    </Tooltip>
  )
}

// ---- TimelineToolActivityIcon.tsx ----

export const failedToolIconClassName = "text-danger"

export function toolIconAcceptsTint(toolIcon: ToolActivityIcon | undefined): boolean {
  return toolIcon === undefined
}

const WORK_ENTRY_ICONS: Record<WorkEntryIconName, LucideIcon> = {
  bot: Sparkles,
  brain: Brain,
  browser: Globe,
  check: Check,
  "list-todo": ListChecks,
  "circle-alert": AlertCircle,
  computer: Monitor,
  code: Code2,
  device: Smartphone,
  eye: Eye,
  globe: Globe,
  hammer: Hammer,
  "message-circle": MessageCircle,
  search: Search,
  "square-pen": SquarePen,
  terminal: Terminal,
  "pull-request": GitPullRequest,
  "t3-code": Sparkles,
  wrench: Wrench,
  x: X,
  zap: Zap,
}

export function ToolActivityIconView({
  fallbackName,
  className,
  muted,
}: {
  readonly icon: ToolActivityIcon | undefined
  readonly fallbackName: WorkEntryIconName
  readonly className: string
  readonly muted: boolean
}) {
  const IconComp = WORK_ENTRY_ICONS[fallbackName]
  return <IconComp className={cn(className, muted && "text-secondary")} aria-hidden="true" />
}
