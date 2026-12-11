import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { AnimatePresence, motion } from "motion/react"
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useContext,
  useId,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import { cn } from "~/lib/utils"

export type VisualTone = "neutral" | "accent" | "success" | "warning" | "danger"

/** Normalize protocol ToneSchema values (good/warn/bad/info) to VisualTone. */
export function normalizeVisualTone(tone: unknown): VisualTone | undefined {
  switch (tone) {
    case "success":
    case "good":
      return "success"
    case "warning":
    case "warn":
      return "warning"
    case "danger":
    case "bad":
    case "error":
      return "danger"
    case "accent":
    case "info":
      return "accent"
    case "neutral":
      return "neutral"
    default:
      return undefined
  }
}

export function toneBadgeClasses(tone: VisualTone | string | undefined): string {
  switch (normalizeVisualTone(tone) ?? tone) {
    case "accent":
      return "bg-accent/15 text-accent border-accent/25"
    case "success":
      return "bg-success text-success border-success/30"
    case "warning":
      return "bg-warning text-warning border-warning/30"
    case "danger":
      return "bg-danger text-danger border-danger/30"
    default:
      return "bg-fill-control text-secondary border-hairline"
  }
}

export function toneDotColor(tone: VisualTone | string | undefined): string {
  switch (normalizeVisualTone(tone) ?? tone) {
    case "accent":
      return "var(--cds-fill-accent)"
    case "success":
      return "var(--cds-chart-status-good)"
    case "warning":
      return "var(--cds-chart-status-warning)"
    case "danger":
      return "var(--cds-chart-status-critical)"
    default:
      return "var(--cds-text-muted)"
  }
}

const GAP_CLASSES: Record<"xs" | "sm" | "md" | "lg", string> = {
  xs: "gap-1.5",
  sm: "gap-2.5",
  md: "gap-3.5",
  lg: "gap-5",
}

const PAD_CLASSES: Record<"none" | "sm" | "md" | "lg", string> = {
  none: "p-0",
  sm: "p-3",
  md: "p-4",
  lg: "p-5",
}

