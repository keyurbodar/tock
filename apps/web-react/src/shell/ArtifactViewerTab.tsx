import { keepPreviousData, useQuery } from "@tanstack/react-query"
import {
  createHostBridge,
  type ArtifactInspectMessage,
  type ArtifactMode,
  type HostBridge,
  type PageDataPayload,
} from "@tock/artifact-runtime"
import {
  CHART_PALETTES,
  DEFAULT_PALETTE_ID,
  FONT_PRESETS,
  resolveThemeVars,
  type ThemeAppearance,
} from "@tock/artifacts"
import type {
  ArtifactRecord,
  ArtifactRefreshPolicy,
  ArtifactTheme,
  ArtifactThemePatch,
} from "@tock/protocol"
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  File,
  FileText,
  Image as ImageIcon,
  Layers,
  Link2,
  MoreHorizontal,
  Palette,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Button, buttonClass, IconButton } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { Slider } from "~/components/ui/controls"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover"
import { ScrollArea } from "~/components/ui/scroll-area"
import { TooltipLabel } from "~/components/ui/tooltip"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import { pushAppToast } from "~/state/app-store"
import {
  useArtifactDetailQuery,
  useArtifactVersionsQuery,
  useArtifactsQuery,
  useDeleteArtifactMutation,
  useRefreshArtifactMutation,
  useRollbackArtifactMutation,
  useUpdateArtifactThemeMutation,
  useWorkspaceFileQuery,
} from "~/state/queries"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"
import { fileKindFromName } from "~/state/workspace-tree"

export interface ArtifactViewerTabProps {
  readonly tab: RightSidebarTab
  readonly renderMarkdown?: (markdown: string) => ReactNode
}

const DEFAULT_THEME: ArtifactTheme = {
  palette: DEFAULT_PALETTE_ID,
  mode: "auto",
  density: "comfortable",
  radius: "8px",
}

const PALETTE_ORDER = [
  "sunset",
  "grove",
  "vivid",
  "ocean",
  "editorial",
  "monochrome",
] as const

const FONT_ORDER = ["default", "sans", "editorial", "serif", "mono"] as const
const SWATCH_KEYS = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const

const DENSITY_PADDING: Readonly<Record<NonNullable<ArtifactTheme["density"]>, string>> = {
  compact: "14px",
  comfortable: "22px",
  spacious: "32px",
}

const REFRESH_OPTIONS: readonly { readonly value: ArtifactRefreshPolicy; readonly label: string }[] = [
  { value: "on-visit", label: "On each visit" },
  { value: "5m", label: "After 5 minutes" },
  { value: "1h", label: "After an hour" },
  { value: "1d", label: "After a day" },
  { value: "1w", label: "After a week" },
  { value: "manual", label: "Manual only" },
]

const MAX_PREVIEW_ROWS = 8
const MAX_JSON_PREVIEW_CHARS = 1800

export function artifactUrlFor(
  id: string,
  version: number | null,
  cacheKey?: string | number,
): string {
  const base =
    version !== null
      ? `/api/artifacts/${encodeURIComponent(id)}/v/${version}`
      : `/api/artifacts/${encodeURIComponent(id)}`
  return version === null && cacheKey ? `${base}?r=${encodeURIComponent(String(cacheKey))}` : base
}

export function isMarkdownFile(name: string, mime?: string): boolean {
  return mime === "text/markdown" || /\.(md|markdown|mdx)$/i.test(name)
}

export function useStoredFileTextQuery(url: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["files", "text", url ?? ""],
    enabled: Boolean(url) && enabled,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<string> => {
      const res = await fetch(url!, { credentials: "same-origin" })
      if (!res.ok) throw new Error(`Failed to load file (${res.status}).`)
      return res.text()
    },
  })
}

function resolveAppearance(mode: ArtifactTheme["mode"]): ThemeAppearance {
  if (mode === "light" || mode === "dark") return mode
  if (typeof document !== "undefined" && document.documentElement.classList.contains("light")) {
    return "light"
  }
  return "dark"
}

function parseRadiusPx(radius: string | undefined): number {
  if (!radius) return 8
  const parsed = Number.parseInt(radius, 10)
  return Number.isFinite(parsed) ? Math.max(0, Math.min(20, parsed)) : 8
}

function detectFontId(theme: ArtifactTheme): string {
  if (!theme.fontSans) return "default"
  for (const id of FONT_ORDER) {
    if (FONT_PRESETS[id]?.sans === theme.fontSans) return id
  }
  return "default"
}

function mergeArtifactTheme(base: ArtifactTheme, patch: ArtifactThemePatch): ArtifactTheme {
  const next: {
    palette: string
    mode?: ArtifactTheme["mode"]
    density?: ArtifactTheme["density"]
    radius?: string
    fontSans?: string
    fontMono?: string
    accent?: string
    background?: string
    surface?: string
    foreground?: string
    customVars?: Record<string, string>
  } = { ...base }

  if (patch.palette !== undefined && patch.palette !== null) {
    next.palette = patch.palette.trim() || DEFAULT_PALETTE_ID
  }
  if (patch.mode !== undefined) {
    if (patch.mode === null) delete next.mode
    else next.mode = patch.mode
  }
  if (patch.density !== undefined) {
    if (patch.density === null) delete next.density
    else next.density = patch.density
  }
  if (patch.radius !== undefined) {
    if (patch.radius === null) delete next.radius
    else next.radius = patch.radius
  }
  if (patch.fontSans !== undefined) {
    if (patch.fontSans === null) delete next.fontSans
    else next.fontSans = patch.fontSans
  }
  if (patch.fontMono !== undefined) {
    if (patch.fontMono === null) delete next.fontMono
    else next.fontMono = patch.fontMono
  }
  if (patch.accent !== undefined) {
    if (patch.accent === null) delete next.accent
    else next.accent = patch.accent
  }
  if (patch.background !== undefined) {
    if (patch.background === null) delete next.background
    else next.background = patch.background
  }
  if (patch.surface !== undefined) {
    if (patch.surface === null) delete next.surface
    else next.surface = patch.surface
  }
  if (patch.foreground !== undefined) {
    if (patch.foreground === null) delete next.foreground
    else next.foreground = patch.foreground
  }
  if (patch.customVars !== undefined) {
    if (patch.customVars === null) delete next.customVars
    else next.customVars = { ...base.customVars, ...patch.customVars }
  }

  return next
}

