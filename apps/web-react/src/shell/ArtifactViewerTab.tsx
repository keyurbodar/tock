import { Menu } from "@base-ui/react/menu"
import { Popover } from "@base-ui/react/popover"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import {
  createHostBridge,
  type ArtifactInspectMessage,
  type HostBridge,
} from "@tock/artifact-runtime"
import {
  CHART_PALETTES,
  DEFAULT_PALETTE_ID,
  FONT_PRESETS,
  resolveThemeVars,
  type ThemeAppearance,
} from "@tock/artifacts"
import type { ArtifactTheme, ArtifactThemePatch } from "@tock/protocol"
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  File,
  FileCode2,
  FileText,
  History,
  Image as ImageIcon,
  Palette,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react"
import { useEffect, useRef, useState, type ReactNode } from "react"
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
    <Popover.Root>
      <Popover.Trigger
        disabled={disabled}
        title="Customize theme"
        aria-label="Customize theme"
        className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary disabled:opacity-disabled data-[popup-open]:bg-fill-ghost-selected data-[popup-open]:text-primary"
      >
        <Palette className="size-3.5" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <Popover.Popup className="glass-menu w-72 border border-hairline p-3.5 text-primary outline-none">
            <div className="flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-footnote font-medium text-primary">Theme</span>
                <button
                  type="button"
                  onClick={handleReset}
                  className="rounded-md px-2 py-0.5 text-caption text-muted transition-colors hover:bg-fill-ghost-hover hover:text-primary"
                >
                  Reset
                </button>
              </div>

              {/* Palette */}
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
                          "flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-start transition-colors",
                          selected
                            ? "border-accent bg-fill-ghost-selected"
                            : "border-hairline bg-surface-1 hover:bg-fill-ghost-hover",
                        )}
                      >
                        <span className="flex items-center justify-between gap-1">
                          <span className="truncate text-caption font-medium text-primary">
                            {preset?.label ?? id}
                          </span>
                          {selected && <Check className="size-3 shrink-0 text-accent" />}
                        </span>
                        <span className="flex items-center gap-1" aria-hidden="true">
                          {SWATCH_KEYS.map((key) => (
                            <span
                              key={key}
                              className="h-2 flex-1 rounded-xs"
                              style={{ background: colors?.[key] }}
                            />
                          ))}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Appearance */}
              <div className="flex flex-col gap-1.5">
                <span className="text-caption font-medium text-secondary">Appearance</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-fill-control p-0.5">
                  {(["auto", "dark", "light"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onChange({ mode: m })}
                      className={cn(
                        "h-6 rounded-md text-caption font-medium capitalize transition-colors",
                        activeMode === m
                          ? "bg-surface-1 text-primary shadow-sm"
                          : "text-secondary hover:text-primary",
                      )}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              {/* Density */}
              <div className="flex flex-col gap-1.5">
                <span className="text-caption font-medium text-secondary">Density</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg bg-fill-control p-0.5">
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
                      onClick={() => onChange({ density: val })}
                      className={cn(
                        "h-6 rounded-md text-caption font-medium transition-colors",
                        activeDensity === val
                          ? "bg-surface-1 text-primary shadow-sm"
                          : "text-secondary hover:text-primary",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Corners */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-caption">
                  <span className="font-medium text-secondary">Corners</span>
                  <span className="text-muted tabular-nums">{radiusPx}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={20}
                  step={1}
                  value={radiusPx}
                  onChange={(e) => onChange({ radius: `${e.target.value}px` })}
                  aria-label="Corner radius"
                  className="w-full accent-[var(--cds-fill-accent)]"
                />
              </div>

              {/* Font */}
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
                          "rounded-md border px-2 py-1 text-2xs font-medium transition-colors",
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
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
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

  const closeRightTab = useWorkspaceStore((s) => s.closeRightTab)
  const setPageDataAttachment = useWorkspaceStore((s) => s.setPageDataAttachment)

  const summary = allArtifacts.find((a) => a.id === artifactId)
  const record = detailQuery.data ?? null
  const versions = versionsQuery.data ?? []

  const title = record?.title || summary?.title || fallbackTitle || "Artifact"
  const latestVersion =
    record?.publishedVersion ?? summary?.publishedVersion ?? versions[0]?.version ?? 0
  const updatedAt = record?.updatedAt ?? summary?.updatedAt ?? 0

  const [selectedVersion, setSelectedVersion] = useState<number | null>(null)
  const [manualRev, setManualRev] = useState(0)
  const [themeOverride, setThemeOverride] = useState<ArtifactTheme | null>(null)
  const [copied, setCopied] = useState(false)
  const [inspected, setInspected] = useState<ArtifactInspectMessage | null>(null)

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const bridgeRef = useRef<HostBridge | null>(null)
  const themeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pendingPatchRef = useRef<ArtifactThemePatch>({})

  const effectiveTheme: ArtifactTheme = themeOverride ?? {
    ...DEFAULT_THEME,
    ...(record?.theme ?? summary?.theme),
  }
  const effectiveThemeRef = useRef(effectiveTheme)
  effectiveThemeRef.current = effectiveTheme

  // Reset per-artifact local state when switching artifactId
  useEffect(() => {
    setSelectedVersion(null)
    setManualRev(0)
    setThemeOverride(null)
    setInspected(null)
    pendingPatchRef.current = {}
    clearTimeout(themeTimerRef.current)
  }, [artifactId])

  useEffect(() => {
    return () => {
      clearTimeout(themeTimerRef.current)
    }
  }, [])

  // Attach @tock/artifact-runtime host bridge
  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe) return
    const bridge = createHostBridge(iframe, {
      onReady: () => {
        const live = buildLiveThemeVars(effectiveThemeRef.current)
        bridge.setTheme(live.vars, live.appearance)
      },
      onInspect: (msg) => {
        setInspected(msg)
      },
      onRequestAgent: (msg) => {
        if (msg.pageData) {
          setPageDataAttachment(msg.pageData)
          pushAppToast({
            type: "info",
            title: "Attached selection to composer",
            description: msg.selectedText || msg.title,
          })
        }
      },
    })
    bridgeRef.current = bridge
    return () => {
      bridge.destroy()
      bridgeRef.current = null
    }
  }, [artifactId, setPageDataAttachment])

  // Auto cache-bust whenever version or updatedAt changes or user manually refreshes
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
          onError: (err) => {
            pushAppToast({
              type: "error",
              title: "Couldn’t save theme",
              description: err instanceof Error ? err.message : String(err),
            })
          },
        },
      )
    }, 350)
  }

  const handleRefresh = () => {
    refreshArtifact.mutate(artifactId, {
      onSuccess: () => {
        setManualRev((n) => n + 1)
      },
      onError: (err) => {
        pushAppToast({
          type: "error",
          title: "Couldn’t refresh artifact",
          description: err instanceof Error ? err.message : String(err),
        })
      },
    })
  }

  const handleRollback = (version: number) => {
    rollbackArtifact.mutate(
      { artifactId, version },
      {
        onSuccess: () => {
          setSelectedVersion(null)
          setManualRev((n) => n + 1)
          pushAppToast({ type: "success", title: `Rolled back to v${version}` })
        },
        onError: (err) => {
          pushAppToast({
            type: "error",
            title: "Couldn’t roll back artifact",
            description: err instanceof Error ? err.message : String(err),
          })
        },
      },
    )
  }

  const handleCopyLink = () => {
    const fullUrl =
      typeof location !== "undefined" ? `${location.origin}${externalUrl}` : externalUrl
    void navigator.clipboard?.writeText(fullUrl).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    })
  }

  const handleDelete = () => {
    deleteArtifact.mutate(artifactId, {
      onSuccess: () => {
        closeRightTab(tabId)
        pushAppToast({ type: "info", title: `Deleted "${title}"` })
      },
      onError: (err) => {
        pushAppToast({
          type: "error",
          title: "Couldn’t delete artifact",
          description: err instanceof Error ? err.message : String(err),
        })
      },
    })
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-surface-0">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline bg-surface-1 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-3.5 shrink-0 text-accent" />
          <span className="truncate text-footnote font-medium text-primary">{title}</span>
          {latestVersion > 0 && (
            <span className="shrink-0 rounded-full bg-fill-control px-1.5 py-0.5 font-mono text-3xs text-secondary tabular-nums">
              v{selectedVersion ?? latestVersion}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {/* Version picker */}
          {versions.length > 0 && (
            <Menu.Root>
              <Menu.Trigger
                title="Version history"
                aria-label="Version history"
                className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary data-[popup-open]:bg-fill-ghost-selected data-[popup-open]:text-primary"
              >
                <History className="size-3.5" />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
                  <Menu.Popup className="glass-menu max-h-64 min-w-52 overflow-y-auto border border-hairline p-1 text-footnote text-primary outline-none">
                    <div className="px-2 py-1 text-2xs font-medium uppercase text-muted">
                      Versions
                    </div>
                    {versions.map((ver) => {
                      const isLatest = ver.version === latestVersion
                      const isCurrent =
                        selectedVersion === null ? isLatest : selectedVersion === ver.version
                      return (
                        <Menu.Item
                          key={ver.version}
                          onClick={() => setSelectedVersion(isLatest ? null : ver.version)}
                          className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-fill-ghost-hover"
                        >
                          <div className="flex min-w-0 flex-col">
                            <span className="flex items-center gap-1.5 font-medium">
                              <span className="font-mono text-caption">v{ver.version}</span>
                              {isLatest && (
                                <span className="rounded bg-accent px-1 py-0.5 text-3xs text-accent">
                                  Latest
                                </span>
                              )}
                            </span>
                            {ver.summary && (
                              <span className="truncate text-2xs text-muted">{ver.summary}</span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 text-2xs text-muted">
                            <span>{shortTime(ver.createdAt)}</span>
                            {isCurrent && <Check className="size-3 text-accent" />}
                          </div>
                        </Menu.Item>
                      )
                    })}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          )}

          <ThemePopover
            theme={effectiveTheme}
            onChange={handleThemeChange}
            disabled={viewingHistorical}
          />

          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshArtifact.isPending}
            title="Refresh artifact"
            aria-label="Refresh artifact"
            className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary disabled:opacity-disabled"
          >
            <RefreshCw
              className={cn("size-3.5", refreshArtifact.isPending && "animate-spin")}
            />
          </button>

          <button
            type="button"
            onClick={handleCopyLink}
            title="Copy artifact link"
            aria-label="Copy artifact link"
            className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
          >
            {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
          </button>

          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open in new tab"
            aria-label="Open artifact in new tab"
            className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
          >
            <ExternalLink className="size-3.5" />
          </a>

          <button
            type="button"
            onClick={handleDelete}
            disabled={deleteArtifact.isPending}
            title="Delete artifact"
            aria-label="Delete artifact"
            className="flex size-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-danger hover:text-danger disabled:opacity-disabled"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Historical version banner */}
      {viewingHistorical && selectedVersion !== null && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline bg-warning px-3 py-1.5 text-caption text-warning">
          <span>Viewing historical version v{selectedVersion}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedVersion(null)}
              className="rounded-md bg-surface-1 px-2 py-0.5 text-2xs font-medium text-primary hover:bg-fill-ghost-hover"
            >
              Latest
            </button>
            <button
              type="button"
              disabled={rollbackArtifact.isPending}
              onClick={() => handleRollback(selectedVersion)}
              className="inline-flex items-center gap-1 rounded-md bg-fill-primary px-2 py-0.5 text-2xs font-medium text-on-primary hover:bg-fill-primary-hover disabled:opacity-disabled"
            >
              <RotateCcw className="size-3" />
              <span>Rollback</span>
            </button>
          </div>
        </div>
      )}

      {/* Live iframe */}
      <div className="relative min-h-0 flex-1 bg-surface-0">
        <iframe
          ref={iframeRef}
          title={title}
          src={iframeSrc}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          className="h-full w-full border-0 bg-surface-0"
        />
      </div>

      {/* Subtle inspected provenance strip */}
      {inspected && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-hairline bg-surface-1 px-3 py-1.5 text-2xs text-secondary">
          <span className="truncate font-mono">
            {inspected.source}[{inspected.row}].{inspected.col} ={" "}
            {inspected.formatted ?? String(inspected.value ?? "")}
          </span>
          <button
            type="button"
            onClick={() => setInspected(null)}
            className="shrink-0 text-muted hover:text-primary"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  )
}

export function isMarkdownFile(name: string, mime?: string): boolean {
  return (
    mime === "text/markdown" ||
    /\.(md|markdown|mdx)$/i.test(name)
  )
}

export function useStoredFileTextQuery(url: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["files", "text", url ?? ""],
    enabled: Boolean(url) && enabled,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<string> => {
      const res = await fetch(url!)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.text()
    },
  })
}

