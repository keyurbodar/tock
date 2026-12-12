import { Alert02Icon, ArrowDown01Icon, ArrowDownRight01Icon, ArrowUpRight01Icon, Cancel01Icon, Clock01Icon, Loading03Icon, MinusSignIcon, NextIcon, Tick02Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { AnimatePresence, animate, motion, useMotionValue } from "motion/react"
import { useEffect, useState, type ReactNode } from "react"
import { cn } from "~/lib/utils"
import { resolveChartColor } from "../charts/chart-utils"
import { LazySparkline } from "../charts/lazy"
import { normalizeVisualTone, toneDotColor, type VisualTone } from "./layout"

export type LiveStatus = "idle" | "running" | "syncing" | "waiting" | "success" | "warning" | "error"
export type StepStatus = "pending" | "running" | "completed" | "failed" | "skipped"

/** Schema statuses may include queued/paused; map them onto LiveStatus. */
export function normalizeLiveStatus(status: unknown): LiveStatus {
  switch (status) {
    case "running":
    case "syncing":
    case "waiting":
    case "success":
    case "warning":
    case "error":
      return status
    case "queued":
      return "waiting"
    case "paused":
    case "idle":
    default:
      return "idle"
  }
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60)
    const remM = mins % 60
    return `${hrs}:${String(remM).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
  }
  return `${mins}:${String(secs).padStart(2, "0")}`
}

function ElapsedTimer({
  startedAt,
  active,
}: {
  readonly startedAt: number
  readonly active: boolean
}) {
  const [now, setNow] = useState(() => Date.now())

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- a one-second clock while the status is active
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [active, startedAt])

  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-fill-control px-2 py-0.5 font-mono text-3xs tabular-nums text-secondary">
      <AppIcon icon={Clock01Icon} className="size-3 text-muted" aria-hidden="true" />
      <span>{formatElapsed(now - startedAt)}</span>
    </span>
  )
}

function StatusIndicator({ status }: { readonly status: LiveStatus }) {
  return (
    <div className="relative flex size-5 shrink-0 items-center justify-center" data-visual-status-icon={status}>
      <AnimatePresence mode="popLayout" initial={false}>
        {status === "running" ? (
          <motion.span
            key="running"
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.7, opacity: 0 }}
            className="relative flex size-3 items-center justify-center"
          >
            <span
              className="absolute inline-flex size-full animate-ping rounded-full opacity-60"
              style={{ backgroundColor: "var(--cds-fill-accent)" }}
            />
            <span
              className="relative inline-flex size-2.5 rounded-full"
              style={{ backgroundColor: "var(--cds-fill-accent)" }}
            />
          </motion.span>
        ) : status === "syncing" ? (
          <motion.span
            key="syncing"
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.7, opacity: 0 }}
            className="flex items-center justify-center text-accent"
          >
            <AppIcon icon={Loading03Icon} className="size-4 animate-spin" aria-hidden="true" />
          </motion.span>
        ) : status === "waiting" ? (
          <motion.span
            key="waiting"
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.7, opacity: 0 }}
            className="relative flex size-3 items-center justify-center"
          >
            <span
              className="absolute inline-flex size-full animate-pulse rounded-full opacity-50"
              style={{ backgroundColor: "var(--cds-chart-status-warning)" }}
            />
            <span
              className="relative inline-flex size-2.5 rounded-full"
              style={{ backgroundColor: "var(--cds-chart-status-warning)" }}
            />
          </motion.span>
        ) : status === "success" ? (
          <motion.span
            key="success"
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.6, opacity: 0 }}
            transition={{ type: "spring", stiffness: 520, damping: 24 }}
            className="flex size-5 items-center justify-center rounded-full bg-success text-success"
          >
            <AppIcon icon={Tick02Icon} className="size-3 stroke-[2.5]" aria-hidden="true" />
          </motion.span>
        ) : status === "warning" ? (
          <motion.span
            key="warning"
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.6, opacity: 0 }}
            className="flex size-5 items-center justify-center rounded-full bg-warning text-warning"
          >
            <AppIcon icon={Alert02Icon} className="size-3" aria-hidden="true" />
          </motion.span>
        ) : status === "error" ? (
          <motion.span
            key="error"
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.6, opacity: 0 }}
            transition={{ type: "spring", stiffness: 480, damping: 24 }}
            className="flex size-5 items-center justify-center rounded-full bg-danger text-danger"
          >
            <AppIcon icon={Cancel01Icon} className="size-3 stroke-[2.5]" aria-hidden="true" />
          </motion.span>
        ) : (
          <motion.span
            key="idle"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="size-2.5 rounded-full bg-fill-secondary"
          />
        )}
      </AnimatePresence>
    </div>
  )
}

function statusBorderTone(status: LiveStatus): string {
  switch (status) {
    case "running":
    case "syncing":
      return "border-accent/35"
    case "waiting":
    case "warning":
      return "border-warning/40"
    case "success":
      return "border-success/40"
    case "error":
      return "border-danger/45"
    default:
      return "border-line"
  }
}

function statusBarColor(status: LiveStatus): string {
  switch (status) {
    case "success":
      return "var(--cds-chart-status-good)"
    case "warning":
    case "waiting":
      return "var(--cds-chart-status-warning)"
    case "error":
      return "var(--cds-chart-status-critical)"
    default:
      return "var(--cds-fill-accent)"
  }
}

export function VisualStatusBanner({
  status: statusProp,
  title,
  detail,
  phase,
  startedAt: startedAtProp,
  updatedAt,
  progress,
  actionLabel,
  onAction,
}: {
  readonly status: LiveStatus | string
  readonly title: string
  readonly detail?: string
  readonly phase?: string
  readonly startedAt?: number
  /** Schema form: ISO/epoch updated timestamp (used as startedAt fallback). */
  readonly updatedAt?: string | number
  readonly progress?: number
  readonly actionLabel?: string
  readonly onAction?: () => void
}) {
  const status = normalizeLiveStatus(statusProp)
  const startedAt =
    startedAtProp ??
    (typeof updatedAt === "number"
      ? updatedAt
      : typeof updatedAt === "string" && /^\d+$/.test(updatedAt.trim())
        ? Number(updatedAt)
        : undefined)
  const isActive = status === "running" || status === "syncing" || status === "waiting"
  const pct = progress !== undefined ? Math.max(0, Math.min(100, progress)) : undefined

  return (
    <div
      data-visual-status={status}
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-surface-1/80 px-3.5 py-2.5 transition-colors duration-base",
        statusBorderTone(status),
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <StatusIndicator status={status} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={title}
                  initial={{ opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.16 }}
                  className="text-footnote font-semibold text-primary"
                >
                  {title}
                </motion.span>
              </AnimatePresence>
              {phase ? (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={phase}
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.94 }}
                    transition={{ duration: 0.15 }}
                    className="rounded-full bg-fill-control px-2 py-0.25 text-3xs font-medium text-secondary"
                  >
                    {phase}
                  </motion.span>
                </AnimatePresence>
              ) : null}
            </div>
            {detail ? (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={detail}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="truncate text-caption text-secondary"
                >
                  {detail}
                </motion.div>
              </AnimatePresence>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {pct !== undefined ? (
            <span className="font-mono text-caption font-medium tabular-nums text-secondary">{Math.round(pct)}%</span>
          ) : null}
          {startedAt !== undefined ? <ElapsedTimer startedAt={startedAt} active={isActive} /> : null}
          {actionLabel ? (
            <button
              type="button"
              onClick={onAction}
              className="cursor-pointer rounded-md border border-line bg-surface-panel px-2.5 py-1 text-caption font-medium text-primary transition-colors duration-fast hover:layers-1-fill-ghost-hover"
            >
              {actionLabel}
            </button>
          ) : null}
        </div>
      </div>

      {pct !== undefined ? (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-fill-control">
          <motion.div
            className="h-full rounded-full"
            style={{ backgroundColor: statusBarColor(status) }}
            initial={false}
            animate={{ width: `${pct}%` }}
            transition={{ type: "spring", stiffness: 260, damping: 30 }}
          />
        </div>
      ) : null}
    </div>
  )
}

export function VisualStatusCard({
  status: statusProp,
  title,
  subtitle,
  detail,
  phase,
  startedAt,
  progress,
  progressLabel,
  meta: metaProp,
  actionLabel,
  onAction,
  children,
}: {
  readonly status: LiveStatus | string
  readonly title: string
  readonly subtitle?: string
  readonly detail?: string
  readonly phase?: string
  readonly startedAt?: number
  readonly progress?: number
  readonly progressLabel?: string
  /** Schema form is a plain string; the rich form is label/value pairs. */
  readonly meta?: string | readonly { readonly label: string; readonly value: string }[]
  readonly actionLabel?: string
  readonly onAction?: () => void
  readonly children?: ReactNode
}) {
  const status = normalizeLiveStatus(statusProp)
  const meta: readonly { readonly label: string; readonly value: string }[] =
    typeof metaProp === "string"
      ? metaProp.trim()
        ? [{ label: "", value: metaProp }]
        : []
      : Array.isArray(metaProp)
        ? metaProp.map((m) => ({ label: m.label ?? "", value: String(m.value ?? "") }))
        : []
  const isActive = status === "running" || status === "syncing" || status === "waiting"
  const pct = progress !== undefined ? Math.max(0, Math.min(100, progress)) : undefined

  return (
    <div
      data-visual-status-card={status}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-card border bg-surface-panel shadow-panel-sm transition-colors duration-base",
        statusBorderTone(status),
      )}
    >
      <div className="flex items-start justify-between gap-3 px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="mt-0.5">
            <StatusIndicator status={status} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={title}
                  initial={{ opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -3 }}
                  transition={{ duration: 0.16 }}
                  className="text-body font-semibold text-primary"
                >
                  {title}
                </motion.div>
              </AnimatePresence>
              {phase ? (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={phase}
                    initial={{ opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.92 }}
                    transition={{ duration: 0.15 }}
                    className="rounded-full border border-hairline bg-surface-1 px-2 py-0.25 text-3xs font-medium text-secondary"
                  >
                    {phase}
                  </motion.span>
                </AnimatePresence>
              ) : null}
            </div>
            {subtitle ? <div className="mt-0.5 text-caption text-secondary">{subtitle}</div> : null}
            {detail ? (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={detail}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="mt-1 text-footnote text-secondary"
                >
                  {detail}
                </motion.div>
              </AnimatePresence>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {startedAt !== undefined ? <ElapsedTimer startedAt={startedAt} active={isActive} /> : null}
          {actionLabel ? (
            <button
              type="button"
              onClick={onAction}
              className="cursor-pointer rounded-md border border-line bg-fill-control px-2.5 py-1 text-caption font-medium text-primary transition-colors duration-fast hover:bg-fill-control-hover"
            >
              {actionLabel}
            </button>
          ) : null}
        </div>
      </div>

      {pct !== undefined ? (
        <div className="flex flex-col gap-1.5 px-4 pb-3">
          <div className="flex items-center justify-between text-caption">
            <span className="text-secondary">{progressLabel ?? "Progress"}</span>
            <span className="font-mono font-medium tabular-nums text-primary" data-visual-progress="">
              {Math.round(pct)}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-fill-control">
            <motion.div
              className="h-full rounded-full"
              style={{ backgroundColor: statusBarColor(status) }}
              initial={false}
              animate={{ width: `${pct}%` }}
              transition={{ type: "spring", stiffness: 260, damping: 30 }}
            />
          </div>
        </div>
      ) : null}

      {meta && meta.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-hairline bg-surface-1/40 px-4 py-2 text-caption">
          {meta.map((item, idx) => (
            <div key={idx} className="flex items-center gap-1.5">
              {item.label ? <span className="text-muted">{item.label}:</span> : null}
              <span className="font-medium tabular-nums text-primary">{item.value}</span>
            </div>
          ))}
        </div>
      ) : null}

      {children ? <div className="flex flex-col gap-3.5 border-t border-hairline p-4">{children}</div> : null}
    </div>
  )
}

export interface PipelineStep {
  readonly id?: string
  readonly label: string
  readonly status: StepStatus
  readonly detail?: string
  readonly duration?: string
  readonly timestamp?: string
}

function StepNodeIcon({ status }: { readonly status: StepStatus }) {
  return (
    <div className="relative flex size-5 shrink-0 items-center justify-center">
      <AnimatePresence mode="popLayout" initial={false}>
        {status === "completed" ? (
          <motion.span
            key="completed"
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 520, damping: 24 }}
            className="flex size-5 items-center justify-center rounded-full bg-success text-success"
          >
            <AppIcon icon={Tick02Icon} className="size-3 stroke-[2.5]" aria-hidden="true" />
          </motion.span>
        ) : status === "running" ? (
          <motion.span
            key="running"
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="flex size-5 items-center justify-center rounded-full bg-accent/15 text-accent ring-2 ring-fill-accent/25"
          >
            <AppIcon icon={Loading03Icon} className="size-3 animate-spin" aria-hidden="true" />
          </motion.span>
        ) : status === "failed" ? (
          <motion.span
            key="failed"
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="flex size-5 items-center justify-center rounded-full bg-danger text-danger"
          >
            <AppIcon icon={Cancel01Icon} className="size-3 stroke-[2.5]" aria-hidden="true" />
          </motion.span>
        ) : status === "skipped" ? (
          <motion.span
            key="skipped"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex size-5 items-center justify-center rounded-full bg-fill-control text-muted"
          >
            <AppIcon icon={NextIcon} className="size-3" aria-hidden="true" />
          </motion.span>
        ) : (
          <motion.span
            key="pending"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="size-2.5 rounded-full border border-strong bg-surface-1"
          />
        )}
      </AnimatePresence>
    </div>
  )
}

export function VisualStepPipeline({
  title,
  orientation = "vertical",
  compact = false,
  steps,
}: {
  readonly title?: string
  readonly orientation?: "vertical" | "horizontal"
  readonly compact?: boolean
  readonly steps: readonly PipelineStep[]
}) {
  const safeSteps = Array.isArray(steps) ? steps : []
  const [expandedKey, setExpandedKey] = useState<string | null>(null)

  if (orientation === "horizontal") {
    return (
      <div className="flex flex-col gap-2.5 rounded-xl border border-hairline bg-surface-1/60 p-3.5">
        {title ? <div className="text-footnote font-semibold text-primary">{title}</div> : null}
        <div className="flex items-start gap-2 overflow-x-auto pb-1">
          {safeSteps.map((step, idx) => (
            <div key={step.id ?? `${step.label}-${idx}`} className="flex min-w-[6.5rem] flex-1 flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <StepNodeIcon status={step.status} />
                {idx < safeSteps.length - 1 ? (
                  <span
                    className={cn(
                      "h-0.5 flex-1 rounded-full transition-colors duration-base",
                      step.status === "completed" ? "bg-success" : "bg-hairline",
                    )}
                  />
                ) : null}
              </div>
              <div className="pr-2">
                <div
                  className={cn(
                    "text-caption font-medium",
                    step.status === "running"
                      ? "text-primary"
                      : step.status === "pending" || step.status === "skipped"
                        ? "text-muted"
                        : "text-primary",
                  )}
                >
                  {step.label}
                </div>
                {step.duration ? <div className="font-mono text-3xs tabular-nums text-muted">{step.duration}</div> : null}
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface-1/60 p-3.5" data-visual-pipeline="">
      {title ? <div className="text-footnote font-semibold text-primary">{title}</div> : null}
      <div className="flex flex-col">
        {safeSteps.map((step, idx) => {
          const key = step.id ?? `${step.label}-${idx}`
          const expandable = Boolean(step.detail)
          const isOpen = expandedKey === key
          const isLast = idx === safeSteps.length - 1
          return (
            <div key={key} className="flex gap-3">
              <div className="flex flex-col items-center">
                <StepNodeIcon status={step.status} />
                {!isLast ? (
                  <span
                    className={cn(
                      "my-1 w-px flex-1 transition-colors duration-base",
                      step.status === "completed" ? "bg-success/60" : "bg-hairline",
                    )}
                  />
                ) : null}
              </div>
              <div className={cn("min-w-0 flex-1", !isLast && (compact ? "pb-2" : "pb-3"))}>
                <button
                  type="button"
                  disabled={!expandable}
                  onClick={() => expandable && setExpandedKey((cur) => (cur === key ? null : key))}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 text-left",
                    expandable && "cursor-pointer",
                  )}
                >
                  <span
                    className={cn(
                      "text-footnote font-medium",
                      step.status === "running"
                        ? "text-primary"
                        : step.status === "failed"
                          ? "text-danger"
                          : step.status === "pending" || step.status === "skipped"
                            ? "text-secondary"
                            : "text-primary",
                    )}
                  >
                    {step.label}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {step.duration ? (
                      <span className="font-mono text-3xs tabular-nums text-muted">{step.duration}</span>
                    ) : null}
                    {expandable ? (
                      <AppIcon icon={ArrowDown01Icon}
                        className={cn(
                          "size-3.5 text-muted transition-transform duration-fast",
                          isOpen && "rotate-180",
                        )}
                      />
                    ) : null}
                  </span>
                </button>
                {step.detail && (!compact || isOpen) ? (
                  <div className="mt-0.5 text-caption text-secondary">{step.detail}</div>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function VisualTimeline({
  title,
  items: itemsProp,
}: {
  readonly title?: string
  readonly items: readonly {
    readonly id?: string
    readonly title: string
    readonly detail?: string
    readonly timestamp?: string
    /** Schema form: `time` instead of `timestamp`. */
    readonly time?: string
    readonly status?: "neutral" | "running" | "completed" | "warning" | "error"
    /** Schema form: `tone` instead of `status`. */
    readonly tone?: string
    readonly tag?: string
  }[]
}) {
  const items = (Array.isArray(itemsProp) ? itemsProp : []).map((item) => ({
    ...item,
    timestamp: item.timestamp ?? item.time,
    status: ((): "neutral" | "running" | "completed" | "warning" | "error" => {
      if (item.status) return item.status
      switch (item.tone) {
        case "good":
        case "success":
          return "completed"
        case "accent":
        case "info":
          return "running"
        case "warn":
        case "warning":
          return "warning"
        case "bad":
        case "danger":
        case "error":
          return "error"
        default:
          return "neutral"
      }
    })(),
  }))
  const dotTone = (s: string | undefined): VisualTone => {
    if (s === "completed") return "success"
    if (s === "running") return "accent"
    if (s === "warning") return "warning"
    if (s === "error") return "danger"
    return "neutral"
  }
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-hairline bg-surface-1/60 p-3.5">
      {title ? <div className="text-footnote font-semibold text-primary">{title}</div> : null}
      <div className="flex flex-col">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1
          return (
            <div key={item.id ?? `${item.title}-${idx}`} className="flex gap-3">
              <div className="flex flex-col items-center pt-1.5">
                <span
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: toneDotColor(dotTone(item.status)) }}
                />
                {!isLast ? <span className="my-1 w-px flex-1 bg-hairline" /> : null}
              </div>
              <div className={cn("min-w-0 flex-1", !isLast && "pb-3")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-footnote font-medium text-primary">{item.title}</span>
                    {item.tag ? (
                      <span className="rounded-full bg-fill-control px-1.5 py-0.25 text-3xs text-secondary">
                        {item.tag}
                      </span>
                    ) : null}
                  </div>
                  {item.timestamp ? (
                    <span className="font-mono text-3xs tabular-nums text-muted">{item.timestamp}</span>
                  ) : null}
                </div>
                {item.detail ? <div className="mt-0.5 text-caption text-secondary">{item.detail}</div> : null}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export interface AnimatedMetricProps {
  readonly label: string
  readonly value: number | string
  readonly prefix?: string
  readonly suffix?: string
  readonly decimals?: number
  readonly delta?: string
  /** Schema form uses good/bad; internal form uses up/down. */
  readonly deltaTone?: "up" | "down" | "neutral" | "good" | "bad"
  readonly caption?: string
  /** Schema form: `hint` instead of `caption`. */
  readonly hint?: string
  readonly sparkline?: readonly number[]
  readonly color?: string
}

function normalizeDeltaTone(
  tone: AnimatedMetricProps["deltaTone"],
): "up" | "down" | "neutral" {
  if (tone === "up" || tone === "good") return "up"
  if (tone === "down" || tone === "bad") return "down"
  return "neutral"
}

function formatNumericDisplay(val: number, decimals: number | undefined): string {
  const frac = decimals ?? (Number.isInteger(val) ? 0 : 1)
  return val.toLocaleString(undefined, {
    minimumFractionDigits: frac,
    maximumFractionDigits: frac,
  })
}

export function VisualAnimatedMetric({
  label,
  value,
  prefix = "",
  suffix = "",
  decimals,
  delta,
  deltaTone: deltaToneProp = "neutral",
  caption: captionProp,
  hint,
  sparkline,
  color,
}: AnimatedMetricProps) {
  const deltaTone = normalizeDeltaTone(deltaToneProp)
  const caption = captionProp ?? hint
  const numeric = typeof value === "number" && Number.isFinite(value) ? value : null
  const motionVal = useMotionValue(numeric ?? 0)
  const [renderedNum, setRenderedNum] = useState<number>(numeric ?? 0)

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- runs the motion animation toward the new value and stops it on change
  useEffect(() => {
    if (numeric === null) return
    const controls = animate(motionVal, numeric, {
      duration: 0.55,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setRenderedNum(latest),
    })
    return () => controls.stop()
  }, [numeric, motionVal])

  const display =
    numeric !== null
      ? `${prefix}${formatNumericDisplay(renderedNum, decimals)}${suffix}`
      : `${prefix}${String(value)}${suffix}`

  return (
    <div
      data-visual-metric={label}
      className="flex min-w-0 flex-col justify-between gap-1.5 rounded-xl border border-hairline bg-surface-1/70 px-3.5 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-caption text-secondary">{label}</span>
        {delta ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.25 text-3xs font-medium tabular-nums",
              deltaTone === "up"
                ? "bg-success text-success"
                : deltaTone === "down"
                  ? "bg-danger text-danger"
                  : "bg-fill-control text-secondary",
            )}
          >
            {deltaTone === "up" ? (
              <AppIcon icon={ArrowUpRight01Icon} className="size-3" aria-hidden="true" />
            ) : deltaTone === "down" ? (
              <AppIcon icon={ArrowDownRight01Icon} className="size-3" aria-hidden="true" />
            ) : (
              <AppIcon icon={MinusSignIcon} className="size-3" aria-hidden="true" />
            )}
            <span>{delta}</span>
          </span>
        ) : null}
      </div>

      <div className="flex items-end justify-between gap-2">
        <span className="truncate text-title font-semibold tracking-tight tabular-nums text-primary">{display}</span>
        {sparkline && sparkline.length >= 2 ? (
          <LazySparkline data={sparkline} color={color} width={76} height={24} showArea showEndDot />
        ) : null}
      </div>

      {caption ? <span className="truncate text-3xs text-muted">{caption}</span> : null}
    </div>
  )
}

export function VisualStatGrid({
  columns = 3,
  items: itemsProp,
}: {
  readonly columns?: 1 | 2 | 3 | 4 | number
  readonly items: readonly AnimatedMetricProps[]
}) {
  const items = Array.isArray(itemsProp) ? itemsProp : []
  const colCount = Math.max(1, Math.min(4, Math.round(Number(columns) || 3)))
  const colCls =
    colCount === 1
      ? "grid-cols-1"
      : colCount === 2
        ? "grid-cols-1 sm:grid-cols-2"
        : colCount === 4
          ? "grid-cols-2 sm:grid-cols-4"
          : "grid-cols-1 sm:grid-cols-3"
  return (
    <div className={cn("grid min-w-0 gap-2.5", colCls)}>
      {items.map((item, idx) => (
        <VisualAnimatedMetric key={`${item.label}-${idx}`} {...item} />
      ))}
    </div>
  )
}

export function VisualProgressBar({
  label,
  value,
  max = 100,
  showValue = true,
  tone: toneProp = "accent",
  indeterminate = false,
  detail,
}: {
  readonly label?: string
  readonly value: number
  readonly max?: number
  readonly showValue?: boolean
  readonly tone?: VisualTone | string
  readonly indeterminate?: boolean
  readonly detail?: string
}) {
  const tone = normalizeVisualTone(toneProp) ?? "accent"
  const pct = indeterminate
    ? 100
    : max > 0
      ? Math.max(0, Math.min(100, (value / max) * 100))
      : 0
  return (
    <div className="flex flex-col gap-1.5">
      {label || showValue ? (
        <div className="flex items-center justify-between gap-2 text-caption">
          <span className="font-medium text-primary">{label ?? ""}</span>
          {showValue ? (
            <span className="font-mono font-medium tabular-nums text-secondary">{Math.round(pct)}%</span>
          ) : null}
        </div>
      ) : null}
      <div className="h-2 w-full overflow-hidden rounded-full bg-fill-control">
        <motion.div
          className="h-full rounded-full"
          style={{ backgroundColor: toneDotColor(tone) }}
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ type: "spring", stiffness: 260, damping: 28 }}
        />
      </div>
      {detail ? <div className="text-3xs text-muted">{detail}</div> : null}
    </div>
  )
}

export function VisualProgressRing({
  value,
  max = 100,
  size: sizeProp = 84,
  strokeWidth = 7,
  label,
  sublabel,
  tone: toneProp = "accent",
}: {
  readonly value: number
  readonly max?: number
  /** Schema form uses sm/md/lg; internal form uses pixel size. */
  readonly size?: number | "sm" | "md" | "lg"
  readonly strokeWidth?: number
  readonly label?: string
  readonly sublabel?: string
  readonly tone?: VisualTone | string
}) {
  const size =
    sizeProp === "sm" ? 56 : sizeProp === "lg" ? 112 : sizeProp === "md" ? 84 : Number(sizeProp) || 84
  const tone = normalizeVisualTone(toneProp) ?? "accent"
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  const r = (size - strokeWidth) / 2
  const circumference = 2 * Math.PI * r
  const offset = circumference * (1 - pct)

  return (
    <div className="inline-flex items-center gap-3">
      <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--cds-fill-control)"
            strokeWidth={strokeWidth}
          />
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={toneDotColor(tone)}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={false}
            animate={{ strokeDashoffset: offset }}
            transition={{ type: "spring", stiffness: 220, damping: 28 }}
          />
        </svg>
        <span className="absolute font-mono text-caption font-semibold tabular-nums text-primary">
          {Math.round(pct * 100)}%
        </span>
      </div>
      {label || sublabel ? (
        <div className="flex flex-col">
          {label ? <span className="text-footnote font-medium text-primary">{label}</span> : null}
          {sublabel ? <span className="text-caption text-secondary">{sublabel}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

export function VisualMeter({
  label,
  value,
  max,
  unit,
  detail,
  segments,
}: {
  readonly label: string
  readonly value?: number
  readonly max?: number
  readonly unit?: string
  readonly detail?: string
  readonly segments?: readonly { readonly label: string; readonly value: number; readonly color?: string }[]
}) {
  const items = segments && segments.length > 0 ? segments : [{ label, value: value ?? 0 }]
  const sum = items.reduce((acc, s) => acc + Math.max(0, s.value), 0)
  const denom = Math.max(max ?? sum, sum, 1)

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface-1/60 p-3">
      <div className="flex items-center justify-between gap-2 text-caption">
        <span className="font-medium text-primary">{label}</span>
        <span className="font-mono tabular-nums text-secondary">
          {sum.toLocaleString()}
          {max ? ` / ${max.toLocaleString()}` : ""}
          {unit ? ` ${unit}` : ""}
        </span>
      </div>
      <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-fill-control">
        {items.map((seg, idx) => {
          const widthPct = (Math.max(0, seg.value) / denom) * 100
          return (
            <motion.div
              key={`${seg.label}-${idx}`}
              style={{ backgroundColor: resolveChartColor(seg.color, idx) }}
              className="h-full first:rounded-l-full last:rounded-r-full"
              initial={false}
              animate={{ width: `${widthPct}%` }}
              transition={{ type: "spring", stiffness: 260, damping: 28 }}
            />
          )
        })}
      </div>
      {segments && segments.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-3xs text-secondary">
          {segments.map((seg, idx) => (
            <span key={`${seg.label}-${idx}`} className="inline-flex items-center gap-1.5">
              <span
                className="size-2 rounded-full"
                style={{ backgroundColor: resolveChartColor(seg.color, idx) }}
              />
              <span>{seg.label}</span>
              <span className="font-mono tabular-nums text-primary">
                {seg.value.toLocaleString()}
                {unit ? ` ${unit}` : ""}
              </span>
            </span>
          ))}
        </div>
      ) : detail ? (
        <div className="text-3xs text-muted">{detail}</div>
      ) : null}
    </div>
  )
}
