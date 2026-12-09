import { useNavigate } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { CalendarClock, ChevronDown, ChevronRight, Cloud, FastForward, ShieldCheck } from "lucide-react"
import { type FormEvent, type ReactElement, useEffect, useRef, useState } from "react"
import {
  Checkbox,
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Textarea,
  toast,
} from "~/components/ui"
import {
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
} from "~/pages/explore/explore-shared"
import { createChannel, sendMessage, useSessions } from "~/state/app-store"
import {
  type RoutineUpsertInput,
  type RoutineView,
  useRoutineUpsertMutation,
} from "~/state/queries"

export type ScheduleFrequency = "daily" | "weekdays" | "weekly" | "interval" | "delayed" | "cron"

export interface ScheduledTaskDraft {
  readonly id?: string
  readonly name: string
  readonly prompt: string
  readonly frequency: ScheduleFrequency
  readonly time: string
  readonly weekday?: string
  readonly intervalHours?: string
  readonly delaySeconds?: string
  readonly cronExpr?: string
  readonly rawSchedule?: string
  readonly rawScheduleType?: RoutineUpsertInput["scheduleType"]
  readonly quietIfUnchanged?: boolean
  readonly channelId?: string | null
  readonly checkScript?: string | null
  readonly enabled?: boolean
  readonly watchKind?: "script" | "url" | "mcp" | null
  readonly watchTarget?: string | null
  readonly autoDeleteOnMatch?: boolean
  readonly surfaceId?: string | null
}

export type ScheduledTaskFocusSection =
  | "name"
  | "instructions"
  | "trigger"
  | "permissions"
  | "advanced"

export interface ScheduledTaskModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly initialDraft?: ScheduledTaskDraft | null
  readonly initialFocus?: ScheduledTaskFocusSection
}