export function buildLiveThemeVars(theme: ArtifactTheme): {
  readonly vars: Record<string, string>
  readonly appearance: ThemeAppearance
} {
  const appearance = resolveAppearance(theme.mode)
  const density = theme.density ?? "comfortable"
  const corners = parseRadiusPx(theme.radius)
  const fontId = detectFontId(theme)
  const coreVars = resolveThemeVars(
    {
      designSystem: "default",
      palette: theme.palette || DEFAULT_PALETTE_ID,
      pageColor: "default",
      font: fontId,
      corners,
      textSize: density === "compact" ? "sm" : density === "spacious" ? "lg" : "md",
    },
    appearance,
  )

  const radiusValue = `${corners}px`
  const fontSans = theme.fontSans || coreVars["--art-font"]!
  const fontMono = theme.fontMono || coreVars["--art-mono"]!
  const accent = theme.accent || coreVars["--art-chart-1"]!
  const fg = theme.foreground || coreVars["--art-text"]!
  const bg = theme.background || coreVars["--art-bg"]!
  const surface = theme.surface || coreVars["--art-surface"]!

  const vars: Record<string, string> = {
    ...coreVars,
    "--art-bg": bg,
    "--art-surface": surface,
    "--art-text": fg,
    "--art-fg": fg,
    "--art-fg-muted": coreVars["--art-muted"]!,
    "--art-accent": accent,
    "--art-ring": accent,
    "--art-radius": radiusValue,
    "--art-radius-sm": `${Math.max(0, Math.round(corners * 0.6))}px`,
    "--art-font-sans": fontSans,
    "--art-font-mono": fontMono,
    "--artifact-bg": bg,
    "--artifact-surface": surface,
    "--artifact-fg": fg,
    "--artifact-fg-muted": coreVars["--art-muted"]!,
    "--artifact-border": coreVars["--art-border"]!,
    "--artifact-accent": accent,
    "--artifact-radius": radiusValue,
    "--artifact-font-sans": fontSans,
    "--artifact-font-mono": fontMono,
    "--artifact-chart-1": coreVars["--art-chart-1"]!,
    "--artifact-chart-2": coreVars["--art-chart-2"]!,
    "--artifact-chart-3": coreVars["--art-chart-3"]!,
    "--artifact-chart-4": coreVars["--art-chart-4"]!,
    "--artifact-chart-5": coreVars["--art-chart-5"]!,
    "--artifact-pad": DENSITY_PADDING[density],
    ...theme.customVars,
  }

  return { vars, appearance }
}

interface SourceEntry {
  readonly id: string
  readonly name: string
  readonly kind: "source" | "formula"
  readonly subtitle: string
  readonly code?: string
  readonly description?: string
  readonly columns: readonly string[]
  readonly rows: readonly Record<string, unknown>[]
  readonly rawResult?: unknown
  readonly rowCount?: number
  readonly durationMs?: number
  readonly cached?: boolean
  readonly error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeRows(value: unknown): {
  readonly columns: readonly string[]
  readonly rows: readonly Record<string, unknown>[]
  readonly rawResult: unknown
} {
  if (isRecord(value) && Array.isArray(value.rows)) {
    const rows = value.rows.filter(isRecord)
    const columns = Array.isArray(value.columns)
      ? value.columns.filter((c): c is string => typeof c === "string")
      : [...new Set(rows.flatMap((row) => Object.keys(row)))]
    return { columns, rows, rawResult: value }
  }
  if (Array.isArray(value) && value.length > 0 && value.every(isRecord)) {
    const columns = [...new Set(value.flatMap((row) => Object.keys(row)))]
    return { columns, rows: value, rawResult: value }
  }
  return { columns: [], rows: [], rawResult: value }
}

function formatPreviewJson(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2) ?? String(value)
    return text.length > MAX_JSON_PREVIEW_CHARS
      ? `${text.slice(0, MAX_JSON_PREVIEW_CHARS)}\n…`
      : text
  } catch {
    return String(value)
  }
}

function extractEntries(artifact: ArtifactRecord | null): readonly SourceEntry[] {
  if (!artifact) return []
  const manifest = isRecord(artifact.manifest) ? artifact.manifest : {}
  const provenance = isRecord(artifact.provenance) ? artifact.provenance : {}
  const data = isRecord(manifest.data) ? manifest.data : {}
  const entries: SourceEntry[] = []
  const seen = new Set<string>()

  const lookupResult = (id: string) => {
    const prov = provenance[id]
    const raw = prov !== undefined ? prov : data[id]
    const table = normalizeRows(raw)
    const meta = isRecord(prov) ? prov : {}
    return {
      columns: table.columns,
      rows: table.rows,
      rawResult: table.rawResult,
      rowCount:
        typeof meta.rowCount === "number"
          ? meta.rowCount
          : table.rows.length > 0
            ? table.rows.length
            : undefined,
      durationMs: typeof meta.durationMs === "number" ? meta.durationMs : undefined,
      cached: typeof meta.cached === "boolean" ? meta.cached : undefined,
      error: typeof meta.error === "string" ? meta.error : undefined,
    }
  }

  const rawSources = Array.isArray(manifest.sources) ? manifest.sources : []
  for (const raw of rawSources) {
    if (!isRecord(raw) || typeof raw.id !== "string") continue
    seen.add(raw.id)
    const sourceKind = typeof raw.kind === "string" ? raw.kind : "inline"
    const detail =
      typeof raw.url === "string"
        ? raw.url
        : typeof raw.path === "string"
          ? raw.path
          : typeof raw.server === "string" && typeof raw.tool === "string"
            ? `${raw.server}.${raw.tool}`
            : sourceKind
    entries.push({
      id: raw.id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name : raw.id,
      kind: "source",
      subtitle: `${sourceKind} · ${detail}`,
      code:
        typeof raw.url === "string"
          ? `GET ${raw.url}`
          : typeof raw.path === "string"
            ? `workspace:${raw.path}`
            : typeof raw.server === "string"
              ? `${raw.server}.${String(raw.tool ?? "")}(${raw.args ? JSON.stringify(raw.args) : ""})`
              : undefined,
      description: typeof raw.description === "string" ? raw.description : undefined,
      ...lookupResult(raw.id),
    })
  }

  const rawFormulas = Array.isArray(manifest.formulas) ? manifest.formulas : []
  for (const raw of rawFormulas) {
    if (!isRecord(raw) || typeof raw.id !== "string") continue
    seen.add(raw.id)
    const inputs = Array.isArray(raw.inputs)
      ? raw.inputs.filter((item): item is string => typeof item === "string")
      : []
    entries.push({
      id: raw.id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name : raw.id,
      kind: "formula",
      subtitle: inputs.length > 0 ? `Formula ← ${inputs.join(", ")}` : "Formula",
      code: typeof raw.code === "string" ? raw.code : undefined,
      description: typeof raw.description === "string" ? raw.description : undefined,
      ...lookupResult(raw.id),
    })
  }

  for (const key of Object.keys({ ...provenance, ...data })) {
    if (seen.has(key)) continue
    seen.add(key)
    const result = lookupResult(key)
    const prov = provenance[key]
    const meta = isRecord(prov) ? prov : {}
    entries.push({
      id: key,
      name: typeof meta.name === "string" && meta.name.trim() ? meta.name : key,
      kind: meta.kind === "formula" ? "formula" : "source",
      subtitle: meta.kind === "formula" ? "Formula" : "Dataset",
      ...result,
    })
  }

  return entries
}

