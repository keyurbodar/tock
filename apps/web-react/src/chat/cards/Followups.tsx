import {
  memo,
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from "react"
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Bug,
  Calendar,
  CheckCircle2,
  Clock,
  CloudRain,
  FileText,
  FlaskConical,
  GitPullRequest,
  Heart,
  HelpCircle,
  Image as ImageIcon,
  Lightbulb,
  ListChecks,
  Lock,
  Mail,
  Map as MapIcon,
  MessageCircle,
  Pencil,
  Play,
  Rocket,
  RotateCw,
  Search,
  ShoppingCart,
  Sparkles,
  SquarePen,
  Star,
  Terminal,
  Trash2,
  Users,
  Wrench,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react"
import type { Followup } from "@tock/protocol"
import { IconButton } from "~/components/ui"
import { speed } from "~/lib/motion"
import { cn } from "~/lib/utils"
import { useThreadRunActive } from "~/state/app-store"

export interface FollowupSet {
  readonly key: string
  readonly items: readonly Followup[]
}

const DISMISSED_STORAGE_KEY = "tock.followups.dismissed"

function readDismissedKeys(): ReadonlySet<string> {
  if (typeof localStorage === "undefined") return new Set()
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DISMISSED_STORAGE_KEY) ?? "[]")
    if (!Array.isArray(raw)) return new Set()
    return new Set(raw.filter((entry): entry is string => typeof entry === "string"))
  } catch {
    return new Set()
  }
}

/** Sets whose row has already entered: a chat switch or cleared draft shows them without replaying entrance. */
const enteredKeys = new Set<string>()
/** Chats seen working while open: only a reply finishing in front of you animates its row in. */
const watchedSessions = new Set<string>()

const ICON_BY_EMOJI: Readonly<Record<string, LucideIcon>> = {
  "🔀": GitPullRequest,
  "🧪": FlaskConical,
  "📝": SquarePen,
  "✍️": Pencil,
  "🌦️": CloudRain,
  "🌧️": CloudRain,
  "☔": CloudRain,
  "🗓️": Calendar,
  "📅": Calendar,
  "📆": Calendar,
  "🔍": Search,
  "🔎": Search,
  "🐛": Bug,
  "🚀": Rocket,
  "💡": Lightbulb,
  "💬": MessageCircle,
  "✅": CheckCircle2,
  "☑️": ListChecks,
  "📋": ListChecks,
  "📄": FileText,
  "📃": FileText,
  "🖼️": ImageIcon,
  "📸": ImageIcon,
  "⚡": Zap,
  "🔁": RotateCw,
  "🔄": RotateCw,
  "▶️": Play,
  "🗺️": MapIcon,
  "🧳": Briefcase,
  "📊": BarChart3,
  "📈": BarChart3,
  "✉️": Mail,
  "📧": Mail,
  "🔒": Lock,
  "🔐": Lock,
  "🗑️": Trash2,
  "🔧": Wrench,
  "🛠️": Wrench,
  "❓": HelpCircle,
  "📚": BookOpen,
  "📖": BookOpen,
  "💻": Terminal,
  "🖥️": Terminal,
  "🛒": ShoppingCart,
  "❤️": Heart,
  "⭐": Star,
  "🌟": Star,
  "⏰": Clock,
  "⏱️": Clock,
  "👥": Users,
  "🤝": Users,
  "✨": Sparkles,
}

const ICON_BY_WORD: readonly (readonly [RegExp, LucideIcon])[] = [
  [/pull request|\bpr\b|merge|branch/i, GitPullRequest],
  [/test|suite/i, FlaskConical],
  [/note|draft|write/i, SquarePen],
  [/forecast|weather|rain/i, CloudRain],
  [/calendar|schedule|week|day/i, Calendar],
  [/search|find|look/i, Search],
  [/bug|fix|debug/i, Bug],
  [/deploy|ship|launch/i, Rocket],
  [/idea|explain/i, Lightbulb],
  [/plan|list|todo/i, ListChecks],
]

function resolveFollowupIcon(item: Followup): LucideIcon {
  const exact = ICON_BY_EMOJI[item.emoji]
  if (exact) return exact
  const stripped = ICON_BY_EMOJI[item.emoji.replace(/\uFE0F/g, "")]
  if (stripped) return stripped
  const matched = ICON_BY_WORD.find(([re]) => re.test(item.label))
  return matched ? matched[1] : Sparkles
}

export interface FollowupRowProps {
  readonly label: string
  readonly className?: string
  readonly children: ReactNode
}

/** Follow-up chip row: 28px secondary-ground pills with 16px glyphs. */
export function FollowupRow({ label, className, children }: FollowupRowProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("group/followups flex min-w-0 flex-wrap items-center gap-2", className)}
    >
      {children}
    </div>
  )
}

export interface FollowupChipProps {
  readonly icon: ReactNode
  readonly label: string
  readonly description?: string
  readonly onClick: () => void
  readonly className?: string
}