function FilePane({
  tab,
  renderMarkdown,
}: {
  readonly tab: RightSidebarTab
  readonly renderMarkdown?: (markdown: string) => ReactNode
}) {
  const openQuickPeek = useWorkspaceStore((s) => s.openQuickPeek)
  const [copied, setCopied] = useState(false)

  const kind = tab.fileKind ?? fileKindFromName(tab.title, tab.mime)
  const isMd = isMarkdownFile(tab.title, tab.mime)
  const isMedia = kind === "image" || kind === "pdf" || kind === "video"

  const workspaceQuery = useWorkspaceFileQuery(tab.filePath)
  const storedTextQuery = useStoredFileTextQuery(
    tab.fileUrl,
    !tab.filePath && Boolean(tab.fileUrl) && !isMedia,
  )

  const content = tab.filePath ? workspaceQuery.data : storedTextQuery.data
  // With keepPreviousData, only show skeleton on true cold load (content === undefined)!
  const initialLoading = tab.filePath
    ? workspaceQuery.isPending && workspaceQuery.data === undefined
    : !isMedia && Boolean(tab.fileUrl) && storedTextQuery.isPending && storedTextQuery.data === undefined
  const isRefreshing = tab.filePath
    ? workspaceQuery.isFetching && workspaceQuery.data !== undefined
    : storedTextQuery.isFetching && storedTextQuery.data !== undefined
  const error = tab.filePath ? workspaceQuery.error : storedTextQuery.error

  const handleCopyContent = () => {
    if (typeof content !== "string") return
    void navigator.clipboard?.writeText(content).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    })
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-surface-0">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-hairline bg-surface-1 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {kind === "image" ? (
            <ImageIcon className="size-3.5 shrink-0 text-tint-blue" />
          ) : kind === "code" ? (
            <FileCode2 className="size-3.5 shrink-0 text-tint-orange" />
          ) : kind === "doc" || kind === "pdf" ? (
            <FileText className="size-3.5 shrink-0 text-secondary" />
          ) : (
            <File className="size-3.5 shrink-0 text-muted" />
          )}
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-footnote font-medium text-primary">{tab.title}</span>
            {(tab.subtitle || tab.filePath) && (
              <span className="truncate text-3xs text-muted">
                {tab.subtitle ?? tab.filePath}
              </span>
            )}
          </div>
          {isRefreshing && (
            <span
              title="Updating live…"
              className="size-1.5 shrink-0 animate-pulse rounded-full bg-fill-accent"
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {typeof content === "string" && (
            <button
              type="button"
              onClick={handleCopyContent}
              title="Copy content"
              aria-label="Copy file content"
              className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
            >
              {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => openQuickPeek([tab], 0)}
            title="Quick peek"
            aria-label="Quick peek"
            className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
          >
            <Eye className="size-3.5" />
          </button>

          {tab.fileUrl && (
            <a
              href={tab.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open file in new tab"
              aria-label="Open file in new tab"
              className="flex size-7 items-center justify-center rounded-lg text-secondary transition-colors hover:bg-fill-ghost-hover hover:text-primary"
            >
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="tk-scroll min-h-0 flex-1 overflow-auto">
        {kind === "image" && tab.fileUrl ? (
          <div className="flex h-full items-center justify-center p-4">
            <img
              src={tab.fileUrl}
              alt={tab.title}
              className="max-h-full max-w-full rounded-lg border border-hairline object-contain"
            />
          </div>
        ) : kind === "pdf" && tab.fileUrl ? (
          <iframe
            src={tab.fileUrl}
            title={tab.title}
            className="h-full w-full border-0 bg-surface-0"
          />
        ) : kind === "video" && tab.fileUrl ? (
          <div className="flex h-full items-center justify-center p-4">
            <video
              src={tab.fileUrl}
              controls
              className="max-h-full max-w-full rounded-lg border border-hairline"
            />
          </div>
        ) : initialLoading ? (
          <div className="flex flex-col gap-2 p-4">
            <div className="h-4 w-3/4 animate-skeleton rounded bg-fill-control" />
            <div className="h-4 w-1/2 animate-skeleton rounded bg-fill-control" />
            <div className="h-4 w-5/6 animate-skeleton rounded bg-fill-control" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center gap-1.5 p-6 text-center">
            <p className="text-footnote font-medium text-danger">Couldn’t load file</p>
            <p className="text-caption text-muted">
              {error instanceof Error ? error.message : String(error)}
            </p>
          </div>
        ) : typeof content === "string" ? (
          isMd && renderMarkdown ? (
            <div className="chat-markdown p-4 text-body text-primary">
              {renderMarkdown(content)}
            </div>
          ) : (
            <pre className="m-0 p-4 font-mono text-code leading-relaxed whitespace-pre-wrap break-words text-primary">
              <code>{content}</code>
            </pre>
          )
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-center">
            <File className="size-6 text-muted" />
            <p className="text-footnote font-medium text-primary">{tab.title}</p>
            <p className="text-caption text-muted">
              Preview unavailable for this file type.
            </p>
            {tab.fileUrl && (
              <a
                href={tab.fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-lg bg-fill-secondary px-3 text-footnote font-medium text-primary hover:bg-fill-secondary-hover"
              >
                <ExternalLink className="size-3.5" />
                <span>Download / Open</span>
              </a>
            )}
          </div>
        )}
      </div>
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