function CopyCodeButton({ text }: { readonly text: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | undefined>(undefined)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      window.clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
  }, [])

  return (
    <IconButton
      size="icon-xs"
      variant="ghost-muted"
      label={copied ? "Copied" : "Copy formula"}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          if (!mountedRef.current) return
          setCopied(true)
          window.clearTimeout(timerRef.current)
          timerRef.current = window.setTimeout(() => {
            timerRef.current = undefined
            setCopied(false)
          }, 1800)
        })
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </IconButton>
  )
}

function ProvenanceDrawer({
  open,
  onClose,
  artifact,
  inspected,
  onClearInspect,
  onSelectSource,
  refreshPolicy,
  onRefreshPolicyChange,
  onRefreshNow,
  refreshing,
}: {
  readonly open: boolean
  readonly onClose: () => void
  readonly artifact: ArtifactRecord | null
  readonly inspected: ArtifactInspectMessage | null
  readonly onClearInspect?: () => void
  readonly onSelectSource?: (sourceId: string) => void
  readonly refreshPolicy: ArtifactRefreshPolicy
  readonly onRefreshPolicyChange?: (policy: ArtifactRefreshPolicy) => void
  readonly onRefreshNow?: () => void
  readonly refreshing?: boolean
}) {
  const entries = useMemo(() => extractEntries(artifact), [artifact])
  const [expandedId, setExpandedId] = useState<string | null>(null)

  useEffect(() => {
    if (inspected?.source) {
      setExpandedId(inspected.source)
    }
  }, [inspected?.source])

  useEffect(() => {
    if (open && expandedId === null && entries[0]) {
      setExpandedId(entries[0].id)
    }
  }, [open, expandedId, entries])

  if (!open) return null

  const refreshLabel =
    REFRESH_OPTIONS.find((opt) => opt.value === refreshPolicy)?.label ?? "On each visit"

  return (
    <section
      aria-label="Artifact sources and formulas"
      className="flex max-h-[46%] min-h-48 flex-none flex-col border-t border-line bg-surface-1"
    >
      <div className="flex h-9 flex-none items-center justify-between gap-2 border-b border-hairline px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Layers className="size-3.5 shrink-0 text-secondary" />
          <span className="text-footnote font-medium text-primary">Sources</span>
          <span className="rounded-full bg-neutral px-1.5 py-0.5 text-2xs font-control text-secondary tabular-nums">
            {entries.length}
          </span>
          {inspected && (
            <span className="flex min-w-0 items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 font-mono text-2xs text-accent">
              <span className="truncate">
                {inspected.source}[{inspected.row}].{inspected.col}
              </span>
              {onClearInspect && (
                <button
                  type="button"
                  aria-label="Clear inspected cell"
                  onClick={onClearInspect}
                  className="grid size-3.5 cursor-pointer place-items-center rounded-xs hover:bg-fill-ghost-hover"
                >
                  <X className="size-2.5" />
                </button>
              )}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Menu>
            <MenuTrigger
              aria-label="Load new data cadence"
              className={buttonClass("ghost-muted", "xs", "gap-1 text-caption")}
            >
              <Clock className="size-3.5" />
              <span className="truncate">{refreshLabel}</span>
              <ChevronDown className="size-3" />
            </MenuTrigger>
            <MenuContent side="top" align="end">
              {REFRESH_OPTIONS.map((option) => (
                <MenuItem
                  key={option.value}
                  onClick={() => onRefreshPolicyChange?.(option.value)}
                >
                  <span className="grid size-4 place-items-center">
                    {refreshPolicy === option.value && (
                      <Check className="size-3.5 text-accent" />
                    )}
                  </span>
                  <span className="flex-1">{option.label}</span>
                </MenuItem>
              ))}
              {onRefreshNow && (
                <>
                  <MenuSeparator />
                  <MenuItem disabled={refreshing} onClick={onRefreshNow}>
                    <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
                    <span className="flex-1">Refresh now</span>
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>

          <IconButton
            size="icon-xs"
            variant="ghost-muted"
            label="Close sources"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </IconButton>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-1.5 p-2.5">
          {inspected && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-accent bg-surface-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-caption text-secondary">
                  <span className="font-mono text-accent">{inspected.source}</span>
                  <span>·</span>
                  <span className="tabular-nums">row {inspected.row}</span>
                  <span>·</span>
                  <span className="font-mono">{inspected.col}</span>
                </div>
                <div className="mt-0.5 truncate text-body font-medium text-primary tabular-nums">
                  {inspected.formatted || String(inspected.value ?? "—")}
                </div>
              </div>
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  setExpandedId(inspected.source)
                  onSelectSource?.(inspected.source)
                }}
              >
                Inspect
              </Button>
            </div>
          )}

          {entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1 px-4 py-6 text-center">
              <span className="text-footnote font-control text-secondary">
                No sources recorded
              </span>
              <span className="text-caption text-muted">
                Data sources and formulas backing this artifact will appear here.
              </span>
            </div>
          ) : (
            entries.map((entry) => {
              const isOpen = expandedId === entry.id
              const isInspectedSource = inspected?.source === entry.id
              return (
                <Collapsible
                  key={entry.id}
                  open={isOpen}
                  onOpenChange={(nextOpen) => {
                    setExpandedId(nextOpen ? entry.id : null)
                    if (nextOpen) onSelectSource?.(entry.id)
                  }}
                  className={cn(
                    "overflow-hidden rounded-lg border transition-[border-color,background-color] duration-fast",
                    isInspectedSource
                      ? "border-accent bg-surface-2"
                      : "border-hairline bg-surface-0",
                  )}
                >
                  <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-2 px-2.5 py-2 text-start outline-none hover:bg-fill-ghost-hover focus-visible:shadow-focus">
                    {isOpen ? (
                      <ChevronDown className="size-3.5 shrink-0 text-secondary" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-secondary" />
                    )}
                    {entry.kind === "formula" ? (
                      <Code2 className="size-3.5 shrink-0 text-secondary" />
                    ) : (
                      <Layers className="size-3.5 shrink-0 text-secondary" />
                    )}
                    <span className="min-w-0 flex-1 truncate text-footnote font-control text-primary">
                      {entry.name}
                    </span>
                    <span className="hidden truncate text-caption text-muted sm:inline">
                      {entry.subtitle}
                    </span>
                    {entry.error && (
                      <span className="rounded-sm bg-danger px-1.5 py-0.5 text-2xs font-control text-danger">
                        Error
                      </span>
                    )}
                    {!entry.error && entry.rowCount !== undefined && (
                      <span className="shrink-0 text-caption text-muted tabular-nums">
                        {entry.rowCount} {entry.rowCount === 1 ? "row" : "rows"}
                      </span>
                    )}
                  </CollapsibleTrigger>

                  <CollapsiblePanel>
                    <div className="flex flex-col gap-2.5 border-t border-hairline bg-surface-1 px-3 py-2.5">
                      {entry.description && (
                        <p className="m-0 text-caption text-secondary">{entry.description}</p>
                      )}

                      {entry.code && (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-2xs font-medium tracking-wide text-muted uppercase">
                              {entry.kind === "formula" ? "Formula" : "Source"}
                            </span>
                            <CopyCodeButton text={entry.code} />
                          </div>
                          <pre className="m-0 overflow-x-auto rounded-md border border-hairline bg-code p-2 font-mono text-caption text-primary">
                            <code>{entry.code}</code>
                          </pre>
                        </div>
                      )}

                      {entry.error && (
                        <div className="flex items-start gap-2 rounded-md border border-danger bg-danger px-2.5 py-2 text-caption text-danger">
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          <span className="min-w-0 wrap-anywhere">{entry.error}</span>
                        </div>
                      )}

                      <div className="flex flex-col gap-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-2xs font-medium tracking-wide text-muted uppercase">
                            Result
                          </span>
                          {entry.durationMs !== undefined && (
                            <span className="text-2xs text-muted tabular-nums">
                              {entry.durationMs}ms{entry.cached ? " · cached" : ""}
                            </span>
                          )}
                        </div>

                        {entry.columns.length > 0 && entry.rows.length > 0 ? (
                          <>
                            <div className="overflow-x-auto rounded-md border border-hairline bg-surface-0">
                              <table className="w-full border-collapse text-caption">
                                <thead>
                                  <tr className="border-b border-hairline bg-surface-2">
                                    {entry.columns.map((col) => (
                                      <th
                                        key={col}
                                        className="px-2 py-1 text-start font-medium whitespace-nowrap text-secondary"
                                      >
                                        {col}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {entry.rows.slice(0, MAX_PREVIEW_ROWS).map((row, rowIndex) => {
                                    const hitRow =
                                      isInspectedSource && inspected?.row === rowIndex
                                    return (
                                      <tr
                                        key={rowIndex}
                                        className={cn(
                                          "border-b border-hairline last:border-b-0",
                                          hitRow && "bg-accent",
                                        )}
                                      >
                                        {entry.columns.map((col) => {
                                          const hitCell = hitRow && inspected?.col === col
                                          const rawVal = row[col]
                                          return (
                                            <td
                                              key={col}
                                              className={cn(
                                                "max-w-44 truncate px-2 py-1 text-primary tabular-nums",
                                                hitCell && "font-medium text-accent",
                                              )}
                                            >
                                              {rawVal === null || rawVal === undefined
                                                ? "—"
                                                : typeof rawVal === "object"
                                                  ? JSON.stringify(rawVal)
                                                  : String(rawVal)}
                                            </td>
                                          )
                                        })}
                                      </tr>
                                    )
                                  })}
                                </tbody>
                              </table>
                            </div>
                            {entry.rows.length > MAX_PREVIEW_ROWS && (
                              <span className="text-2xs text-muted tabular-nums">
                                Showing {MAX_PREVIEW_ROWS} of {entry.rows.length} rows
                              </span>
                            )}
                          </>
                        ) : entry.rawResult !== undefined ? (
                          <pre className="m-0 max-h-40 overflow-auto rounded-md border border-hairline bg-code p-2 font-mono text-caption text-primary">
                            <code>{formatPreviewJson(entry.rawResult)}</code>
                          </pre>
                        ) : (
                          <span className="text-caption text-muted">No result data yet.</span>
                        )}
                      </div>
                    </div>
                  </CollapsiblePanel>
                </Collapsible>
              )
            })
          )}
        </div>
      </ScrollArea>
    </section>
  )
}

function ThemePopover({
  theme,
  onChange,
  disabled,
}: {
  readonly theme: ArtifactTheme
  readonly onChange: (patch: ArtifactThemePatch) => void
  readonly disabled?: boolean
}) {
  const appearance = resolveAppearance(theme.mode)
  const activePalette = theme.palette || DEFAULT_PALETTE_ID
  const activeMode = theme.mode ?? "auto"
  const activeDensity = theme.density ?? "comfortable"
  const radiusPx = parseRadiusPx(theme.radius)
  const activeFont = detectFontId(theme)

  const handleReset = () => {
    onChange({
      palette: DEFAULT_PALETTE_ID,
      mode: "auto",
      density: "comfortable",
      radius: "8px",
      fontSans: null,
      fontMono: null,
      accent: null,
      background: null,
      surface: null,
      foreground: null,
    })
  }

  return (
    <Popover>
      <PopoverTrigger
        disabled={disabled}
        title="Customize theme"
        aria-label="Customize theme"
        className={buttonClass(
          "ghost-muted",
          "icon-xs",
          "aria-expanded:bg-fill-ghost-selected aria-expanded:text-primary",
        )}
      >
        <Palette className="size-4" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" width="md" padding="compact">
        <div className="flex flex-col gap-3.5 py-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-footnote font-medium text-primary">Theme</span>
            <Button size="xs" variant="ghost-muted" onClick={handleReset}>
              Reset
            </Button>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-secondary">Palette</span>
            <div className="grid grid-cols-2 gap-1.5">
              {PALETTE_ORDER.map((id) => {
                const preset = CHART_PALETTES[id]
                const selected = activePalette === id
                const colors = preset?.[appearance]
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onChange({ palette: id })}
                    className={cn(
                      "flex cursor-pointer flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-start outline-none transition-[background-color,border-color] duration-fast focus-visible:shadow-focus",
                      selected
                        ? "border-accent bg-fill-ghost-selected"
                        : "border-hairline bg-surface-1 hover:bg-fill-ghost-hover",
                    )}
                  >
                    <span className="flex items-center justify-between gap-1">
                      <span className="truncate text-caption font-control text-primary">
                        {preset?.label ?? id}
                      </span>
                      {selected && <Check className="size-3 shrink-0 text-accent" />}
                    </span>
                    <span className="flex items-center gap-1" aria-hidden="true">
                      {SWATCH_KEYS.map((key) => (
                        <span
                          key={key}
                          className="h-2.5 flex-1 rounded-xs"
                          style={{ background: colors?.[key] }}
                        />
                      ))}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-secondary">Appearance</span>
            <div
              role="radiogroup"
              aria-label="Appearance"
              data-size="sm"
              className="inline-flex h-control w-full items-stretch rounded bg-neutral p-px"
            >
              {(
                [
                  ["auto", "Auto"],
                  ["dark", "Dark"],
                  ["light", "Light"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={activeMode === m}
                  onClick={() => onChange({ mode: m })}
                  className={cn(
                    "relative inline-flex h-full flex-1 cursor-pointer items-center justify-center rounded-[calc(var(--cds-radius)-2px)] px-2.5 text-body font-control outline-none transition-colors duration-fast focus-visible:shadow-focus",
                    activeMode === m
                      ? "bg-fill-secondary text-primary shadow-card-ring"
                      : "text-secondary hover:text-primary",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-secondary">Density</span>
            <div
              role="radiogroup"
              aria-label="Density"
              data-size="sm"
              className="inline-flex h-control w-full items-stretch rounded bg-neutral p-px"
            >
              {(
                [
                  ["compact", "Compact"],
                  ["comfortable", "Default"],
                  ["spacious", "Spacious"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  role="radio"
                  aria-checked={activeDensity === val}
                  onClick={() => onChange({ density: val })}
                  className={cn(
                    "relative inline-flex h-full flex-1 cursor-pointer items-center justify-center rounded-[calc(var(--cds-radius)-2px)] px-2.5 text-body font-control outline-none transition-colors duration-fast focus-visible:shadow-focus",
                    activeDensity === val
                      ? "bg-fill-secondary text-primary shadow-card-ring"
                      : "text-secondary hover:text-primary",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-medium text-secondary">Corners</span>
              <span className="text-caption text-muted tabular-nums">{radiusPx}px</span>
            </div>
            <Slider
              label="Corner radius"
              min={0}
              max={20}
              step={1}
              value={radiusPx}
              onValueChange={(value) => onChange({ radius: `${Math.round(value)}px` })}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-caption font-medium text-secondary">Typography</span>
            <div className="flex flex-wrap gap-1">
              {FONT_ORDER.map((id) => {
                const preset = FONT_PRESETS[id]
                const selected = activeFont === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      if (!preset) return
                      onChange(
                        id === "default"
                          ? { fontSans: null, fontMono: null }
                          : { fontSans: preset.sans, fontMono: preset.mono },
                      )
                    }}
                    className={cn(
                      "cursor-pointer rounded-md border px-2 py-1 text-caption font-control outline-none transition-[background-color,border-color,color] duration-fast focus-visible:shadow-focus",
                      selected
                        ? "border-accent bg-fill-ghost-selected text-primary"
                        : "border-hairline bg-surface-1 text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                    )}
                  >
                    {preset?.label ?? id}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function ArtifactPane({
  tabId,
  artifactId,
  fallbackTitle,
}: {
  readonly tabId: string
  readonly artifactId: string
  readonly fallbackTitle: string
}) {
  const { data: allArtifacts = [] } = useArtifactsQuery()
  const detailQuery = useArtifactDetailQuery(artifactId)
  const versionsQuery = useArtifactVersionsQuery(artifactId)
  const refreshArtifact = useRefreshArtifactMutation()
  const updateTheme = useUpdateArtifactThemeMutation()
  const rollbackArtifact = useRollbackArtifactMutation()
  const deleteArtifact = useDeleteArtifactMutation()

  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)
  const closeRightTab = useWorkspaceStore((s) => s.closeRightTab)
  const setPageDataAttachment = useWorkspaceStore((s) => s.setPageDataAttachment)

  const summary = allArtifacts.find((a) => a.id === artifactId)
  const record = detailQuery.data ?? null
  const versions = versionsQuery.data ?? []

  const title = record?.title || summary?.title || fallbackTitle || "Artifact"
  const artifactKind = record?.kind || summary?.kind || "page"
  const artifactSlug = record?.slug || summary?.slug
  const latestVersion =
    record?.publishedVersion ?? summary?.publishedVersion ?? versions[0]?.version ?? 0
  const updatedAt = record?.updatedAt ?? summary?.updatedAt ?? 0
  const refreshPolicy: ArtifactRefreshPolicy =
    record?.refreshPolicy ?? summary?.refreshPolicy ?? "on-visit"

  const [selectedVersion, setSelectedVersion] = useState<number | null>(null)
  const [manualRev, setManualRev] = useState(0)
  const [themeOverride, setThemeOverride] = useState<ArtifactTheme | null>(null)
  const [mode, setMode] = useState<ArtifactMode>("view")
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [inspected, setInspected] = useState<ArtifactInspectMessage | null>(null)

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const bridgeRef = useRef<HostBridge | null>(null)
  const themeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pendingPatchRef = useRef<ArtifactThemePatch>({})
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const effectiveTheme: ArtifactTheme = themeOverride ?? {
    ...DEFAULT_THEME,
    ...(record?.theme ?? summary?.theme),
  }
  const effectiveThemeRef = useRef(effectiveTheme)
  effectiveThemeRef.current = effectiveTheme

  const modeRef = useRef(mode)
  modeRef.current = mode

  const metaRef = useRef({ title, artifactKind, artifactSlug, selectedVersion, latestVersion })
  metaRef.current = { title, artifactKind, artifactSlug, selectedVersion, latestVersion }

  useEffect(() => {
    setSelectedVersion(null)
    setManualRev(0)
    setThemeOverride(null)
    setMode("view")
    setInspected(null)
    pendingPatchRef.current = {}
    clearTimeout(themeTimerRef.current)
  }, [artifactId])

  useEffect(() => {
    return () => {
      clearTimeout(themeTimerRef.current)
      clearTimeout(copiedTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe) return
    const bridge = createHostBridge(iframe, {
      onReady: () => {
        const live = buildLiveThemeVars(effectiveThemeRef.current)
        bridge.setTheme(live.vars, live.appearance)
        bridge.setMode(modeRef.current)
      },
      onInspect: (msg) => {
        setInspected(msg)
        setSourcesOpen(true)
      },
      onRequestAgent: (msg) => {
        const meta = metaRef.current
        if (msg.pageData) {
          setPageDataAttachment(msg.pageData)
        } else {
          const payload: PageDataPayload = {
            artifactId,
            slug: meta.artifactSlug,
            title: msg.title || meta.title,
            kind: meta.artifactKind,
            version:
              meta.selectedVersion ??
              (meta.latestVersion > 0 ? meta.latestVersion : undefined),
            writeTo: msg.draftPath,
            selectionKind: msg.selectedText ? "text" : "element",
            text: msg.prompt || msg.request || msg.selectedText || meta.title,
          }
          setPageDataAttachment(payload)
        }
        pushAppToast({
          type: "info",
          title: "Attached to chat",
          description: msg.title || meta.title,
        })
      },
    })
    bridgeRef.current = bridge
    return () => {
      bridge.destroy()
      bridgeRef.current = null
    }
  }, [artifactId, setPageDataAttachment])

  useEffect(() => {
    bridgeRef.current?.setMode(mode)
  }, [mode])

  const cacheKey = `${latestVersion}-${updatedAt}-${manualRev}`
  const iframeSrc = artifactUrlFor(artifactId, selectedVersion, cacheKey)
  const viewingHistorical = selectedVersion !== null && selectedVersion !== latestVersion
  const externalUrl = artifactUrlFor(artifactId, selectedVersion)

  const handleThemeChange = (patch: ArtifactThemePatch) => {
    const merged = mergeArtifactTheme(effectiveTheme, patch)
    setThemeOverride(merged)
    const live = buildLiveThemeVars(merged)
    bridgeRef.current?.setTheme(live.vars, live.appearance)

    pendingPatchRef.current = { ...pendingPatchRef.current, ...patch }
    clearTimeout(themeTimerRef.current)
    themeTimerRef.current = setTimeout(() => {
      const toSave = pendingPatchRef.current
      pendingPatchRef.current = {}
      updateTheme.mutate(
        { artifactId, theme: toSave },
        {
          onError: () => {
            pushAppToast({
              type: "error",
              title: "Couldn’t save theme changes.",
            })
          },
        },
      )
    }, 350)
  }

  const toggleInspect = () => {
    const opening = !sourcesOpen || mode !== "inspect"
    setSourcesOpen(opening)
    setMode(opening ? "inspect" : "view")
  }

  const toggleSelect = () => {
    setMode((current) => (current === "select" ? "view" : "select"))
  }

  const handleRefresh = () => {
    if (refreshArtifact.isPending) return
    refreshArtifact.mutate(artifactId, {
      onSuccess: () => {
        setManualRev((n) => n + 1)
        pushAppToast({ type: "success", title: "Artifact refreshed" })
      },
      onError: () => {
        pushAppToast({ type: "error", title: "Couldn’t refresh artifact data." })
      },
    })
  }

  const handleRollback = (version: number) => {
    if (rollbackArtifact.isPending) return
    rollbackArtifact.mutate(
      { artifactId, version },
      {
        onSuccess: () => {
          setSelectedVersion(null)
          setManualRev((n) => n + 1)
          pushAppToast({ type: "success", title: `Restored v${version}` })
        },
        onError: () => {
          pushAppToast({
            type: "error",
            title: `Couldn’t restore version v${version}.`,
          })
        },
      },
    )
  }

  const handleCopyLink = () => {
    const fullUrl =
      typeof location !== "undefined" ? `${location.origin}${externalUrl}` : externalUrl
    void navigator.clipboard?.writeText(fullUrl).then(
      () => {
        setCopiedLink(true)
        clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = setTimeout(() => setCopiedLink(false), 1800)
        pushAppToast({ type: "success", title: "Link copied" })
      },
      () => pushAppToast({ type: "error", title: "Couldn’t copy link." }),
    )
  }

  const handleOpenExternal = () => {
    window.open(externalUrl, "_blank", "noopener,noreferrer")
  }

  const handleDelete = () => {
    deleteArtifact.mutate(artifactId, {
      onSuccess: () => {
        closeRightTab(tabId)
        pushAppToast({ type: "info", title: `Deleted "${title}"` })
      },
      onError: () => {
        pushAppToast({ type: "error", title: "Couldn’t delete artifact" })
      },
    })
  }

  const handleIframeLoad = () => {
    const live = buildLiveThemeVars(effectiveThemeRef.current)
    bridgeRef.current?.setTheme(live.vars, live.appearance)
    bridgeRef.current?.setMode(modeRef.current)
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-0">
      <header className="flex h-10 min-w-0 flex-none items-center justify-between gap-1.5 border-b border-hairline bg-surface-1 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <IconButton
            size="icon-xs"
            variant="ghost-muted"
            label="Back to Files"
            onClick={() => selectRightTab("files")}
          >
            <ChevronLeft className="size-4" />
          </IconButton>
          <span
            className="min-w-0 truncate text-body font-control text-primary"
            title={title}
          >
            {title}
          </span>
          {viewingHistorical && (
            <span className="shrink-0 rounded-md bg-warning px-1.5 py-0.5 text-2xs font-control text-warning tabular-nums">
              v{selectedVersion}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {viewingHistorical && selectedVersion !== null && (
            <Button
              size="xs"
              variant="secondary"
              disabled={rollbackArtifact.isPending}
              onClick={() => handleRollback(selectedVersion)}
              className="me-1"
            >
              <RotateCcw className="size-3.5" />
              Restore this version
            </Button>
          )}

          <Menu>
            <MenuTrigger
              aria-label="Version history"
              className={buttonClass("ghost-muted", "xs", "gap-1 px-2 text-caption tabular-nums")}
            >
              <span>{selectedVersion === null ? "Latest" : `v${selectedVersion}`}</span>
              <ChevronDown className="size-3" />
            </MenuTrigger>
            <MenuContent side="bottom" align="end">
              <MenuItem onClick={() => setSelectedVersion(null)}>
                <span className="grid size-4 place-items-center">
                  {selectedVersion === null && <Check className="size-3.5 text-accent" />}
                </span>
                <span className="flex-1">
                  Latest{latestVersion > 0 ? ` (v${latestVersion})` : ""}
                </span>
              </MenuItem>
              {versions.map((checkpoint) => (
                <MenuItem
                  key={checkpoint.version}
                  onClick={() => setSelectedVersion(checkpoint.version)}
                >
                  <span className="grid size-4 place-items-center">
                    {selectedVersion === checkpoint.version && (
                      <Check className="size-3.5 text-accent" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    v{checkpoint.version}
                    {checkpoint.summary ? ` · ${checkpoint.summary}` : ""}
                  </span>
                  {checkpoint.createdAt > 0 && (
                    <span className="ms-auto ps-2 text-2xs text-muted tabular-nums">
                      {shortTime(checkpoint.createdAt)}
                    </span>
                  )}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>

          <ThemePopover
            theme={effectiveTheme}
            onChange={handleThemeChange}
            disabled={viewingHistorical}
          />

          <TooltipLabel label="Inspect sources">
            <button
              type="button"
              aria-label="Inspect sources"
              aria-pressed={sourcesOpen || mode === "inspect"}
              onClick={toggleInspect}
              className={buttonClass("ghost-muted", "icon-xs")}
            >
              <Layers className="size-4" />
            </button>
          </TooltipLabel>

          <TooltipLabel label="Select to ask Tock">
            <button
              type="button"
              aria-label="Select to ask Tock"
              aria-pressed={mode === "select"}
              onClick={toggleSelect}
              className={buttonClass("ghost-muted", "icon-xs")}
            >
              <Sparkles className="size-4" />
            </button>
          </TooltipLabel>

          <Menu>
            <MenuTrigger
              aria-label="More artifact actions"
              className={buttonClass("ghost-muted", "icon-xs")}
            >
              <MoreHorizontal className="size-4" />
            </MenuTrigger>
            <MenuContent side="bottom" align="end" width="content">
              <MenuItem onClick={toggleInspect}>
                <Layers className="size-4" />
                <span>{sourcesOpen ? "Hide sources" : "Inspect sources"}</span>
              </MenuItem>
              <MenuItem onClick={handleRefresh} disabled={refreshArtifact.isPending}>
                <RefreshCw
                  className={cn("size-4", refreshArtifact.isPending && "animate-spin")}
                />
                <span>Refresh data</span>
              </MenuItem>
              <MenuItem onClick={handleCopyLink}>
                {copiedLink ? <Check className="size-4" /> : <Link2 className="size-4" />}
                <span>{copiedLink ? "Link copied" : "Copy link"}</span>
              </MenuItem>
              <MenuItem onClick={handleOpenExternal}>
                <ExternalLink className="size-4" />
                <span>Open in new tab</span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                disabled={deleteArtifact.isPending}
                onClick={handleDelete}
              >
                <Trash2 className="size-4" />
                <span>Delete</span>
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </header>

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <iframe
          ref={iframeRef}
          src={iframeSrc}
          title={title}
          sandbox="allow-scripts allow-same-origin allow-downloads allow-popups"
          onLoad={handleIframeLoad}
          className="min-h-0 w-full flex-1 border-0 bg-surface-0"
        />

        <ProvenanceDrawer
          open={sourcesOpen}
          onClose={() => {
            setSourcesOpen(false)
            if (mode === "inspect") setMode("view")
          }}
          artifact={record}
          inspected={inspected}
          onClearInspect={() => setInspected(null)}
          onSelectSource={(sourceId) => {
            bridgeRef.current?.highlight({ source: sourceId })
          }}
          refreshPolicy={refreshPolicy}
          onRefreshPolicyChange={(policy) => {
            if (policy === refreshPolicy) return
            pushAppToast({
              type: "info",
              title: "Refresh cadence is managed by the artifact",
              description: "Ask Tock in chat to change this artifact’s refresh schedule.",
            })
          }}
          onRefreshNow={handleRefresh}
          refreshing={refreshArtifact.isPending}
        />
      </div>
    </div>
  )
}

function FilePane({
  tab,
  renderMarkdown,
}: {
  readonly tab: RightSidebarTab
  readonly renderMarkdown?: (markdown: string) => ReactNode
}) {
  const selectRightTab = useWorkspaceStore((s) => s.selectRightTab)
  const [copiedPath, setCopiedPath] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    return () => clearTimeout(copiedTimerRef.current)
  }, [])

  const filePath = tab.filePath ?? ""
  const fileUrl = tab.fileUrl ?? ""
  const fileName =
    tab.title ||
    (filePath || fileUrl).split("/").filter(Boolean).at(-1) ||
    "File"

  const kind = tab.fileKind ?? fileKindFromName(fileName, tab.mime)
  const isMd = isMarkdownFile(fileName, tab.mime)
  const isMedia = kind === "image" || kind === "pdf" || kind === "video"

  const workspaceQuery = useWorkspaceFileQuery(filePath || undefined)
  const storedTextQuery = useStoredFileTextQuery(
    fileUrl || undefined,
    !filePath && Boolean(fileUrl) && !isMedia,
  )

  const content = filePath ? workspaceQuery.data : storedTextQuery.data
  const initialLoading = filePath
    ? workspaceQuery.isPending && workspaceQuery.data === undefined
    : !isMedia &&
      Boolean(fileUrl) &&
      storedTextQuery.isPending &&
      storedTextQuery.data === undefined
  const isRefreshing = filePath
    ? workspaceQuery.isFetching && workspaceQuery.data !== undefined
    : storedTextQuery.isFetching && storedTextQuery.data !== undefined
  const error = filePath ? workspaceQuery.error : storedTextQuery.error

  const handleCopyPath = () => {
    const target = filePath || fileUrl || fileName
    void navigator.clipboard?.writeText(target).then(
      () => {
        setCopiedPath(true)
        clearTimeout(copiedTimerRef.current)
        copiedTimerRef.current = setTimeout(() => setCopiedPath(false), 1800)
        pushAppToast({ type: "success", title: "Path copied" })
      },
      () => pushAppToast({ type: "error", title: "Couldn’t copy path." }),
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-0">
      <header className="flex h-10 min-w-0 flex-none items-center justify-between gap-1.5 border-b border-hairline bg-surface-1 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <IconButton
            size="icon-xs"
            variant="ghost-muted"
            label="Back to Files"
            onClick={() => selectRightTab("files")}
          >
            <ChevronLeft className="size-4" />
          </IconButton>
          {kind === "image" ? (
            <ImageIcon className="size-4 shrink-0 text-secondary" />
          ) : kind === "doc" || kind === "pdf" || kind === "code" ? (
            <FileText className="size-4 shrink-0 text-secondary" />
          ) : (
            <File className="size-4 shrink-0 text-secondary" />
          )}
          <span
            className="min-w-0 truncate text-body font-control text-primary"
            title={filePath || fileName}
          >
            {fileName}
          </span>
          {isRefreshing && (
            <span
              title="Updating live…"
              className="size-1.5 shrink-0 animate-pulse rounded-full bg-fill-accent"
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton
            size="icon-xs"
            variant="ghost-muted"
            label={copiedPath ? "Path copied" : "Copy path"}
            onClick={handleCopyPath}
          >
            {copiedPath ? <Check className="size-4" /> : <Copy className="size-4" />}
          </IconButton>
          {fileUrl && (
            <IconButton
              size="icon-xs"
              variant="ghost-muted"
              label="Open raw"
              onClick={() => window.open(fileUrl, "_blank", "noopener,noreferrer")}
            >
              <ExternalLink className="size-4" />
            </IconButton>
          )}
        </div>
      </header>

      {kind === "image" && fileUrl ? (
        <ScrollArea className="min-h-0 flex-1">
          <div className="grid min-h-full place-items-center p-6">
            <img
              src={fileUrl}
              alt={fileName}
              className="max-h-full max-w-full rounded-lg border border-hairline object-contain shadow-sm"
            />
          </div>
        </ScrollArea>
      ) : kind === "pdf" && fileUrl ? (
        <iframe
          src={fileUrl}
          title={fileName}
          className="min-h-0 w-full flex-1 border-0 bg-surface-0"
        />
      ) : kind === "video" && fileUrl ? (
        <ScrollArea className="min-h-0 flex-1">
          <div className="grid min-h-full place-items-center p-6">
            <video
              src={fileUrl}
              controls
              className="max-h-full max-w-full rounded-lg border border-hairline shadow-sm"
            />
          </div>
        </ScrollArea>
      ) : initialLoading ? (
        <div className="flex flex-1 flex-col gap-2.5 p-6">
          <div className="h-4 w-[48%] animate-skeleton rounded-md bg-fill-ghost-hover" />
          <div className="h-3.5 w-[86%] animate-skeleton rounded-md bg-fill-ghost-hover" />
          <div className="h-3.5 w-[72%] animate-skeleton rounded-md bg-fill-ghost-hover" />
          <div className="h-3.5 w-[64%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        </div>
      ) : error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertCircle className="size-6 text-secondary" />
          <p className="m-0 max-w-80 text-footnote text-secondary">
            {error instanceof Error ? error.message : "Couldn’t read file."}
          </p>
          {fileUrl && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => window.open(fileUrl, "_blank", "noopener,noreferrer")}
            >
              Open raw file
            </Button>
          )}
        </div>
      ) : isMd && typeof content === "string" && renderMarkdown ? (
        <ScrollArea className="min-h-0 flex-1">
          <article className="chat-markdown px-6 py-5 text-body text-primary">
            {renderMarkdown(content)}
          </article>
        </ScrollArea>
      ) : typeof content === "string" ? (
        <ScrollArea className="min-h-0 flex-1">
          <pre className="m-0 p-5 font-mono text-code leading-relaxed whitespace-pre-wrap wrap-anywhere text-primary">
            <code>{content}</code>
          </pre>
        </ScrollArea>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <File className="size-6 text-secondary" />
          <p className="m-0 text-footnote text-secondary">
            {filePath && workspaceQuery.data === null
              ? "File not found in workspace."
              : "Preview unavailable for this file type."}
          </p>
          {fileUrl && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => window.open(fileUrl, "_blank", "noopener,noreferrer")}
            >
              Open raw file
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

export function ArtifactViewerTab({ tab, renderMarkdown }: ArtifactViewerTabProps) {
  if (tab.kind === "artifact" && tab.artifactId) {
    return (
      <ArtifactPane
        tabId={tab.id}
        artifactId={tab.artifactId}
        fallbackTitle={tab.title}
      />
    )
  }
  return <FilePane tab={tab} renderMarkdown={renderMarkdown} />
}
