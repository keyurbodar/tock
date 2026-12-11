import { ArrowLeft01Icon, ArrowRight01Icon, ArrowUpRight01Icon, SparklesIcon, Tick02Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import {
  FormNameContext,
  FormValidationContext,
  parseRules,
  useCreateFormValidation,
  useFormName,
  useFormValidation,
  useIsStreaming,
  useSetFieldValue,
  useTriggerAction,
} from "@openuidev/react-lang"
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { cn } from "~/lib/utils"

type TriggeredAction = Parameters<ReturnType<typeof useTriggerAction>>[2]

/**
 * Registers a form field with the nearest VisualForm's validation context so
 * `validateForm()` on submit actually checks this field's `rules`. Registers
 * under both the field name and label (FormControl looks errors up by label).
 */
export function useFormFieldRegistration(
  keys: readonly (string | undefined)[],
  rules: string | undefined,
  getValue: () => unknown,
): void {
  const validation = useFormValidation()
  const getValueRef = useRef(getValue)
  getValueRef.current = getValue
  const keyList = keys.filter((k): k is string => Boolean(k))
  const keySig = keyList.join("\u0000")
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- registers the field with the form validation registry until unmount
  useEffect(() => {
    if (!validation?.registerField || keyList.length === 0) return
    let parsedRules: ReturnType<typeof parseRules> = []
    if (rules) {
      try {
        parsedRules = parseRules(rules)
      } catch {
        parsedRules = []
      }
    }
    for (const key of keyList) {
      validation.registerField(key, parsedRules, () => getValueRef.current())
    }
    return () => {
      for (const key of keyList) validation.unregisterField?.(key)
    }
    // keyList identity changes each render; keySig is the stable dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validation, keySig, rules])
}

export function VisualCardHeader({
  title,
  subtitle,
  badge,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly badge?: string
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="truncate text-body font-semibold text-primary">{title}</div>
        {subtitle ? <div className="mt-0.5 text-caption text-secondary">{subtitle}</div> : null}
      </div>
      {badge ? (
        <span className="shrink-0 rounded-full bg-fill-ghost-selected px-2 py-0.5 text-3xs font-medium text-secondary">
          {badge}
        </span>
      ) : null}
    </div>
  )
}

export function VisualCarousel({
  title,
  itemWidth = "md",
  children,
}: {
  readonly title?: string
  readonly itemWidth?: "sm" | "md" | "lg"
  readonly children?: ReactNode
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const slide = (dir: -1 | 1) => {
    const el = scrollerRef.current
    if (!el) return
    el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.75), behavior: "smooth" })
  }
  const widthClass =
    itemWidth === "sm"
      ? "[&>*]:w-52 [&>*]:shrink-0"
      : itemWidth === "lg"
        ? "[&>*]:w-80 [&>*]:shrink-0"
        : "[&>*]:w-64 [&>*]:shrink-0"

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        {title ? <div className="text-caption font-semibold text-primary">{title}</div> : <span />}
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous items"
            onClick={() => slide(-1)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md bg-fill-ghost-hover text-secondary transition-colors hover:bg-fill-ghost-selected hover:text-primary"
          >
            <AppIcon icon={ArrowLeft01Icon} className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="Next items"
            onClick={() => slide(1)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-md bg-fill-ghost-hover text-secondary transition-colors hover:bg-fill-ghost-selected hover:text-primary"
          >
            <AppIcon icon={ArrowRight01Icon} className="size-3.5" />
          </button>
        </div>
      </div>
      <div
        ref={scrollerRef}
        className={cn(
          "flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1.5 [scrollbar-width:thin] [&>*]:snap-start",
          widthClass,
        )}
      >
        {children}
      </div>
    </div>
  )
}

export function VisualListBlock({
  title,
  items,
  compact = false,
}: {
  readonly title?: string
  readonly items: readonly {
    readonly title?: string
    readonly name?: string
    readonly label?: string
    readonly subtitle?: string
    readonly description?: string
    readonly meta?: string
    readonly badge?: string
    readonly enabled?: boolean
    readonly tone?: string
    readonly url?: string
    readonly action?: TriggeredAction
  }[]
  readonly compact?: boolean
}) {
  const triggerAction = useTriggerAction()
  const safeItems = Array.isArray(items) ? items : []
  return (
    <div className="flex flex-col gap-1.5">
      {title ? <div className="text-caption font-semibold text-primary">{title}</div> : null}
      <div className="divide-y divide-hairline overflow-hidden rounded-xl border border-hairline bg-surface-1/60">
        {safeItems.map((item, idx) => {
          const displayTitle = item.title ?? item.name ?? item.label ?? ""
          const displaySubtitle = item.subtitle ?? item.description
          const displayBadge =
            item.badge ??
            (typeof item.enabled === "boolean" ? (item.enabled ? "on" : "off") : undefined)
          const clickable = Boolean(item.action || item.url)
          const content = (
            <>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  {displayTitle ? (
                    <span className="truncate text-body font-medium text-primary">{displayTitle}</span>
                  ) : null}
                  {displayBadge ? (
                    <span className="shrink-0 rounded-full bg-fill-ghost-selected px-2 py-0.5 text-3xs font-medium text-secondary">
                      {displayBadge}
                    </span>
                  ) : null}
                </div>
                {displaySubtitle ? (
                  <div className="mt-0.5 truncate text-caption text-secondary">{displaySubtitle}</div>
                ) : null}
              </div>
              {item.meta ? (
                <span className="shrink-0 text-caption tabular-nums text-muted">{item.meta}</span>
              ) : null}
              {item.url ? <AppIcon icon={ArrowUpRight01Icon} className="size-3.5 shrink-0 text-muted" /> : null}
            </>
          )
          const rowClass = cn(
            "flex w-full items-center gap-3 text-left transition-colors",
            compact ? "px-3 py-2" : "px-3.5 py-2.5",
            clickable && "cursor-pointer hover:bg-fill-ghost-hover",
          )
          if (item.url && !item.action) {
            return (
              <a
                key={`${displayTitle}-${idx}`}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className={rowClass}
              >
                {content}
              </a>
            )
          }
          if (item.action) {
            return (
              <button
                key={`${displayTitle}-${idx}`}
                type="button"
                onClick={() => void triggerAction(displayTitle, undefined, item.action)}
                className={rowClass}
              >
                {content}
              </button>
            )
          }
          return (
            <div key={`${displayTitle}-${idx}`} className={rowClass}>
              {content}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function VisualImageCard({
  src,
  alt,
  caption,
  aspect = "auto",
}: {
  readonly src: string
  readonly alt: string
  readonly caption?: string
  readonly aspect?: "auto" | "16:9" | "4:3" | "1:1"
}) {
  const aspectClass =
    aspect === "16:9"
      ? "aspect-video"
      : aspect === "4:3"
        ? "aspect-[4/3]"
        : aspect === "1:1"
          ? "aspect-square"
          : ""
  return (
    <figure className="m-0 overflow-hidden rounded-xl border border-hairline bg-surface-1/60">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        className={cn("block w-full object-cover", aspectClass || "max-h-80")}
      />
      {caption ? (
        <figcaption className="px-3 py-2 text-caption text-secondary">{caption}</figcaption>
      ) : null}
    </figure>
  )
}

export function VisualForm({
  name,
  title,
  description,
  submitLabel = "Submit",
  action,
  children,
}: {
  readonly name: string
  readonly title?: string
  readonly description?: string
  readonly submitLabel?: string
  readonly action?: TriggeredAction
  readonly children?: ReactNode
}) {
  const validation = useCreateFormValidation()
  const triggerAction = useTriggerAction()
  const isStreaming = useIsStreaming()

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isStreaming) return
    if (!validation.validateForm()) return
    void triggerAction(title ? `Submitted ${title}` : `Submitted ${name}`, name, action)
  }

  return (
    <FormNameContext.Provider value={name}>
      <FormValidationContext.Provider value={validation}>
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-3 rounded-xl border border-hairline bg-surface-1/60 p-4"
        >
          {title || description ? (
            <div>
              {title ? <div className="text-body font-semibold text-primary">{title}</div> : null}
              {description ? (
                <div className="mt-0.5 text-caption text-secondary">{description}</div>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-col gap-3">{children}</div>
          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={isStreaming}
              className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg bg-fill-accent px-3.5 text-caption font-medium text-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </FormValidationContext.Provider>
    </FormNameContext.Provider>
  )
}

export function VisualFormControl({
  label,
  hint,
  required,
  children,
}: {
  readonly label: string
  readonly hint?: string
  readonly required?: boolean
  readonly children?: ReactNode
}) {
  const validation = useFormValidation()
  const fieldError = validation?.getFieldError(label)
  return (
    <div className="flex flex-col gap-1">
      <label className="text-caption font-medium text-primary">
        {label}
        {required ? <span className="ms-0.5 text-danger">*</span> : null}
      </label>
      {children}
      {fieldError ? (
        <span className="text-3xs text-danger">{fieldError}</span>
      ) : hint ? (
        <span className="text-3xs text-muted">{hint}</span>
      ) : null}
    </div>
  )
}

export function VisualTextArea({
  name,
  label,
  value,
  placeholder,
  rows = 3,
  rules,
  onValueChange,
}: {
  readonly name?: string
  readonly label?: string
  readonly value?: string
  readonly placeholder?: string
  readonly rows?: number
  readonly rules?: string
  readonly onValueChange?: (next: string) => void
}) {
  const formName = useFormName()
  const setFieldValue = useSetFieldValue()
  const [local, setLocal] = useState(value ?? "")
  const current = value !== undefined ? value : local
  const currentRef = useRef(current)
  currentRef.current = current
  useFormFieldRegistration([name, label], rules, () => currentRef.current)

  const handleChange = (next: string) => {
    setLocal(next)
    onValueChange?.(next)
    if (formName && (name || label)) {
      setFieldValue(formName, "TextArea", name || label || "textarea", next, false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      {label ? <label className="text-caption font-medium text-secondary">{label}</label> : null}
      <textarea
        rows={rows}
        value={current}
        placeholder={placeholder}
        onChange={(e) => handleChange(e.target.value)}
        className="w-full rounded-lg border border-hairline bg-fill-field px-3 py-2 text-body text-primary outline-none transition-colors placeholder:text-muted focus:border-line-strong focus:shadow-focus"
      />
    </div>
  )
}

export function VisualDatePicker({
  name,
  label,
  value,
  min,
  max,
  rules,
  onValueChange,
}: {
  readonly name?: string
  readonly label?: string
  readonly value?: string
  readonly min?: string
  readonly max?: string
  readonly rules?: string
  readonly onValueChange?: (next: string) => void
}) {
  const formName = useFormName()
  const setFieldValue = useSetFieldValue()
  const [local, setLocal] = useState(value ?? "")
  const current = value !== undefined ? value : local
  const currentRef = useRef(current)
  currentRef.current = current
  useFormFieldRegistration([name, label], rules, () => currentRef.current)

  const handleChange = (next: string) => {
    setLocal(next)
    onValueChange?.(next)
    if (formName && (name || label)) {
      setFieldValue(formName, "DatePicker", name || label || "date", next, false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      {label ? <label className="text-caption font-medium text-secondary">{label}</label> : null}
      <input
        type="date"
        value={current}
        min={min}
        max={max}
        onChange={(e) => handleChange(e.target.value)}
        className="h-9 w-full rounded-lg border border-hairline bg-fill-field px-3 text-body text-primary outline-none transition-colors focus:border-line-strong focus:shadow-focus"
      />
    </div>
  )
}

export function VisualRadioGroup({
  name,
  label,
  options,
  value,
  rules,
  onValueChange,
}: {
  readonly name?: string
  readonly label?: string
  readonly options: readonly { readonly value: string; readonly label: string; readonly description?: string }[]
  readonly value?: string
  readonly rules?: string
  readonly onValueChange?: (next: string) => void
}) {
  const formName = useFormName()
  const setFieldValue = useSetFieldValue()
  const [local, setLocal] = useState(value ?? "")
  const current = value !== undefined ? value : local
  const currentRef = useRef(current)
  currentRef.current = current
  useFormFieldRegistration([name, label], rules, () => currentRef.current)
  const safeOptions = Array.isArray(options) ? options : []

  const select = (next: string) => {
    setLocal(next)
    onValueChange?.(next)
    if (formName && (name || label)) {
      setFieldValue(formName, "RadioGroup", name || label || "radio", next, false)
    }
  }

  return (
    <div role="radiogroup" aria-label={label} className="flex flex-col gap-1.5">
      {label ? <span className="text-caption font-medium text-secondary">{label}</span> : null}
      <div className="flex flex-col gap-1.5">
        {safeOptions.map((opt) => {
          const checked = current === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => select(opt.value)}
              className={cn(
                "flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                checked
                  ? "border-fill-accent bg-fill-ghost-selected"
                  : "border-hairline bg-surface-1/50 hover:bg-fill-ghost-hover",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                  checked ? "border-fill-accent bg-fill-accent" : "border-line-strong",
                )}
              >
                {checked ? <span className="size-1.5 rounded-full bg-white" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-medium text-primary">{opt.label}</span>
                {opt.description ? (
                  <span className="block text-caption text-secondary">{opt.description}</span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function VisualCheckBoxGroup({
  name,
  label,
  options,
  value,
  rules,
  onValueChange,
}: {
  readonly name?: string
  readonly label?: string
  readonly options: readonly { readonly value: string; readonly label: string; readonly description?: string }[]
  readonly value?: readonly string[]
  readonly rules?: string
  readonly onValueChange?: (next: string[]) => void
}) {
  const formName = useFormName()
  const setFieldValue = useSetFieldValue()
  const [local, setLocal] = useState<string[]>(Array.isArray(value) ? [...value] : [])
  const current = Array.isArray(value) ? value : local
  const currentRef = useRef(current)
  currentRef.current = current
  useFormFieldRegistration([name, label], rules, () => currentRef.current)
  const safeOptions = Array.isArray(options) ? options : []

  const toggle = (optValue: string) => {
    const exists = current.includes(optValue)
    const next = exists ? current.filter((v) => v !== optValue) : [...current, optValue]
    setLocal(next)
    onValueChange?.(next)
    if (formName && (name || label)) {
      setFieldValue(formName, "CheckBoxGroup", name || label || "checkboxes", next, false)
    }
  }

  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      {label ? <span className="text-caption font-medium text-secondary">{label}</span> : null}
      <div className="flex flex-col gap-1.5">
        {safeOptions.map((opt) => {
          const checked = current.includes(opt.value)
          return (
            <button
              key={opt.value}
              type="button"
              role="checkbox"
              aria-checked={checked}
              onClick={() => toggle(opt.value)}
              className={cn(
                "flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                checked
                  ? "border-fill-accent bg-fill-ghost-selected"
                  : "border-hairline bg-surface-1/50 hover:bg-fill-ghost-hover",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border",
                  checked ? "border-fill-accent bg-fill-accent text-on-accent" : "border-line-strong",
                )}
              >
                {checked ? <AppIcon icon={Tick02Icon} className="size-3" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-medium text-primary">{opt.label}</span>
                {opt.description ? (
                  <span className="block text-caption text-secondary">{opt.description}</span>
                ) : null}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function VisualFollowUpBlock({
  title,
  items,
}: {
  readonly title?: string
  readonly items: readonly (string | { readonly label: string; readonly prompt?: string })[]
}) {
  const triggerAction = useTriggerAction()
  const isStreaming = useIsStreaming()
  const safeItems = Array.isArray(items) ? items : []
  if (safeItems.length === 0) return null

  return (
    <div className="flex flex-col gap-1.5 pt-1">
      {title ? <div className="text-3xs font-medium text-muted">{title}</div> : null}
      <div className="flex flex-wrap gap-1.5">
        {safeItems.map((raw, idx) => {
          const label = typeof raw === "string" ? raw : raw.label
          const prompt = typeof raw === "string" ? raw : (raw.prompt ?? raw.label)
          return (
            <button
              key={`${label}-${idx}`}
              type="button"
              disabled={isStreaming}
              onClick={() =>
                void triggerAction(prompt, undefined, { type: "continue_conversation" })
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-fill-ghost-hover px-3 py-1.5 text-caption font-medium text-primary transition-colors hover:bg-fill-ghost-selected disabled:cursor-not-allowed disabled:opacity-50"
            >
              <AppIcon icon={SparklesIcon} className="size-3 shrink-0 text-accent" aria-hidden="true" />
              <span>{label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