export function VisualCard({
  title,
  subtitle,
  badge,
  badgeTone,
  footer,
  padding = "md",
  interactive = false,
  children,
}: {
  readonly title?: string
  readonly subtitle?: string
  readonly badge?: string
  readonly badgeTone?: VisualTone
  readonly footer?: string
  readonly padding?: "none" | "sm" | "md" | "lg"
  readonly interactive?: boolean
  readonly children?: ReactNode
}) {
  const hasHeader = Boolean(title || subtitle || badge)
  return (
    <div
      data-visual-card=""
      className={cn(
        "flex min-w-0 flex-col rounded-card border border-line bg-surface-panel shadow-panel-sm",
        interactive && "transition-colors duration-fast hover:border-strong",
      )}
    >
      {hasHeader ? (
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-4 py-3">
          <div className="min-w-0">
            {title ? <div className="text-body font-semibold text-primary">{title}</div> : null}
            {subtitle ? <div className="mt-0.5 text-caption text-secondary">{subtitle}</div> : null}
          </div>
          {badge ? (
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-2xs font-medium",
                toneBadgeClasses(badgeTone),
              )}
            >
              {badge}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className={cn("flex min-w-0 flex-col gap-3.5", PAD_CLASSES[padding])}>{children}</div>
      {footer ? (
        <div className="border-t border-hairline px-4 py-2 text-caption text-muted">{footer}</div>
      ) : null}
    </div>
  )
}

export function VisualStack({
  direction = "vertical",
  gap = "md",
  align = "stretch",
  justify = "start",
  wrap = false,
  children,
}: {
  readonly direction?: "vertical" | "horizontal"
  readonly gap?: "xs" | "sm" | "md" | "lg"
  readonly align?: "start" | "center" | "end" | "stretch"
  readonly justify?: "start" | "center" | "end" | "between"
  readonly wrap?: boolean
  readonly children?: ReactNode
}) {
  const alignCls =
    align === "center"
      ? "items-center"
      : align === "end"
        ? "items-end"
        : align === "start"
          ? "items-start"
          : "items-stretch"
  const justifyCls =
    justify === "between"
      ? "justify-between"
      : justify === "center"
        ? "justify-center"
        : justify === "end"
          ? "justify-end"
          : "justify-start"

  return (
    <div
      className={cn(
        "flex min-w-0",
        direction === "horizontal" ? "flex-row" : "flex-col",
        GAP_CLASSES[gap],
        alignCls,
        justifyCls,
        wrap && "flex-wrap",
      )}
    >
      {children}
    </div>
  )
}

export function VisualGrid({
  columns = 2,
  gap = "md",
  children,
}: {
  readonly columns?: 1 | 2 | 3 | 4 | 5 | 6 | "auto" | number
  readonly gap?: "xs" | "sm" | "md" | "lg"
  readonly children?: ReactNode
}) {
  const safeGap = GAP_CLASSES[gap] ?? GAP_CLASSES.md
  if (columns === "auto") {
    return (
      <div
        className={cn("grid min-w-0", safeGap)}
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))" }}
      >
        {children}
      </div>
    )
  }
  const colCount = Math.max(1, Math.min(6, Math.round(Number(columns) || 2)))
  if (colCount >= 5) {
    return (
      <div className={cn("grid min-w-0", safeGap)} style={{ gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))` }}>
        {children}
      </div>
    )
  }
  const colCls =
    colCount === 1
      ? "grid-cols-1"
      : colCount === 3
        ? "grid-cols-1 sm:grid-cols-3"
        : colCount === 4
          ? "grid-cols-2 sm:grid-cols-4"
          : "grid-cols-1 sm:grid-cols-2"
  return <div className={cn("grid min-w-0", colCls, safeGap)}>{children}</div>
}

interface TabsCtxValue {
  readonly activeTab: string
}

const TabsContext = createContext<TabsCtxValue | null>(null)

export function VisualTabs({
  tabs,
  defaultTab,
  value,
  variant = "pill",
  onValueChange,
  children,
}: {
  readonly tabs: readonly { readonly id: string; readonly label: string; readonly badge?: string }[]
  readonly defaultTab?: string
  readonly value?: string
  readonly variant?: "pill" | "underline"
  readonly onValueChange?: (next: string) => void
  readonly children?: ReactNode
}) {
  const uid = useId()
  const safeTabs = Array.isArray(tabs) ? tabs.filter((t) => t && typeof t.id === "string") : []
  const fallbackFirst =
    (defaultTab && safeTabs.some((t) => t.id === defaultTab) ? defaultTab : undefined) ??
    safeTabs[0]?.id ??
    ""
  const [localTab, setLocalTab] = useState(fallbackFirst)

  // Derive the fallback active tab on every render so switching the `tabs`
  // prop (e.g. tabs streamed in after mount) never leaves a stale selection
  // pointing at a tab that no longer exists.
  const derivedLocal =
    localTab && safeTabs.some((t) => t.id === localTab) ? localTab : fallbackFirst
  const activeTab =
    typeof value === "string" && value.length > 0 && safeTabs.some((t) => t.id === value)
      ? value
      : derivedLocal

  const selectTab = (nextId: string) => {
    setLocalTab(nextId)
    onValueChange?.(nextId)
  }

  const childList = Children.toArray(children)
  const activeIdx = Math.max(
    0,
    safeTabs.findIndex((t) => t.id === activeTab),
  )

  return (
    <TabsContext value={{ activeTab }}>
      <div className="flex min-w-0 flex-col gap-3">
        <div
          role="tablist"
          className={cn(
            "flex flex-wrap items-center gap-1",
            variant === "pill"
              ? "w-fit rounded-lg border border-hairline bg-surface-1 p-1"
              : "border-b border-hairline pb-1",
          )}
        >
          {safeTabs.map((tab) => {
            const selected = tab.id === activeTab
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => selectTab(tab.id)}
                className={cn(
                  "relative inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-caption font-medium transition-colors duration-fast",
                  selected ? "text-primary" : "text-secondary hover:text-primary",
                )}
              >
                {selected ? (
                  <motion.span
                    layoutId={`visual-tab-${uid}`}
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    className={cn(
                      "absolute inset-0 rounded-md",
                      variant === "pill"
                        ? "bg-surface-panel shadow-sm ring-1 ring-line"
                        : "bottom-[-5px] top-auto h-0.5 rounded-full bg-fill-accent",
                    )}
                  />
                ) : null}
                <span className="relative z-10">{tab.label}</span>
                {tab.badge ? (
                  <span className="relative z-10 rounded-full bg-fill-control px-1.5 py-0.25 text-3xs text-secondary">
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>

        <div role="tabpanel" className="min-w-0">
          {childList.length > 0 ? (
            <TabChildrenAdapter activeIdx={activeIdx}>{children}</TabChildrenAdapter>
          ) : null}
        </div>
      </div>
    </TabsContext>
  )
}

function openUINodeTypeName(element: ReactElement, depth = 0): string | undefined {
  if (depth > 4) return undefined
  const props = element.props as Record<string, unknown> | null
  if (props && typeof props === "object") {
    // OpenUI's RenderNode carries the AST node as its `node` prop, whose
    // `typeName` names the component (e.g. "TabPanel").
    for (const key of ["node", "el", "element"] as const) {
      const candidate = props[key] as { typeName?: unknown; type?: unknown } | null | undefined
      if (candidate && typeof candidate === "object") {
        if (typeof candidate.typeName === "string") return candidate.typeName
        if (typeof candidate.type === "string") return candidate.type
      }
    }
  }
  // Registry children are wrapped in <Fragment>{renderNode(child)}</Fragment>;
  // unwrap Fragments (recursively) to reach the RenderNode inside.
  if (element.type === Fragment && props && "children" in props) {
    for (const nested of Children.toArray(props.children as ReactNode)) {
      if (isValidElement(nested)) {
        const found = openUINodeTypeName(nested, depth + 1)
        if (found) return found
      }
    }
  }
  return undefined
}

function TabChildrenAdapter({
  activeIdx,
  children,
}: {
  readonly activeIdx: number
  readonly children: ReactNode
}) {
  // If children contain TabPanel elements, render all so TabPanel filters by TabsContext;
  // otherwise match child positionally by active tab index.
  const array = Children.toArray(children)
  const hasExplicitPanels = array.some(
    (child) => isValidElement(child) && openUINodeTypeName(child) === "TabPanel",
  )
  if (hasExplicitPanels) return <>{children}</>
  return <>{array[activeIdx] ?? array[0] ?? null}</>
}

export function VisualTabPanel({
  tabId,
  children,
}: {
  readonly tabId: string
  readonly children?: ReactNode
}) {
  const ctx = useContext(TabsContext)
  if (!ctx || ctx.activeTab !== tabId) return null
  return <div className="flex min-w-0 flex-col gap-3">{children}</div>
}

export function VisualAccordion({
  title,
  subtitle,
  badge,
  defaultOpen = false,
  children,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly badge?: string
  readonly defaultOpen?: boolean
  readonly children?: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-surface-1/50">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors duration-fast hover:bg-fill-ghost-hover"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-footnote font-medium text-primary">{title}</span>
            {badge ? (
              <span className="rounded-full bg-fill-control px-1.5 py-0.25 text-3xs text-secondary">{badge}</span>
            ) : null}
          </div>
          {subtitle ? <div className="text-caption text-secondary">{subtitle}</div> : null}
        </div>
        <motion.span
          animate={{ rotate: open ? 180 : 0 }}
          transition={{ duration: 0.18 }}
          className="shrink-0 text-secondary"
        >
          <AppIcon icon={ArrowDown01Icon} className="size-4" />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-3 border-t border-hairline px-3.5 py-3">{children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}

export function VisualSplit({
  ratio = "50/50",
  gap = "md",
  children,
}: {
  readonly ratio?: "50/50" | "60/40" | "40/60" | "70/30" | "30/70"
  readonly gap?: "xs" | "sm" | "md" | "lg"
  readonly children?: ReactNode
}) {
  const cols =
    ratio === "60/40"
      ? "sm:grid-cols-[3fr_2fr]"
      : ratio === "40/60"
        ? "sm:grid-cols-[2fr_3fr]"
        : ratio === "70/30"
          ? "sm:grid-cols-[7fr_3fr]"
          : ratio === "30/70"
            ? "sm:grid-cols-[3fr_7fr]"
            : "sm:grid-cols-2"
  return <div className={cn("grid min-w-0 grid-cols-1", cols, GAP_CLASSES[gap])}>{children}</div>
}

export function VisualSectionHeader({
  title,
  subtitle,
  eyebrow,
  badge,
  badgeTone,
}: {
  readonly title: string
  readonly subtitle?: string
  readonly eyebrow?: string
  readonly badge?: string
  readonly badgeTone?: VisualTone
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        {eyebrow ? (
          <div className="text-3xs font-semibold tracking-wider text-muted uppercase">{eyebrow}</div>
        ) : null}
        <div className="text-body font-semibold text-primary">{title}</div>
        {subtitle ? <div className="text-caption text-secondary">{subtitle}</div> : null}
      </div>
      {badge ? (
        <span
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 text-2xs font-medium",
            toneBadgeClasses(badgeTone),
          )}
        >
          {badge}
        </span>
      ) : null}
    </div>
  )
}

export function VisualDivider({
  label,
  spacing = "sm",
}: {
  readonly label?: string
  readonly spacing?: "sm" | "md" | "lg"
}) {
  const my = spacing === "lg" ? "my-3" : spacing === "md" ? "my-1.5" : "my-0.5"
  if (!label) return <hr className={cn("border-0 border-t border-hairline", my)} />
  return (
    <div className={cn("flex items-center gap-2.5", my)}>
      <span className="h-px flex-1 bg-hairline" />
      <span className="text-3xs font-medium tracking-wide text-muted uppercase">{label}</span>
      <span className="h-px flex-1 bg-hairline" />
    </div>
  )
}
