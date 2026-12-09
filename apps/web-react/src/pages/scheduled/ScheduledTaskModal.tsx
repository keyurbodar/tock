import { useNavigate } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { CalendarClock, ChevronDown, ChevronRight, Cloud } from "lucide-react"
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
  Select,
  Textarea,
  toast,
} from "~/components/ui"
import {
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
} from "~/pages/explore/explore-shared"
import { sendMessage, useSessions } from "~/state/app-store"
import { type RoutineUpsertInput, useRoutineUpsertMutation } from "~/state/queries"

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

export interface ScheduledTaskModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly initialDraft?: ScheduledTaskDraft | null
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

export function ScheduledTaskModal({
  open,
  onOpenChange,
  initialDraft,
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
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const wasOpenRef = useRef(false)

  const isEditing = Boolean(initialDraft?.id)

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
    setAdvancedOpen(
      Boolean(initialDraft?.quietIfUnchanged || initialDraft?.channelId || initialDraft?.checkScript),
    )
    setErrorMessage(null)
  }, [open, initialDraft])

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
      setErrorMessage("Enter a name for this scheduled task.")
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
          ...(initialDraft?.watchKind !== undefined ? { watchKind: initialDraft.watchKind } : {}),
          ...(initialDraft?.watchTarget !== undefined
            ? { watchTarget: initialDraft.watchTarget }
            : {}),
          ...(initialDraft?.autoDeleteOnMatch !== undefined
            ? { autoDeleteOnMatch: initialDraft.autoDeleteOnMatch }
            : {}),
          ...(initialDraft?.surfaceId !== undefined ? { surfaceId: initialDraft.surfaceId } : {}),
        },
      })
      toast.success(isEditing ? `Updated "${name.trim()}"` : `Created "${name.trim()}"`)
      onOpenChange(false)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save scheduled task.")
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-[671px]">
        <DialogHeader>
          <DialogTitle className="font-title font-normal text-title">
            {isEditing ? "Edit scheduled task" : "New scheduled task"}
          </DialogTitle>
          {!isEditing ? (
            <button
              type="button"
              onClick={() => {
                onOpenChange(false)
                void navigate({ to: "/" })
                void sendMessage(MAIN_THREAD_ID, "Help me set up a new scheduled task.")
              }}
              className="mt-1 inline-block w-fit cursor-pointer text-footnote text-secondary underline underline-offset-2 hover:text-primary"
            >
              Set up with Yuki instead
            </button>
          ) : null}
        </DialogHeader>

        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => void handleSubmit(e)}>
          <DialogPanel className="space-y-4">
            <div>
              <label className="mb-2 block text-body text-primary" htmlFor="sched-name">
                Name
              </label>
              <Input
                id="sched-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Daily briefing"
                className="text-base pointer-fine:text-body"
              />
            </div>

            <div>
              <label className="mb-2 block text-body text-primary" htmlFor="sched-prompt">
                Instructions
              </label>
              <Textarea
                id="sched-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe what Yuki should check, summarize, or deliver on each run…"
                rows={5}
                className="min-h-[126px] text-base pointer-fine:text-body"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="mr-2 text-body text-primary">Trigger</span>
              <span className="inline-flex h-[26px] items-center gap-1.5 rounded-[7px] bg-fill-ghost-selected px-2.5 text-body text-primary">
                <CalendarClock className="size-[15px]" />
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

            <div className="rounded-[14px] px-4 py-3 text-body text-secondary shadow-card-ring">
              Yuki will run these instructions with your enabled connectors and skills and post
              the result to your chosen chat.
            </div>

            <div>
              <button
                type="button"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((v) => !v)}
                className="flex cursor-pointer items-center gap-1.5 text-body text-primary"
              >
                {advancedOpen ? (
                  <ChevronDown className="size-[15px] text-secondary" />
                ) : (
                  <ChevronRight className="size-[15px] text-secondary" />
                )}
                <span>Advanced</span>
              </button>

              {advancedOpen ? (
                <div className="mt-3 space-y-3 rounded-[12px] bg-fill-ghost-hover p-3.5">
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

                  <div>
                    <label
                      className="mb-1 block text-caption text-secondary"
                      htmlFor="sched-check-script"
                    >
                      Optional pre-check script
                    </label>
                    <Textarea
                      id="sched-check-script"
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

            <div className="flex items-start gap-2.5 pt-2 text-footnote text-secondary">
              <Cloud className="mt-0.5 size-[15px] shrink-0" />
              <span>
                Scheduled tasks run automatically in the cloud on your timezone, even when your
                browser is closed.
              </span>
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
              disabled={upsertRoutine.isPending}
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
