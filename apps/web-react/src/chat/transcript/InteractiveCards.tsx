import { useEffect, useId, useMemo, useState, type FormEvent } from "react"
import {
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Send,
  ShieldAlert,
  X,
} from "lucide-react"
import { tockTimelineInput } from "@tock/client/tock/turnItems"
import { rpc } from "~/lib/rpc"
import { cn } from "~/lib/utils"
import {
  answerAsk,
  useThreadCommitted,
  useThreadDock,
  type PendingApproval,
  type PendingQuestion,
} from "~/state/app-store"
import type { PendingSecretRequest } from "./types"

export interface InteractiveCardsProps {
  readonly sessionId: string
  readonly pendingSecrets?: readonly PendingSecretRequest[]
  readonly onContentChange?: () => void
  readonly className?: string
}

function safeOriginUrl(raw?: string): string | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

function QuestionCard({
  sessionId,
  question,
  dismissible = true,
}: {
  readonly sessionId: string
  readonly question: PendingQuestion
  readonly dismissible?: boolean
}) {
  const [freeform, setFreeform] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()

  const submitAnswer = async (value: string) => {
    const trimmed = value.trim()
    if (!trimmed || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await answerAsk(sessionId, trimmed)
      setFreeform("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send answer. Try again.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submitAnswer(freeform)
  }

  return (
    <div
      role="region"
      aria-label="Agent question"
      className="tk-viz-in flex flex-col gap-3 rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-muted text-accent">
            <HelpCircle className="size-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-caption font-medium text-secondary">Needs your input</div>
            <p className="mt-0.5 text-body font-medium text-primary break-words">
              {question.question}
            </p>
          </div>
        </div>

        {dismissible && (
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitAnswer("Skipped")}
            aria-label="Skip question"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-snap hover:bg-fill-ghost-hover hover:text-primary disabled:opacity-disabled"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {question.options && question.options.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {question.options.map((option) => (
            <button
              key={option}
              type="button"
              disabled={submitting}
              onClick={() => void submitAnswer(option)}
              className={cn(
                "rounded-full border border-line bg-fill-control px-3 py-1.5 text-footnote font-medium text-primary",
                "transition-colors duration-snap ease-out hover:bg-fill-control-hover active:scale-[0.98] disabled:opacity-disabled",
              )}
            >
              {option}
            </button>
          ))}
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          Your answer
        </label>
        <input
          id={inputId}
          type="text"
          value={freeform}
          disabled={submitting}
          onChange={(event) => setFreeform(event.target.value)}
          placeholder="Type a custom reply…"
          className={cn(
            "h-control-lg min-w-0 flex-1 rounded-lg bg-fill-field px-3 text-body text-primary placeholder:text-muted",
            "shadow-field-ring transition-shadow duration-snap focus:shadow-focus focus:outline-none disabled:opacity-disabled",
          )}
        />
        <button
          type="submit"
          disabled={submitting || !freeform.trim()}
          className={cn(
            "inline-flex h-control-lg shrink-0 items-center gap-1.5 rounded-lg bg-fill-primary px-3 text-footnote font-medium text-on-primary",
            "transition-colors duration-snap hover:bg-fill-primary-hover disabled:opacity-disabled",
          )}
        >
          <Send className="size-3.5" />
          <span>Send</span>
        </button>
      </form>

      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  )
}

