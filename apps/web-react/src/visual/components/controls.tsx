import { Loading03Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { motion } from "motion/react"
import { useId, useRef, useState, type ReactNode } from "react"
import { cn } from "~/lib/utils"
import { useFormFieldRegistration } from "./openui-extras"

export function VisualSegmentedControl({
  label,
  value,
  options,
  size = "sm",
  onValueChange,
  onChange,
}: {
  readonly label?: string
  readonly value?: string
  readonly options: readonly { readonly label: string; readonly value: string; readonly badge?: string }[]
  readonly size?: "sm" | "md"
  readonly onValueChange?: (next: string) => void
  readonly onChange?: () => void
}) {
  const uid = useId()
  const [localValue, setLocalValue] = useState(value ?? options[0]?.value ?? "")
  const active = value !== undefined ? value : localValue

  const select = (next: string) => {
    setLocalValue(next)
    onValueChange?.(next)
    onChange?.()
  }

  return (
    <div className="flex flex-col gap-1.5">
      {label ? <span className="text-caption font-medium text-secondary">{label}</span> : null}
      <div
        role="radiogroup"
        aria-label={label ?? "Segmented control"}
        className="inline-flex w-fit flex-wrap items-center gap-0.5 rounded-lg border border-hairline bg-surface-1 p-0.5"
      >
        {options.map((opt) => {
          const selected = opt.value === active
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => select(opt.value)}
              className={cn(
                "relative inline-flex cursor-pointer items-center gap-1.5 rounded-md font-medium transition-colors duration-fast",
                size === "md" ? "px-3 py-1.5 text-footnote" : "px-2.5 py-1 text-caption",
                selected ? "text-primary" : "text-secondary hover:text-primary",
              )}
            >
              {selected ? (
                <motion.span
                  layoutId={`seg-${uid}`}
                  transition={{ type: "spring", stiffness: 450, damping: 34 }}
                  className="absolute inset-0 rounded-md bg-surface-panel shadow-sm ring-1 ring-line"
                />
              ) : null}
              <span className="relative z-10">{opt.label}</span>
              {opt.badge ? (
                <span className="relative z-10 rounded-full bg-fill-control px-1.5 text-3xs text-secondary">
                  {opt.badge}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function VisualSelect({
  label,
  name,
  value,
  placeholder = "Select…",
  options,
  rules,
  onValueChange,
  onChange,
}: {
  readonly label?: string
  readonly name?: string
  readonly value?: string
  readonly placeholder?: string
  readonly options: readonly { readonly label: string; readonly value: string; readonly description?: string }[]
  readonly rules?: string
  readonly onValueChange?: (next: string) => void
  readonly onChange?: () => void
}) {
  const [localValue, setLocalValue] = useState(value ?? "")
  const current = value !== undefined ? value : localValue
  const currentRef = useRef(current)
  currentRef.current = current
  useFormFieldRegistration([name, label], rules, () => currentRef.current)

  return (
    <label className="flex flex-col gap-1.5">
      {label ? <span className="text-caption font-medium text-secondary">{label}</span> : null}
      <select
        value={current}
        onChange={(e) => {
          setLocalValue(e.target.value)
          onValueChange?.(e.target.value)
          onChange?.()
        }}
        className="h-8 rounded-lg border border-line bg-fill-field px-2.5 text-footnote text-primary focus:outline-none focus-visible:shadow-focus"
      >
        {!current ? (
          <option value="" disabled>
            {placeholder}
          </option>
        ) : null}
        {(Array.isArray(options) ? options : []).map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function VisualSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  showValue = true,
  onValueChange,
  onChange,
}: {
  readonly label?: string
  readonly value?: number
  readonly min: number
  readonly max: number
  readonly step?: number
  readonly unit?: string
  readonly showValue?: boolean
  readonly onValueChange?: (next: number) => void
  readonly onChange?: () => void
}) {
  const [localValue, setLocalValue] = useState(value ?? min)
  const current = value !== undefined ? value : localValue

  return (
    <div className="flex flex-col gap-1.5">
      {label || showValue ? (
        <div className="flex items-center justify-between gap-2 text-caption">
          <span className="font-medium text-secondary">{label ?? ""}</span>
          {showValue ? (
            <span className="font-mono font-medium tabular-nums text-primary">
              {current}
              {unit ? ` ${unit}` : ""}
            </span>
          ) : null}
        </div>
      ) : null}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={current}
        aria-label={label ?? "Slider"}
        onChange={(e) => {
          const next = Number(e.target.value)
          setLocalValue(next)
          onValueChange?.(next)
          onChange?.()
        }}
        className="h-1.5 w-full cursor-pointer accent-[var(--cds-fill-accent)]"
      />
    </div>
  )
}

export function VisualSwitch({
  label,
  description,
  checked,
  onValueChange,
  onChange,
}: {
  readonly label: string
  readonly description?: string
  readonly checked?: boolean
  readonly onValueChange?: (next: boolean) => void
  readonly onChange?: () => void
}) {
  const [localChecked, setLocalChecked] = useState(Boolean(checked))
  const isOn = checked !== undefined ? checked : localChecked

  const toggle = () => {
    const next = !isOn
    setLocalChecked(next)
    onValueChange?.(next)
    onChange?.()
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isOn}
      onClick={toggle}
      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg border border-hairline bg-surface-1/50 px-3 py-2 text-left transition-colors duration-fast hover:bg-fill-ghost-hover"
    >
      <div className="min-w-0">
        <div className="text-footnote font-medium text-primary">{label}</div>
        {description ? <div className="text-caption text-secondary">{description}</div> : null}
      </div>
      <span
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors duration-fast",
          isOn ? "bg-fill-accent" : "bg-fill-control",
        )}
      >
        <motion.span
          layout
          transition={{ type: "spring", stiffness: 520, damping: 32 }}
          className={cn("size-4 rounded-full bg-surface-panel shadow-sm", isOn ? "ml-auto" : "mr-auto")}
        />
      </span>
    </button>
  )
}

export interface ChecklistItem {
  readonly id: string
  readonly label: string
  readonly detail?: string
  readonly checked?: boolean
  readonly tag?: string
}

export function VisualChecklist({
  title,
  items,
  showProgress = true,
  selectedIds,
  onValueChange,
  onChange,
}: {
  readonly title?: string
  readonly items: readonly ChecklistItem[]
  readonly showProgress?: boolean
  readonly selectedIds?: readonly string[]
  readonly onValueChange?: (checkedIds: string[]) => void
  readonly onChange?: () => void
}) {
  const [localChecked, setLocalChecked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(items.map((item) => [item.id, Boolean(item.checked)])),
  )

  const list = items
  const isItemChecked = (item: ChecklistItem) =>
    selectedIds !== undefined
      ? selectedIds.includes(item.id)
      : (localChecked[item.id] ?? Boolean(item.checked))

  const toggleItem = (id: string) => {
    const nextIds = list
      .filter((item) => (item.id === id ? !isItemChecked(item) : isItemChecked(item)))
      .map((item) => item.id)
    setLocalChecked((prev) => ({ ...prev, [id]: !isItemChecked(list.find((i) => i.id === id) ?? { id, label: "" }) }))
    onValueChange?.(nextIds)
    onChange?.()
  }

  const doneCount = list.filter(isItemChecked).length
  const pct = list.length > 0 ? (doneCount / list.length) * 100 : 0

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface-1/60 p-3.5" data-visual-checklist="">
      {title || showProgress ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-footnote font-semibold text-primary">{title ?? "Checklist"}</span>
          {showProgress ? (
            <span className="font-mono text-3xs tabular-nums text-secondary">
              {doneCount}/{list.length} done
            </span>
          ) : null}
        </div>
      ) : null}

      {showProgress ? (
        <div className="h-1 w-full overflow-hidden rounded-full bg-fill-control">
          <motion.div
            className="h-full rounded-full bg-fill-success"
            initial={false}
            animate={{ width: `${pct}%` }}
            transition={{ type: "spring", stiffness: 280, damping: 28 }}
          />
        </div>
      ) : null}

      <div className="flex flex-col divide-y divide-hairline">
        {list.map((item) => {
          const checked = isItemChecked(item)
          return (
            <button
              key={item.id}
              type="button"
              role="checkbox"
              aria-checked={checked}
              onClick={() => toggleItem(item.id)}
              className="flex w-full cursor-pointer items-start gap-2.5 py-2 text-left first:pt-1 last:pb-0"
            >
              <span
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors duration-fast",
                  checked
                    ? "border-success bg-fill-success text-on-primary"
                    : "border-strong bg-surface-panel",
                )}
              >
                {checked ? (
                  <motion.span
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 520, damping: 22 }}
                  >
                    <AppIcon icon={Tick02Icon} className="size-3 stroke-[2.6]" aria-hidden="true" />
                  </motion.span>
                ) : null}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      "text-footnote transition-colors duration-fast",
                      checked ? "text-muted line-through" : "font-medium text-primary",
                    )}
                  >
                    {item.label}
                  </span>
                  {item.tag ? (
                    <span className="rounded-full bg-fill-control px-1.5 py-0.25 text-3xs text-secondary">
                      {item.tag}
                    </span>
                  ) : null}
                </div>
                {item.detail ? <div className="text-caption text-secondary">{item.detail}</div> : null}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function VisualTextInput({
  label,
  name,
  value,
  placeholder,
  multiline = false,
  inputType = "text",
  rules,
  onValueChange,
  onChange,
}: {
  readonly label?: string
  readonly name?: string
  readonly value?: string
  readonly placeholder?: string
  readonly multiline?: boolean
  readonly inputType?: "text" | "number" | "email" | "url" | "search"
  readonly rules?: string
  readonly onValueChange?: (next: string) => void
  readonly onChange?: () => void
}) {
  const [localValue, setLocalValue] = useState(value ?? "")
  const current = value !== undefined ? value : localValue
  const currentRef = useRef(current)
  currentRef.current = current
  useFormFieldRegistration([name, label], rules, () => currentRef.current)

  const handleChange = (next: string) => {
    setLocalValue(next)
    onValueChange?.(next)
    onChange?.()
  }

  return (
    <label className="flex flex-col gap-1.5">
      {label ? <span className="text-caption font-medium text-secondary">{label}</span> : null}
      {multiline ? (
        <textarea
          rows={3}
          value={current}
          placeholder={placeholder}
          onChange={(e) => handleChange(e.target.value)}
          className="rounded-lg border border-line bg-fill-field px-3 py-2 text-footnote text-primary placeholder:text-muted focus:outline-none focus-visible:shadow-focus"
        />
      ) : (
        <input
          type={inputType}
          value={current}
          placeholder={placeholder}
          onChange={(e) => handleChange(e.target.value)}
          className="h-8 rounded-lg border border-line bg-fill-field px-3 text-footnote text-primary placeholder:text-muted focus:outline-none focus-visible:shadow-focus"
        />
      )}
    </label>
  )
}

export function VisualActionBar({
  align = "start",
  children,
}: {
  readonly align?: "start" | "end" | "between"
  readonly children?: ReactNode
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2",
        align === "end" ? "justify-end" : align === "between" ? "justify-between" : "justify-start",
      )}
    >
      {children}
    </div>
  )
}

export function VisualButton({
  label,
  variant = "secondary",
  size = "sm",
  disabled = false,
  loading = false,
  onPress,
}: {
  readonly label: string
  readonly variant?: "primary" | "secondary" | "ghost" | "danger"
  readonly size?: "sm" | "md"
  readonly disabled?: boolean
  readonly loading?: boolean
  readonly onPress?: () => void
}) {
  const variantCls =
    variant === "primary"
      ? "bg-fill-accent text-on-accent hover:bg-fill-accent-hover border-transparent"
      : variant === "danger"
        ? "bg-danger text-danger border-danger/35 hover:bg-danger/80"
        : variant === "ghost"
          ? "bg-transparent text-secondary border-transparent hover:bg-fill-ghost-hover hover:text-primary"
          : "bg-fill-control text-primary border-line hover:bg-fill-control-hover"

  return (
    <motion.button
      type="button"
      disabled={disabled || loading}
      onClick={onPress}
      whileTap={{ scale: 0.97 }}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-50",
        size === "md" ? "h-8 px-3.5 text-footnote" : "h-7 px-2.5 text-caption",
        variantCls,
      )}
    >
      {loading ? <AppIcon icon={Loading03Icon} className="size-3.5 animate-spin" aria-hidden="true" /> : null}
      <span>{label}</span>
    </motion.button>
  )
}