const FREQUENCY_OPTIONS = [
  { value: "daily", label: "Daily" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Weekly" },
  { value: "interval", label: "Every N hours" },
  { value: "delayed", label: "One-time delay" },
  { value: "cron", label: "Custom cron" },
] as const

const WEEKDAY_OPTIONS = [
  { value: "MO", label: "Monday" },
  { value: "TU", label: "Tuesday" },
  { value: "WE", label: "Wednesday" },
  { value: "TH", label: "Thursday" },
  { value: "FR", label: "Friday" },
  { value: "SA", label: "Saturday" },
  { value: "SU", label: "Sunday" },
] as const

const WEEKDAY_LABELS: Readonly<Record<string, string>> = {
  MO: "Monday",
  TU: "Tuesday",
  WE: "Wednesday",
  TH: "Thursday",
  FR: "Friday",
  SA: "Saturday",
  SU: "Sunday",
}

const WATCH_KIND_OPTIONS = [
  { value: "__none__", label: "None" },
  { value: "script", label: "Script" },
  { value: "url", label: "URL" },
  { value: "mcp", label: "MCP" },
] as const

export const DEFAULT_YUKI_SETUP_PROMPT =
  "Help me set up a new routine. Ask me a couple of quick clarifying questions about what it should do, how often it should run, and where to post results, then create it for me."

export function startYukiRoutineSetup(
  navigate: ReturnType<typeof useNavigate>,
  prompt: string,
  title = "New routine",
): string {
  const threadId = createChannel(title)
  void sendMessage(threadId, prompt)
  void navigate({ to: "/t/$id", params: { id: threadId } })
  return threadId
}

function formatClock12h(raw: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
  if (!match) return raw
  const hour24 = Number(match[1])
  const minute = match[2]
  if (!Number.isFinite(hour24)) return raw
  const period = hour24 >= 12 ? "PM" : "AM"
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
  return `${hour12}:${minute} ${period}`
}

export function formatScheduleSummary(scheduleType: string, schedule: string): string {
  if (scheduleType === "daily") return `Every day at ${formatClock12h(schedule)}`
  if (scheduleType === "interval") {
    const sec = Number(schedule)
    if (!Number.isFinite(sec) || sec <= 0) return `Every ${schedule}s`
    if (sec >= 3600) {
      const hrs = Number((sec / 3600).toFixed(2))
      return hrs === 1 ? "Every hour" : `Every ${hrs} hours`
    }
    if (sec >= 60) {
      const mins = Number((sec / 60).toFixed(1))
      return mins === 1 ? "Every minute" : `Every ${mins} minutes`
    }
    return `Every ${Math.round(sec)}s`
  }
  if (scheduleType === "delayed") {
    const sec = Number(schedule)
    if (!Number.isFinite(sec) || sec <= 0) return `Once (${schedule})`
    if (sec >= 3600) {
      const hrs = Number((sec / 3600).toFixed(2))
      return `Once in ${hrs}h`
    }
    if (sec >= 60) {
      const mins = Number((sec / 60).toFixed(1))
      return `Once in ${mins}m`
    }
    return `Once in ${Math.round(sec)}s`
  }
  if (scheduleType === "rrule") {
    const upper = schedule.toUpperCase()
    const hourMatch = /BYHOUR=(\d+)/.exec(upper)
    const minMatch = /BYMINUTE=(\d+)/.exec(upper)
    const timeStr = hourMatch
      ? formatClock12h(`${hourMatch[1]!.padStart(2, "0")}:${(minMatch?.[1] ?? "00").padStart(2, "0")}`)
      : ""
    if (upper.includes("BYDAY=MO,TU,WE,TH,FR")) {
      return timeStr ? `Weekdays at ${timeStr}` : "Weekdays"
    }
    const dayMatch = /BYDAY=([A-Z,]+)/.exec(upper)
    if (dayMatch) {
      const days = dayMatch[1]!.split(",")
      const dayLabel =
        days.length === 1 && WEEKDAY_LABELS[days[0]!]
          ? `Every ${WEEKDAY_LABELS[days[0]!]}`
          : `Weekly (${dayMatch[1]})`
      return timeStr ? `${dayLabel} at ${timeStr}` : dayLabel
    }
    return schedule
  }
  if (scheduleType === "cron") return `Cron · ${schedule}`
  return schedule
}

export function routineToDraft(routine: RoutineView): ScheduledTaskDraft {
  let frequency: ScheduleFrequency = "cron"
  let time = "08:00"
  let weekday = "MO"
  let intervalHours = "3"
  let delaySeconds = "300"
  let cronExpr = routine.schedule

  if (routine.scheduleType === "daily") {
    frequency = "daily"
    time = routine.schedule
  } else if (routine.scheduleType === "interval") {
    frequency = "interval"
    const sec = Number(routine.schedule)
    intervalHours =
      Number.isFinite(sec) && sec > 0 ? String(Number((sec / 3600).toFixed(4))) : "3"
  } else if (routine.scheduleType === "delayed") {
    frequency = "delayed"
    delaySeconds = routine.schedule
  } else if (routine.scheduleType === "rrule") {
    const upper = routine.schedule.toUpperCase()
    const h = /BYHOUR=(\d+)/.exec(upper)?.[1]
    const m = /BYMINUTE=(\d+)/.exec(upper)?.[1]
    if (h) time = `${h.padStart(2, "0")}:${(m ?? "00").padStart(2, "0")}`
    if (upper.includes("BYDAY=MO,TU,WE,TH,FR")) {
      frequency = "weekdays"
    } else {
      frequency = "weekly"
      const d = /BYDAY=([A-Z]{2})/.exec(upper)?.[1]
      if (d) weekday = d
    }
  } else {
    frequency = "cron"
    cronExpr = routine.schedule
  }

  return {
    id: routine.id,
    name: routine.name,
    prompt: routine.prompt,
    frequency,
    time,
    weekday,
    intervalHours,
    delaySeconds,
    cronExpr,
    rawSchedule: routine.schedule,
    rawScheduleType: routine.scheduleType,
    quietIfUnchanged: routine.quietIfUnchanged,
    channelId: routine.channelId ?? null,
    checkScript: routine.checkScript ?? null,
    enabled: routine.enabled,
    watchKind: routine.watchKind ?? null,
    watchTarget: routine.watchTarget ?? null,
    autoDeleteOnMatch: routine.autoDeleteOnMatch,
    surfaceId: routine.surfaceId ?? null,
  }
}

function parseClockTime(raw: string): { readonly hour: number; readonly minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
  if (!match) return { hour: 8, minute: 0 }
  const hour = Math.min(23, Math.max(0, Number(match[1])))
  const minute = Math.min(59, Math.max(0, Number(match[2])))
  return { hour, minute }
}

function buildScheduleSpec(
  frequency: ScheduleFrequency,
  time: string,
  weekday: string,
  intervalHours: string,
  delaySeconds: string,
  cronExpr: string,
): {
  readonly scheduleType: RoutineUpsertInput["scheduleType"]
  readonly schedule: string
} {
  const { hour, minute } = parseClockTime(time)
  const hh = String(hour).padStart(2, "0")
  const mm = String(minute).padStart(2, "0")

  switch (frequency) {
    case "daily":
      return { scheduleType: "daily", schedule: `${hh}:${mm}` }
    case "weekdays":
      return {
        scheduleType: "rrule",
        schedule: `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=${hour};BYMINUTE=${minute}`,
      }
    case "weekly":
      return {
        scheduleType: "rrule",
        schedule: `FREQ=WEEKLY;BYDAY=${weekday || "MO"};BYHOUR=${hour};BYMINUTE=${minute}`,
      }
    case "interval": {
      const hrs = Number(intervalHours)
      const secs = Number.isFinite(hrs) && hrs > 0 ? Math.max(10, Math.round(hrs * 3600)) : 10800
      return { scheduleType: "interval", schedule: String(secs) }
    }
    case "delayed": {
      const secs = Number(delaySeconds)
      const resolved = Number.isFinite(secs) && secs > 0 ? Math.max(1, Math.round(secs)) : 60
      return { scheduleType: "delayed", schedule: String(resolved) }
    }
    case "cron":
      return { scheduleType: "cron", schedule: cronExpr.trim() || "0 8 * * 1-5" }
  }
}

function parseWatchKind(value: string): "script" | "url" | "mcp" | null {
  if (value === "script" || value === "url" || value === "mcp") return value
  return null
}

export function ScheduledTaskModal({
  open,
  onOpenChange,
  initialDraft,
  initialFocus,
}: ScheduledTaskModalProps): ReactElement {
  const navigate = useNavigate()
  const sessions = useSessions()
  const upsertRoutine = useRoutineUpsertMutation()

  const [name, setName] = useState("")
  const [prompt, setPrompt] = useState("")
  const [frequency, setFrequency] = useState<ScheduleFrequency>("weekdays")
  const [time, setTime] = useState("08:00")
  const [weekday, setWeekday] = useState("MO")
  const [intervalHours, setIntervalHours] = useState("3")
  const [delaySeconds, setDelaySeconds] = useState("300")
  const [cronExpr, setCronExpr] = useState("0 8 * * 1-5")
  const [scheduleTouched, setScheduleTouched] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [quietIfUnchanged, setQuietIfUnchanged] = useState(false)
  const [channelId, setChannelId] = useState<string>("__main__")
  const [checkScript, setCheckScript] = useState("")
  const [watchKind, setWatchKind] = useState<string>("__none__")
  const [watchTarget, setWatchTarget] = useState("")
  const [autoDeleteOnMatch, setAutoDeleteOnMatch] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const wasOpenRef = useRef(false)
  const formRef = useRef<HTMLFormElement | null>(null)
  const triggerRef = useRef<HTMLDivElement | null>(null)
  const permissionsRef = useRef<HTMLButtonElement | null>(null)
  const advancedRef = useRef<HTMLButtonElement | null>(null)

  const isEditing = Boolean(initialDraft?.id)
  const isDirty =
    !isEditing ||
    name.trim() !== (initialDraft?.name ?? "").trim() ||
    prompt.trim() !== (initialDraft?.prompt ?? "").trim() ||
    scheduleTouched ||
    quietIfUnchanged !== (initialDraft?.quietIfUnchanged ?? true) ||
    channelId !== (initialDraft?.channelId ?? "__main__") ||
    checkScript.trim() !== (initialDraft?.checkScript ?? "").trim() ||
    watchKind !== (initialDraft?.watchKind ?? "__none__") ||
    watchTarget.trim() !== (initialDraft?.watchTarget ?? "").trim() ||
    autoDeleteOnMatch !== (initialDraft?.autoDeleteOnMatch ?? false)

  useEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = open
    if (!open || wasOpen) return
    setName(initialDraft?.name ?? "")
    setPrompt(initialDraft?.prompt ?? "")
    setFrequency(initialDraft?.frequency ?? "weekdays")
    setTime(initialDraft?.time ?? "08:00")
    setWeekday(initialDraft?.weekday ?? "MO")
    setIntervalHours(initialDraft?.intervalHours ?? "3")
    setDelaySeconds(initialDraft?.delaySeconds ?? "300")
    setCronExpr(initialDraft?.cronExpr ?? "0 8 * * 1-5")
    setScheduleTouched(false)
    setQuietIfUnchanged(Boolean(initialDraft?.quietIfUnchanged))
    setChannelId(initialDraft?.channelId ?? "__main__")
    setCheckScript(initialDraft?.checkScript ?? "")
    setWatchKind(initialDraft?.watchKind ?? "__none__")
    setWatchTarget(initialDraft?.watchTarget ?? "")
    setAutoDeleteOnMatch(Boolean(initialDraft?.autoDeleteOnMatch))
    setAdvancedOpen(
      initialFocus === "advanced" ||
        Boolean(
          initialDraft?.quietIfUnchanged ||
            initialDraft?.channelId ||
            initialDraft?.checkScript ||
            initialDraft?.watchKind,
        ),
    )
    setErrorMessage(null)

    if (!initialFocus) return
    const rafId = window.requestAnimationFrame(() => {
      if (initialFocus === "name") {
        formRef.current?.querySelector<HTMLInputElement>("#routine-name")?.focus()
      } else if (initialFocus === "instructions") {
        const el = formRef.current?.querySelector<HTMLTextAreaElement>("#routine-prompt")
        if (el) {
          el.focus()
          el.setSelectionRange(el.value.length, el.value.length)
        }
      } else if (initialFocus === "trigger") {
        triggerRef.current?.scrollIntoView({ block: "nearest" })
        triggerRef.current?.querySelector<HTMLElement>("button")?.focus()
      } else if (initialFocus === "permissions") {
        permissionsRef.current?.focus()
      } else if (initialFocus === "advanced") {
        advancedRef.current?.scrollIntoView({ block: "nearest" })
      }
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [open, initialDraft, initialFocus])

  const channelOptions = [
    { value: "__main__", label: "Main Yuki chat" },
    ...sessions
      .filter((s) => s.id !== MAIN_THREAD_ID)
      .slice(0, 30)
      .map((s) => ({
        value: s.id,
        label: s.title || s.plainTitle || s.id,
      })),
  ]

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)

    if (!name.trim()) {
      setErrorMessage("Enter a name for this routine.")
      return
    }
    if (!prompt.trim()) {
      setErrorMessage("Enter instructions for what Yuki should do.")
      return
    }

    const spec =
      !scheduleTouched && initialDraft?.rawSchedule && initialDraft?.rawScheduleType
        ? {
            scheduleType: initialDraft.rawScheduleType,
            schedule: initialDraft.rawSchedule,
          }
        : buildScheduleSpec(frequency, time, weekday, intervalHours, delaySeconds, cronExpr)

    const resolvedWatchKind = parseWatchKind(watchKind)
    const resolvedWatchTarget = resolvedWatchKind && watchTarget.trim() ? watchTarget.trim() : null

    try {
      await upsertRoutine.mutateAsync({
        routine: {
          ...(initialDraft?.id ? { id: initialDraft.id } : {}),
          name: name.trim(),
          prompt: prompt.trim(),
          schedule: spec.schedule,
          scheduleType: spec.scheduleType,
          checkScript: checkScript.trim() ? checkScript.trim() : null,
          quietIfUnchanged,
          enabled: initialDraft?.enabled ?? true,
          channelId: channelId === "__main__" ? null : channelId,
          watchKind: resolvedWatchKind,
          watchTarget: resolvedWatchTarget,
          autoDeleteOnMatch,
          surfaceId: initialDraft?.surfaceId ?? null,
        },
      })
      toast.success(isEditing ? `Updated "${name.trim()}"` : `Created "${name.trim()}"`)
      onOpenChange(false)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save routine.")
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-[671px]">
        <DialogHeader>
          <DialogTitle className="font-title font-normal text-title text-primary">
            {isEditing ? "Edit routine" : "New routine"}
          </DialogTitle>
          {!isEditing ? (
            <button
              type="button"
              onClick={() => {
                onOpenChange(false)
                startYukiRoutineSetup(navigate, DEFAULT_YUKI_SETUP_PROMPT, "New routine")
              }}
              className="mt-1 inline-block w-fit cursor-pointer text-footnote text-secondary underline underline-offset-2 transition-colors duration-fast ease-out hover:text-primary"
            >
              Set up with Yuki instead
            </button>
          ) : null}
        </DialogHeader>

        <form
          ref={formRef}
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => void handleSubmit(e)}
        >
          <DialogPanel className="space-y-4">
            <div>
              <label className="mb-2 block text-body text-primary" htmlFor="routine-name">
                Name
              </label>
              <Input
                id="routine-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Daily briefing"
                className="text-base pointer-fine:text-body"
              />
            </div>

            <div>
              <label className="mb-2 block text-body text-primary" htmlFor="routine-prompt">
                Instructions
              </label>
              <Textarea
                id="routine-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Give instructions for how you want this routine to run…"
                rows={5}
                className="min-h-[126px] text-base pointer-fine:text-body"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <Popover>
                <PopoverTrigger
                  ref={permissionsRef}
                  type="button"
                  aria-label="Routine permissions: Auto"
                  className="inline-flex h-8 -ml-2 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-footnote text-primary transition-colors duration-fast ease-out hover:bg-fill-ghost-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fill-accent"
                >
                  <FastForward className="size-3.5 text-secondary" />
                  <span>Auto</span>
                  <ChevronDown className="size-3.5 text-muted" />
                </PopoverTrigger>
                <PopoverContent align="start" width="md" padding="default">
                  <div className="space-y-2.5">
                    <div className="flex items-start gap-2.5">
                      <FastForward className="mt-0.5 size-4 shrink-0 text-secondary" />
                      <div className="min-w-0">
                        <div className="text-footnote font-medium text-primary">
                          Auto — Runs without asking
                        </div>
                        <p className="mt-1 mb-0 text-caption text-secondary">
                          Yuki executes scheduled routines in the background and uses enabled
                          connectors without pausing for per-step approval.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2 rounded-lg bg-surface-card p-2.5 text-caption text-secondary">
                      <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-muted" />
                      <span>
                        Safe use: keep instructions specific, add a watch pre-check when polling
                        external sources, and review run logs regularly. Tools that always require
                        approval may pause or be skipped.
                      </span>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>

              <Popover>
                <PopoverTrigger
                  type="button"
                  aria-label="Routine model: Default model"
                  className="inline-flex h-8 -mr-2 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-footnote text-secondary transition-colors duration-fast ease-out hover:bg-fill-ghost-hover hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fill-accent"
                >
                  <span>Default model</span>
                  <ChevronDown className="size-3.5 text-muted" />
                </PopoverTrigger>
                <PopoverContent align="end" width="sm" padding="compact">
                  <div className="text-caption text-secondary">
                    Runs with your workspace default model. Change it anytime in Settings.
                  </div>
                </PopoverContent>
              </Popover>
            </div>

            <div className="rounded-[12px] bg-surface-card px-3.5 py-2.5 text-footnote text-secondary">
              For this routine, Yuki will work and use connectors without pausing for approval,
              though a tool that always needs approval can pause the routine or be unavailable.{" "}
              <button
                type="button"
                onClick={() => permissionsRef.current?.click()}
                className="cursor-pointer text-primary underline underline-offset-2 hover:opacity-80"
              >
                See safe use tips
              </button>
            </div>

            <div ref={triggerRef} className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="mr-1.5 text-body text-primary">Trigger</span>
              <span className="inline-flex h-[28px] items-center gap-1.5 rounded-[7px] bg-fill-ghost-selected px-2.5 text-footnote text-primary">
                <CalendarClock className="size-3.5" />
                <span>Schedule</span>
              </span>

              <div className="w-[140px]">
                <Select
                  value={frequency}
                  onValueChange={(v) => {
                    setFrequency(v as ScheduleFrequency)
                    setScheduleTouched(true)
                  }}
                  options={[...FREQUENCY_OPTIONS]}
                  label="Schedule frequency"
                />
              </div>

              {frequency === "weekly" ? (
                <div className="w-[126px]">
                  <Select
                    value={weekday}
                    onValueChange={(v) => {
                      setWeekday(v)
                      setScheduleTouched(true)
                    }}
                    options={[...WEEKDAY_OPTIONS]}
                    label="Day of week"
                  />
                </div>
              ) : null}

              {frequency === "daily" || frequency === "weekdays" || frequency === "weekly" ? (
                <Input
                  type="time"
                  value={time}
                  onChange={(e) => {
                    setTime(e.target.value)
                    setScheduleTouched(true)
                  }}
                  aria-label="Run time"
                  className="w-[124px] text-base pointer-fine:text-body"
                />
              ) : null}

              {frequency === "interval" ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min="0.01"
                    step="any"
                    value={intervalHours}
                    onChange={(e) => {
                      setIntervalHours(e.target.value)
                      setScheduleTouched(true)
                    }}
                    aria-label="Interval hours"
                    className="w-[84px] text-base pointer-fine:text-body"
                  />
                  <span className="text-footnote text-secondary">hours</span>
                </div>
              ) : null}

              {frequency === "delayed" ? (
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    min="1"
                    step="1"
                    value={delaySeconds}
                    onChange={(e) => {
                      setDelaySeconds(e.target.value)
                      setScheduleTouched(true)
                    }}
                    aria-label="Delay seconds"
                    className="w-[96px] text-base pointer-fine:text-body"
                  />
                  <span className="text-footnote text-secondary">seconds</span>
                </div>
              ) : null}

              {frequency === "cron" ? (
                <Input
                  value={cronExpr}
                  onChange={(e) => {
                    setCronExpr(e.target.value)
                    setScheduleTouched(true)
                  }}
                  placeholder="0 8 * * 1-5"
                  aria-label="Cron expression"
                  className="w-[168px] font-mono text-base pointer-fine:text-body"
                />
              ) : null}
            </div>

            <div className="border-t border-hairline pt-3">
              <button
                ref={advancedRef}
                type="button"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((v) => !v)}
                className="inline-flex cursor-pointer items-center gap-1.5 text-footnote text-secondary transition-colors duration-fast ease-out hover:text-primary"
              >
                <span>{advancedOpen ? "Hide advanced settings" : "Show all"}</span>
                {advancedOpen ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
              </button>

              {advancedOpen ? (
                <div className="mt-3 space-y-3 rounded-[12px] bg-surface-card p-3.5">
                  <label className="flex cursor-pointer items-center gap-2.5 text-footnote text-primary">
                    <Checkbox
                      checked={quietIfUnchanged}
                      onCheckedChange={(checked) => setQuietIfUnchanged(Boolean(checked))}
                    />
                    <span>Quiet if unchanged (skip notification when nothing new happened)</span>
                  </label>

                  <div>
                    <label className="mb-1 block text-caption text-secondary">
                      Deliver results to channel
                    </label>
                    <Select
                      value={channelId}
                      onValueChange={setChannelId}
                      options={channelOptions}
                      label="Target channel"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                    <div>
                      <label className="mb-1 block text-caption text-secondary">
                        Watch pre-check
                      </label>
                      <Select
                        value={watchKind}
                        onValueChange={setWatchKind}
                        options={[...WATCH_KIND_OPTIONS]}
                        label="Watch kind"
                      />
                    </div>
                    {watchKind !== "__none__" ? (
                      <div>
                        <label
                          className="mb-1 block text-caption text-secondary"
                          htmlFor="routine-watch-target"
                        >
                          Watch target
                        </label>
                        <Input
                          id="routine-watch-target"
                          value={watchTarget}
                          onChange={(e) => setWatchTarget(e.target.value)}
                          placeholder={
                            watchKind === "url"
                              ? "https://example.com/status"
                              : watchKind === "mcp"
                                ? "server.toolName"
                                : "Command or script target"
                          }
                          className="text-base pointer-fine:text-body"
                        />
                      </div>
                    ) : null}
                  </div>

                  {watchKind !== "__none__" ? (
                    <label className="flex cursor-pointer items-center gap-2.5 text-footnote text-primary">
                      <Checkbox
                        checked={autoDeleteOnMatch}
                        onCheckedChange={(checked) => setAutoDeleteOnMatch(Boolean(checked))}
                      />
                      <span>Auto-delete routine after first match</span>
                    </label>
                  ) : null}

                  <div>
                    <label
                      className="mb-1 block text-caption text-secondary"
                      htmlFor="routine-check-script"
                    >
                      Optional pre-check script
                    </label>
                    <Textarea
                      id="routine-check-script"
                      value={checkScript}
                      onChange={(e) => setCheckScript(e.target.value)}
                      placeholder="Optional command or condition before running instructions"
                      rows={2}
                      className="font-mono text-base pointer-fine:text-body"
                    />
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex items-start gap-2.5 pt-1 text-footnote text-secondary">
              <Cloud className="mt-0.5 size-4 shrink-0 text-muted" />
              <span>Yuki runs this in the cloud even when your browser is closed.</span>
            </div>

            {errorMessage ? (
              <div className="rounded-[8px] bg-danger px-3 py-2 text-footnote text-danger">
                {errorMessage}
              </div>
            ) : null}
          </DialogPanel>

          <DialogFooter>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={upsertRoutine.isPending || (isEditing && !isDirty)}
              className={PRIMARY_PILL_BUTTON_CLASS}
            >
              {upsertRoutine.isPending
                ? "Saving…"
                : isEditing
                  ? "Save changes"
                  : "Create"}
            </button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  )
}
