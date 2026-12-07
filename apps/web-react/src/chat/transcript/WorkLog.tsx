import { useEffect, useState } from "react"
import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Square,
  Wrench,
} from "lucide-react"
import { cn } from "~/lib/utils"
import type { WorkStep } from "./types"

export interface WorkLogProps {
  readonly steps: readonly WorkStep[]
  readonly defaultExpanded?: boolean
  readonly className?: string
}

const MAX_PREVIEW_CHARS = 4000

function formatInputPreview(input: unknown): string | null {
  if (input === undefined || input === null) return null
  if (typeof input === "string") {
    const trimmed = input.trim()
    return trimmed ? trimmed : null
  }
  if (typeof input === "object" && Object.keys(input).length === 0) return null
  try {
    return JSON.stringify(input, null, 2)
  } catch {
    return String(input)
  }
}

function truncatePreview(text: string): string {
  if (text.length <= MAX_PREVIEW_CHARS) return text
  return `${text.slice(0, MAX_PREVIEW_CHARS)}\n… (${text.length - MAX_PREVIEW_CHARS} more characters)`
}

function StepIcon({ step }: { readonly step: WorkStep }) {
  if (step.status === "running" || step.status === "waiting") {
    return <Loader2 className="size-3.5 shrink-0 animate-spin text-secondary" />
  }
  if (step.status === "failed") {
    return <AlertCircle className="size-3.5 shrink-0 text-danger" />
  }
  if (step.status === "cancelled") {
    return <Square className="size-3 shrink-0 text-muted" />
  }
  if (step.kind === "thinking") {
    return <Brain className="size-3.5 shrink-0 text-secondary" />
  }
  return <Wrench className="size-3.5 shrink-0 text-secondary" />
}

function formatDuration(startedAt?: number, endedAt?: number): string | null {
  if (!startedAt || !endedAt || endedAt < startedAt) return null
  const ms = endedAt - startedAt
  if (ms < 1000) return `${ms}ms`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(1)}s`
  const min = Math.floor(sec / 60)
  const rem = Math.round(sec % 60)
  return `${min}m ${rem}s`
}

function CopyTextButton({ text }: { readonly text: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1400)
    return () => clearTimeout(timer)
  }, [copied])

  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => undefined)
      }}
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-2xs text-muted transition-colors duration-snap hover:bg-fill-ghost-hover hover:text-primary"
      aria-label={copied ? "Copied" : "Copy output"}
    >
      {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  )
}

export function WorkLog({ steps, defaultExpanded = false, className }: WorkLogProps) {
  const [expandedStepId, setExpandedStepId] = useState<string | null>(() =>
    defaultExpanded && steps.length > 0 ? steps[steps.length - 1]!.id : null,
  )

  if (steps.length === 0) return null

  const expandedStep = expandedStepId ? steps.find((step) => step.id === expandedStepId) ?? null : null
  const inputPreview = expandedStep ? formatInputPreview(expandedStep.input) : null
  const outputPreview = expandedStep?.output?.trim() ? expandedStep.output : null

  return (
    <div className={cn("mb-2.5 flex w-full max-w-[min(100%,44rem)] flex-col gap-1.5", className)}>
      <div className="tk-chips">
        {steps.map((step) => {
          const isRunning = step.status === "running" || step.status === "waiting"
          const isOpen = expandedStepId === step.id
          const hasDetails = Boolean(
            (step.output && step.output.trim().length > 0) || formatInputPreview(step.input) !== null,
          )
          const duration = formatDuration(step.startedAt, step.endedAt)

          return (
            <button
              key={step.id}
              type="button"
              onClick={() => {
                if (!hasDetails) return
                setExpandedStepId((prev) => (prev === step.id ? null : step.id))
              }}
              aria-expanded={hasDetails ? isOpen : undefined}
              className={cn(
                "tk-chip",
                !hasDetails && "cursor-default",
                isOpen && "bg-fill-control-hover ring-1 ring-strong",
                step.status === "failed" && "text-danger",
              )}
            >
              <StepIcon step={step} />
              <span className={cn("truncate", isRunning && "tk-shim")}>{step.title}</span>
              {duration && !isRunning && <span className="shrink-0 text-2xs text-muted">{duration}</span>}
              {hasDetails &&
                (isOpen ? (
                  <ChevronDown className="size-3 shrink-0 text-muted" />
                ) : (
                  <ChevronRight className="size-3 shrink-0 text-muted" />
                ))}
            </button>
          )
        })}
      </div>

      {expandedStep && (inputPreview || outputPreview) && (
        <div className="tk-viz-in flex flex-col gap-2 rounded-xl border border-line bg-surface-1 p-3 text-footnote">
          <div className="flex items-center justify-between gap-2 border-b border-hairline pb-1.5">
            <div className="flex min-w-0 items-center gap-1.5 text-caption font-medium text-secondary">
              <StepIcon step={expandedStep} />
              <span className="truncate">{expandedStep.title}</span>
              {expandedStep.toolName && (
                <span className="rounded-chip bg-fill-control px-1.5 py-0.5 font-mono text-3xs text-muted">
                  {expandedStep.toolName}
                </span>
              )}
            </div>
            <CopyTextButton text={[inputPreview, outputPreview].filter(Boolean).join("\n\n")} />
          </div>

          {expandedStep.kind === "thinking" && outputPreview ? (
            <div className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-footnote text-secondary tk-scroll">
              {truncatePreview(outputPreview)}
            </div>
          ) : (
            <>
              {inputPreview && (
                <div className="flex flex-col gap-1">
                  <span className="text-3xs font-medium uppercase text-muted">Arguments</span>
                  <pre className="max-h-48 overflow-auto rounded-lg bg-code p-2.5 font-mono text-caption text-secondary tk-scroll">
                    {truncatePreview(inputPreview)}
                  </pre>
                </div>
              )}
              {outputPreview && (
                <div className="flex flex-col gap-1">
                  <span className="text-3xs font-medium uppercase text-muted">Output</span>
                  <pre className="max-h-60 overflow-auto rounded-lg bg-code p-2.5 font-mono text-caption text-primary tk-scroll">
                    {truncatePreview(outputPreview)}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