export function FollowupChip({
  icon,
  label,
  description,
  onClick,
  className,
}: FollowupChipProps) {
  return (
    <button
      type="button"
      aria-description={description}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-full bg-fill-control px-3 text-body font-medium text-primary outline-none transition-[background-color,color,scale] duration-snap ease-out hover:bg-fill-control-hover active:scale-(--tock-scale-press) focus-visible:ring-2 focus-visible:ring-fill-accent",
        className,
      )}
    >
      <span className="flex size-4 flex-none items-center justify-center" aria-hidden="true">
        {icon}
      </span>
      <span className="min-w-0 truncate">{label}</span>
    </button>
  )
}

export interface FollowupsProps {
  readonly sessionId: string
  readonly set: FollowupSet | undefined
  /** Defaults to `useThreadRunActive(sessionId)` when omitted. */
  readonly working?: boolean
  /** Optional explicit hide flag (e.g., when composer holds a non-empty draft). */
  readonly hidden?: boolean
  readonly onPick: (prompt: string) => void
  readonly className?: string
}

function readComposerHasText(): boolean {
  if (typeof document === "undefined") return false
  return (
    (document.querySelector("[data-composer-wrap] .ProseMirror")?.textContent ?? "").trim().length >
    0
  )
}

/**
 * 1:1 React port of `apps/web/src/chat/followups.tsx` + `apps/web/src/components/chat/followups.tsx`.
 * Floating follow-up suggestion chips above the composer; clicking sends/fills composer,
 * dismissible via localStorage, hidden while typing or working.
 */
export const Followups = memo(function Followups({
  sessionId,
  set,
  working: workingProp,
  hidden = false,
  onPick,
  className,
}: FollowupsProps) {
  const runActive = useThreadRunActive(sessionId)
  const working = workingProp ?? runActive

  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => readDismissedKeys())
  const [typed, setTyped] = useState<boolean>(() => readComposerHasText())

  useEffect(() => {
    const onDraft = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail
      setTyped(!detail)
    }
    window.addEventListener("tock:composer-empty", onDraft)
    return () => window.removeEventListener("tock:composer-empty", onDraft)
  }, [])

  useEffect(() => {
    if (working) watchedSessions.add(sessionId)
  }, [sessionId, working])

  const dismiss = useCallback((key: string) => {
    const next = [...readDismissedKeys(), key].slice(-200)
    try {
      localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage errors (private mode / quota).
    }
    setDismissed(new Set(next))
  }, [])

  const shown =
    set && set.items.length > 0 && !working && !typed && !hidden && !dismissed.has(set.key)
      ? set
      : undefined

  if (!shown) return null

  return (
    <FollowupShelf
      key={shown.key}
      sessionId={sessionId}
      set={shown}
      onPick={onPick}
      onDismiss={dismiss}
      className={className}
    />
  )
})

function FollowupShelf({
  sessionId,
  set,
  onPick,
  onDismiss,
  className,
}: {
  readonly sessionId: string
  readonly set: FollowupSet
  readonly onPick: (prompt: string) => void
  readonly onDismiss: (key: string) => void
  readonly className?: string
}) {
  const [fresh] = useState(() => {
    const isFresh = !enteredKeys.has(set.key) && watchedSessions.has(sessionId)
    enteredKeys.add(set.key)
    return isFresh
  })
  const [waiting, setWaiting] = useState(fresh)

  useEffect(() => {
    if (!fresh) return
    const timer = setTimeout(() => setWaiting(false), speed("sheet"))
    return () => clearTimeout(timer)
  }, [fresh])

  return (
    <div
      data-key={set.key}
      data-fresh={fresh ? "" : undefined}
      className={cn(
        "mx-auto flex w-full max-w-(--chat-content-max-width) flex-wrap items-center gap-1 px-3 pb-2 transition-[opacity,translate] duration-snap ease-out sm:px-5 data-fresh:starting:translate-y-1 data-fresh:starting:opacity-0",
        waiting && "[transition-delay:var(--cds-dur-sheet)] *:pointer-events-none",
        className,
      )}
    >
      <FollowupRow label="Suggested next steps">
        {set.items.map((item, index) => {
          const IconComp = resolveFollowupIcon(item)
          return (
            <FollowupChip
              key={`${set.key}:${index}:${item.label}`}
              label={item.label}
              description={item.prompt}
              icon={<IconComp className="size-4 text-secondary" aria-hidden="true" />}
              onClick={() => onPick(item.prompt)}
            />
          )
        })}
        <IconButton
          type="button"
          size="icon-sm"
          label="Dismiss suggestions"
          tooltip={false}
          className="opacity-0 transition-[background-color,scale,opacity] duration-(--tock-dur-instant) group-hover/followups:opacity-100 group-hover/followups:duration-snap focus-visible:opacity-100 pointer-coarse:opacity-100"
          onClick={() => onDismiss(set.key)}
        >
          <X className="size-3" aria-hidden="true" />
        </IconButton>
      </FollowupRow>
    </div>
  )
}