function ApprovalCard({
  sessionId,
  approval,
}: {
  readonly sessionId: string
  readonly approval: PendingApproval
}) {
  const [submitting, setSubmitting] = useState<"approve" | "deny" | null>(null)
  const [error, setError] = useState<string | null>(null)

  const decide = async (decision: "Approve" | "Deny") => {
    if (submitting !== null) return
    setSubmitting(decision === "Approve" ? "approve" : "deny")
    setError(null)
    try {
      await answerAsk(sessionId, decision)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send decision. Try again.")
      setSubmitting(null)
    }
  }

  return (
    <div
      role="region"
      aria-label="Approval required"
      className="tk-viz-in flex flex-col gap-3 rounded-card border border-warning bg-surface-panel p-4 shadow-panel-sm"
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-warning text-warning">
          <ShieldAlert className="size-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-caption font-medium text-warning">Approval required</div>
          <p className="mt-0.5 text-body font-medium text-primary break-words">{approval.title}</p>
          {approval.detail && (
            <p className="mt-1 text-footnote text-secondary break-words">{approval.detail}</p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={submitting !== null}
          onClick={() => void decide("Deny")}
          className={cn(
            "inline-flex h-control-lg items-center gap-1.5 rounded-lg border border-line bg-fill-control px-3.5 text-footnote font-medium text-primary",
            "transition-colors duration-snap hover:bg-fill-control-hover disabled:opacity-disabled",
          )}
        >
          <X className="size-3.5" />
          <span>{submitting === "deny" ? "Denying…" : "Deny"}</span>
        </button>

        <button
          type="button"
          disabled={submitting !== null}
          onClick={() => void decide("Approve")}
          className={cn(
            "inline-flex h-control-lg items-center gap-1.5 rounded-lg bg-fill-primary px-3.5 text-footnote font-medium text-on-primary",
            "transition-colors duration-snap hover:bg-fill-primary-hover disabled:opacity-disabled",
          )}
        >
          <Check className="size-3.5" />
          <span>{submitting === "approve" ? "Approving…" : "Approve"}</span>
        </button>
      </div>

      {error && <p className="text-caption text-danger">{error}</p>}
    </div>
  )
}

function SecretCard({
  sessionId,
  secret,
}: {
  readonly sessionId: string
  readonly secret: PendingSecretRequest
}) {
  const [value, setValue] = useState("")
  const [revealed, setRevealed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()
  const safeUrl = safeOriginUrl(secret.url)

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    const typed = value
    if (submitting || !typed.trim()) return
    setSubmitting(true)
    setError(null)
    // Clear the password field immediately so browsers do not offer to save a login.
    setValue("")
    try {
      await rpc.call("vault.set", {
        name: secret.placeholder ?? secret.label,
        value: typed,
        description: secret.reason,
        scopes: "",
        origin: safeUrl ?? "",
      })
      await answerAsk(sessionId, "stored")
    } catch {
      setValue(typed)
      setError("Couldn’t save secret. Try again.")
    } finally {
      setSubmitting(false)
    }
  }

  const handleDecline = async () => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await answerAsk(sessionId, "declined")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not decline request.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      autoComplete="off"
      onSubmit={(event) => void handleSave(event)}
      className="tk-viz-in flex flex-col gap-3 rounded-card border border-line bg-surface-panel p-4 shadow-panel-sm"
    >
      <div className="flex items-start gap-2.5">
        <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-fill-control text-secondary">
          <KeyRound className="size-3.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={inputId} className="font-mono text-body font-medium text-primary break-all">
              {secret.label}
            </label>
            {safeUrl && (
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-caption text-accent hover:underline"
              >
                <span>Open setup</span>
                <ExternalLink className="size-3" />
              </a>
            )}
          </div>
          {secret.reason && (
            <p className="mt-0.5 text-footnote text-secondary break-words">{secret.reason}</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <input
            id={inputId}
            type={revealed ? "text" : "password"}
            value={value}
            disabled={submitting}
            onChange={(event) => setValue(event.target.value)}
            placeholder={secret.placeholder ? `Enter ${secret.placeholder}` : "Paste secret value…"}
            autoComplete="new-password"
            spellCheck={false}
            className={cn(
              "h-control-lg w-full rounded-lg bg-fill-field pr-9 pl-3 font-mono text-body text-primary placeholder:font-sans placeholder:text-muted",
              "shadow-field-ring transition-shadow duration-snap focus:shadow-focus focus:outline-none disabled:opacity-disabled",
            )}
          />
          <button
            type="button"
            onClick={() => setRevealed((prev) => !prev)}
            aria-label={revealed ? "Hide secret" : "Show secret"}
            className="absolute right-1.5 inline-flex size-6 items-center justify-center rounded-md text-muted transition-colors duration-snap hover:bg-fill-ghost-hover hover:text-primary"
          >
            {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
          </button>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleDecline()}
          className="inline-flex h-control-lg shrink-0 items-center rounded-lg border border-line bg-fill-control px-3 text-footnote font-medium text-secondary transition-colors duration-snap hover:bg-fill-control-hover hover:text-primary disabled:opacity-disabled"
        >
          Decline
        </button>

        <button
          type="submit"
          disabled={submitting || !value.trim()}
          className="inline-flex h-control-lg shrink-0 items-center rounded-lg bg-fill-primary px-3.5 text-footnote font-medium text-on-primary transition-colors duration-snap hover:bg-fill-primary-hover disabled:opacity-disabled"
        >
          {submitting ? "Saving…" : "Save"}
        </button>
      </div>

      {error && <p className="text-caption text-danger">{error}</p>}
    </form>
  )
}

export function InteractiveCards({
  sessionId,
  pendingSecrets: externalSecrets,
  onContentChange,
  className,
}: InteractiveCardsProps) {
  const dock = useThreadDock(sessionId)
  const committed = useThreadCommitted(sessionId)

  // Extract any unresolved ask_owner / request_feedback / request_secret waiting in committed entries.
  const derived = useMemo(() => {
    if (committed.entries.length === 0) {
      return {
        questions: [] as PendingQuestion[],
        approvals: [] as PendingApproval[],
        secrets: [] as PendingSecretRequest[],
      }
    }
    const projected = tockTimelineInput({
      threadId: sessionId,
      entries: committed.entries,
      live: null,
      steps: committed.steps,
      placed: committed.placed,
      parting: null,
      now: 0,
    })

    const questions: PendingQuestion[] = projected.pendingQuestions.map((q) => {
      const first = q.questions[0]
      return {
        sessionId,
        toolCallId: q.requestId,
        question: first?.question ?? "Question",
        options: first?.options.map((opt) => opt.label),
      }
    })

    const approvals: PendingApproval[] = projected.pendingApprovals.map((a) => ({
      sessionId,
      toolCallId: String(a.requestId),
      title: a.detail ?? "Approval required",
      detail: a.reason,
    }))

    const secrets: PendingSecretRequest[] = []
    for (const projectedItem of projected.visibleTurnItems) {
      const item = projectedItem.item
      if (item.type === "secret_request" && item.secretStatus === "pending") {
        secrets.push({
          id: String(item.id),
          label: item.label,
          reason: item.reason,
          placeholder: item.placeholder,
          url: item.url,
        })
      }
    }

    return { questions, approvals, secrets }
  }, [committed.entries, committed.placed, committed.steps, sessionId])

  const questions = useMemo(() => {
    const out: PendingQuestion[] = []
    const seen = new Set<string>()
    if (dock.question) {
      seen.add(dock.question.toolCallId)
      out.push(dock.question)
    }
    for (const q of derived.questions) {
      if (!seen.has(q.toolCallId)) {
        seen.add(q.toolCallId)
        out.push(q)
      }
    }
    return out
  }, [dock.question, derived.questions])

  const approvals = useMemo(() => {
    const out: PendingApproval[] = []
    const seen = new Set<string>()
    if (dock.approval) {
      seen.add(dock.approval.toolCallId)
      out.push(dock.approval)
    }
    for (const a of derived.approvals) {
      if (!seen.has(a.toolCallId)) {
        seen.add(a.toolCallId)
        out.push(a)
      }
    }
    return out
  }, [dock.approval, derived.approvals])

  const secrets = useMemo(() => {
    const out: PendingSecretRequest[] = []
    const seen = new Set<string>()
    for (const s of [...(externalSecrets ?? []), ...derived.secrets]) {
      if (!seen.has(s.id)) {
        seen.add(s.id)
        out.push(s)
      }
    }
    return out
  }, [derived.secrets, externalSecrets])

  const totalCount = questions.length + approvals.length + secrets.length

  useEffect(() => {
    if (totalCount > 0) {
      onContentChange?.()
    }
  }, [onContentChange, totalCount])

  if (totalCount === 0) return null

  return (
    <div className={cn("mt-2 mb-3 flex w-full max-w-[min(100%,44rem)] flex-col gap-2.5", className)}>
      {approvals.map((approval) => (
        <ApprovalCard key={approval.toolCallId} sessionId={sessionId} approval={approval} />
      ))}
      {questions.map((question) => (
        <QuestionCard key={question.toolCallId} sessionId={sessionId} question={question} />
      ))}
      {secrets.map((secret) => (
        <SecretCard key={secret.id} sessionId={sessionId} secret={secret} />
      ))}
    </div>
  )
}
