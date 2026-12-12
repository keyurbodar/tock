import { ArrowDown01Icon, ArrowLeft01Icon, ArrowRight01Icon, BookOpen01Icon, Briefcase01Icon, ChartUpIcon, CheckmarkBadge01Icon, CodeIcon, ComputerTerminal01Icon, CpuIcon, Database01Icon, File02Icon, FolderCodeIcon, Globe02Icon, Layers01Icon, Link01Icon, Message01Icon, PaintBoardIcon, Plug01Icon, PlusSignIcon, Search01Icon, Shield01Icon, SlidersHorizontalIcon, SparklesIcon, Store01Icon, Tick02Icon, Upload01Icon, UserMultipleIcon, Wrench01Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import type { CatalogItem, CatalogItemKind, McpServerView } from "~/state/queries"
import { type ReactElement, type ReactNode, useEffect, useState } from "react"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { cn } from "~/lib/utils"
import { Skeleton } from "~/components/ui/skeleton"

export type ExploreSegment = "all" | "connector" | "skill"

export const COMPOSIO_CONNECT_MCP_URL = "https://connect.composio.dev/mcp"

export function isComposioCatalogItem(item: {
  readonly id?: string
  readonly connectorUrl?: string
}): boolean {
  return Boolean(
    item.id?.startsWith("composio:") ||
      item.connectorUrl?.trim().replace(/\/+$/, "").toLowerCase() === COMPOSIO_CONNECT_MCP_URL,
  )
}

export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value)
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- debounce timer for the value
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export function isMcpServerConnected(server: McpServerView | undefined): boolean {
  if (
    !server ||
    !server.enabled ||
    server.authUrl ||
    server.connectionState === "authenticating" ||
    server.lastFailureKind === "auth"
  ) {
    return false
  }
  return (
    server.connectionState === "connected" ||
    server.connectionState === "ready" ||
    (server.toolCount !== null && server.toolCount !== undefined && server.toolCount > 0)
  )
}

export function isMcpServerNeedsAuth(server: McpServerView | undefined): boolean {
  if (!server) return false
  return server.lastFailureKind === "auth" || Boolean(server.authUrl)
}

export const EXPLORE_PAGE_SHELL_CLASS = "h-full overflow-y-auto overflow-x-hidden bg-canvas tk-scroll"
export const EXPLORE_PAGE_INNER_CLASS =
  "mx-auto w-full max-w-[840px] px-6 pt-16 sm:pt-[120px] pb-16"

export const PRIMARY_PILL_BUTTON_CLASS =
  "inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--yk-radius-pill)] [background:var(--yk-btn-primary)] px-[9px] text-body font-control text-white transition-colors duration-fast ease-out hover:[background:var(--yk-btn-primary-hover)] active:[background:var(--yk-btn-primary-pressed)] disabled:pointer-events-none disabled:opacity-disabled"

export const SECONDARY_PILL_BUTTON_CLASS =
  "inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--yk-radius-pill)] bg-control px-[9px] text-body font-control text-primary transition-colors duration-fast ease-out hover:bg-control-hover active:bg-control-pressed disabled:pointer-events-none disabled:opacity-disabled"

export const ICON_BUTTON_CLASS =
  "grid size-7 shrink-0 cursor-pointer place-items-center rounded-[var(--yk-radius-card)] bg-control text-secondary transition-colors duration-fast ease-out hover:bg-control-hover hover:text-primary active:bg-control-pressed disabled:pointer-events-none disabled:opacity-disabled"

const BRAND_LOGO_MAP: Readonly<Record<string, { readonly src: string; readonly invert?: boolean }>> = {
  anthropic: { src: "/brand/logos/simple-icons_anthropic.svg", invert: true },
  arxiv: { src: "/brand/logos/simple-icons_arxiv.svg", invert: true },
  cloudflare: { src: "/brand/logos/logos_cloudflare-icon.svg" },
  composio: { src: "/brand/logos/logos_composio.svg" },
  figma: { src: "/brand/logos/logos_figma.svg" },
  flovia: { src: "/brand/logos/logos_flovia.png" },
  github: { src: "/brand/logos/simple-icons_github.svg", invert: true },
  gmail: { src: "/brand/logos/logos_google-gmail.svg" },
  "google-calendar": { src: "/brand/logos/logos_google-calendar.svg" },
  calendar: { src: "/brand/logos/logos_google-calendar.svg" },
  "google-cloud": { src: "/brand/logos/logos_google-cloud.svg" },
  "google-drive": { src: "/brand/logos/logos_google-drive.svg" },
  drive: { src: "/brand/logos/logos_google-drive.svg" },
  "google-scholar": { src: "/brand/logos/simple-icons_googlescholar.svg", invert: true },
  linear: { src: "/brand/logos/logos_linear-icon.svg", invert: true },
  medium: { src: "/brand/logos/simple-icons_medium.svg", invert: true },
  monid: { src: "/brand/logos/logos_monid.svg" },
  notion: { src: "/brand/logos/logos_notion-icon.svg" },
  npm: { src: "/brand/logos/logos_npm-icon.svg" },
  openai: { src: "/brand/logos/simple-icons_openai.svg", invert: true },
  posthog: { src: "/brand/logos/logos_posthog-icon.svg" },
  reddit: { src: "/brand/logos/simple-icons_reddit.svg", invert: true },
  sentry: { src: "/brand/logos/logos_sentry-icon.svg", invert: true },
  slack: { src: "/brand/logos/logos_slack-icon.svg" },
  stripe: { src: "/brand/logos/logos_stripe.svg" },
  substack: { src: "/brand/logos/simple-icons_substack.svg", invert: true },
  techcrunch: { src: "/brand/logos/simple-icons_techcrunch.svg", invert: true },
  vercel: { src: "/brand/logos/logos_vercel-icon.svg", invert: true },
  wikipedia: { src: "/brand/logos/simple-icons_wikipedia.svg", invert: true },
  x: { src: "/brand/logos/simple-icons_x.svg", invert: true },
  twitter: { src: "/brand/logos/simple-icons_x.svg", invert: true },
  ycombinator: { src: "/brand/logos/simple-icons_ycombinator.svg", invert: true },
  youtube: { src: "/brand/logos/logos_youtube-icon.svg" },
}

const MONOGRAM_TONES = [
  "bg-tint-blue text-tint-blue",
  "bg-tint-green text-tint-green",
  "bg-tint-violet text-tint-violet",
  "bg-tint-orange text-tint-orange",
  "bg-tint-magenta text-tint-magenta",
  "bg-tint-aqua text-tint-aqua",
  "bg-tint-yellow text-tint-yellow",
  "bg-tint-red text-tint-red",
] as const

function hashString(input: string): number {
  let hash = 0
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0
  }
  return Math.abs(hash)
}

function matchBrandLogo(nameOrSlug: string): { readonly src: string; readonly invert?: boolean } | null {
  const key = nameOrSlug.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  if (BRAND_LOGO_MAP[key]) return BRAND_LOGO_MAP[key]
  for (const [brand, entry] of Object.entries(BRAND_LOGO_MAP)) {
    if (key.includes(brand)) return entry
  }
  return null
}

export function slugifyCategory(category: string): string {
  return category
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export function formatCategoryTitle(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => (part === "ai" ? "AI" : part === "and" ? "&" : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(" ")
}

export function formatRelativeTime(timestampMs: number | null | undefined): string {
  if (!timestampMs) return "Never"
  const diffSec = Math.round((Date.now() - timestampMs) / 1000)
  if (diffSec < 0) {
    const aheadMin = Math.round(Math.abs(diffSec) / 60)
    if (aheadMin < 1) return "In <1m"
    if (aheadMin < 60) return `In ${aheadMin}m`
    const aheadHr = Math.round(aheadMin / 60)
    if (aheadHr < 24) return `In ${aheadHr}h`
    return `In ${Math.round(aheadHr / 24)}d`
  }
  if (diffSec < 60) return "Just now"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 30) return `${diffDay}d ago`
  return new Date(timestampMs).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

export function formatShortDate(timestampMs: number | null | undefined): string {
  if (!timestampMs) return "—"
  return new Date(timestampMs).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
}

export function extractHost(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

export function extractRepoSlug(repoUrl: string | null | undefined): string | null {
  if (!repoUrl) return null
  try {
    const parsed = new URL(repoUrl)
    const parts = parsed.pathname.split("/").filter(Boolean)
    if (parts.length >= 2) return `${parts[0]}/${parts[1]}`
    return parsed.host
  } catch {
    return repoUrl
  }
}

export function ItemIcon({
  name,
  slug,
  kind,
  logoUrl,
  size = "md",
  className,
}: {
  readonly name: string
  readonly slug?: string
  readonly kind?: CatalogItemKind
  readonly logoUrl?: string
  readonly size?: "sm" | "md" | "lg"
  readonly className?: string
}): ReactElement {
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null)
  const brand = matchBrandLogo(slug ?? name) ?? matchBrandLogo(name)
  const dims = size === "sm" ? "size-4" : size === "lg" ? "size-[41px]" : "size-[26px]"
  const radius = size === "sm" ? "rounded-[4px]" : size === "lg" ? "rounded-[10px]" : "rounded-[7px]"

  if (logoUrl && failedLogoUrl !== logoUrl) {
    return (
      <span
        className={cn(
          "grid shrink-0 place-items-center overflow-hidden",
          dims,
          size === "lg" && "bg-control p-2",
          radius,
          className,
        )}
      >
        <img
          src={logoUrl}
          alt=""
          loading="lazy"
          onError={() => setFailedLogoUrl(logoUrl)}
          className="size-full object-contain"
        />
      </span>
    )
  }

  if (brand) {
    return (
      <span
        className={cn(
          "grid shrink-0 place-items-center overflow-hidden",
          dims,
          size === "lg" && "bg-control p-2",
          radius,
          className,
        )}
      >
        <img
          src={brand.src}
          alt=""
          className={cn(
            "size-full object-contain",
            size === "lg" && brand.src.endsWith(".png") && "rounded-[4px]",
            brand.invert && "invert",
          )}
        />
      </span>
    )
  }

  const initial = (name.trim().charAt(0) || "?").toUpperCase()
  const tone = MONOGRAM_TONES[hashString(slug ?? name) % MONOGRAM_TONES.length]!

  if (size === "lg") {
    return (
      <span
        className={cn(
          "grid shrink-0 place-items-center bg-control",
          dims,
          radius,
          tone,
          className,
        )}
      >
        {kind === "skill" ? (
          <AppIcon icon={SparklesIcon} className="size-5" />
        ) : kind === "plugin" ? (
          <AppIcon icon={Layers01Icon} className="size-5" />
        ) : (
          <span className="text-heading font-semibold">{initial}</span>
        )}
      </span>
    )
  }

  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center font-semibold",
        dims,
        radius,
        tone,
        size === "sm" ? "text-3xs" : "text-caption",
        className,
      )}
    >
      {initial}
    </span>
  )
}

export function VerifiedBadge({
  pill = false,
  className,
}: {
  readonly pill?: boolean
  readonly className?: string
}): ReactElement {
  if (pill) {
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 rounded-[6px] bg-tint-blue px-[7px] py-px text-footnote text-tint-blue",
          className,
        )}
      >
        <AppIcon icon={CheckmarkBadge01Icon} className="size-[15px] shrink-0" />
        Verified
      </span>
    )
  }
  return (
    <span
      className={cn("inline-grid size-[15px] shrink-0 place-items-center text-secondary", className)}
      title="Verified"
    >
      <AppIcon icon={CheckmarkBadge01Icon} className="size-[15px]" />
    </span>
  )
}

export function CategoryIcon({
  category,
  className,
}: {
  readonly category: string
  readonly className?: string
}): ReactElement {
  const lower = category.toLowerCase()
  const cls = cn("size-4 shrink-0 text-secondary", className)
  if (lower.includes("ai") || lower.includes("model") || lower.includes("agent")) return <AppIcon icon={CpuIcon} size={24} className={cls} />
  if (lower.includes("design") || lower.includes("creative") || lower.includes("ui")) return <AppIcon icon={PaintBoardIcon} size={24} className={cls} />
  if (lower.includes("dev") || lower.includes("code") || lower.includes("eng")) return <AppIcon icon={CodeIcon} size={24} className={cls} />
  if (lower.includes("data") || lower.includes("sql") || lower.includes("analytics")) return <AppIcon icon={Database01Icon} size={24} className={cls} />
  if (lower.includes("comm") || lower.includes("chat") || lower.includes("social")) return <AppIcon icon={Message01Icon} size={24} className={cls} />
  if (lower.includes("sec") || lower.includes("auth") || lower.includes("compliance")) return <AppIcon icon={Shield01Icon} size={24} className={cls} />
  if (lower.includes("prod") || lower.includes("work") || lower.includes("business") || lower.includes("sales"))
    return <AppIcon icon={Briefcase01Icon} size={24} className={cls} />
  if (lower.includes("doc") || lower.includes("write") || lower.includes("content")) return <AppIcon icon={File02Icon} size={24} className={cls} />
  if (lower.includes("research") || lower.includes("know") || lower.includes("learn")) return <AppIcon icon={BookOpen01Icon} size={24} className={cls} />
  if (lower.includes("finance") || lower.includes("market") || lower.includes("growth")) return <AppIcon icon={ChartUpIcon} size={24} className={cls} />
  if (lower.includes("team") || lower.includes("hr") || lower.includes("people")) return <AppIcon icon={UserMultipleIcon} size={24} className={cls} />
  if (lower.includes("ops") || lower.includes("infra") || lower.includes("cloud")) return <AppIcon icon={ComputerTerminal01Icon} size={24} className={cls} />
  if (lower.includes("web") || lower.includes("search") || lower.includes("browser")) return <AppIcon icon={Globe02Icon} size={24} className={cls} />
  if (lower.includes("git") || lower.includes("repo")) return <AppIcon icon={FolderCodeIcon} size={24} className={cls} />
  return <AppIcon icon={Wrench01Icon} size={24} className={cls} />
}

export function BackToPluginsLink({
  label = "Plugins",
  onClick,
}: {
  readonly label?: string
  readonly onClick: () => void
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-1 inline-flex h-6 cursor-pointer items-center gap-2 text-body text-primary transition-colors duration-fast ease-out hover:text-secondary"
    >
      <AppIcon icon={ArrowLeft01Icon} className="size-[17px]" />
      <span>{label}</span>
    </button>
  )
}

export function SectionHeader({
  title,
  actionLabel,
  onAction,
  rightSlot,
  className,
}: {
  readonly title: string
  readonly actionLabel?: string
  readonly onAction?: () => void
  readonly rightSlot?: ReactNode
  readonly className?: string
}): ReactElement {
  return (
    <div className={cn("mt-[34px] mb-4 flex items-center justify-between gap-3", className)}>
      <h2 className="m-0 text-heading font-medium text-primary">{title}</h2>
      {rightSlot ??
        (actionLabel && onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex cursor-pointer items-center gap-1.5 text-body text-primary transition-colors duration-fast ease-out hover:text-secondary"
          >
            <span>{actionLabel}</span>
            <AppIcon icon={ArrowRight01Icon} className="size-[15px]" />
          </button>
        ) : null)}
    </div>
  )
}

export const CREATE_WITH_YUKI_PROMPT =
  "Help me create a new custom plugin or skill for my workspace. Ask what workflow I want to automate, then scaffold the manifest, skills, and slash commands."

export function SearchFilterBar({
  query,
  onQueryChange,
  segment,
  onSegmentChange,
  onOpenConnect,
  onOpenSources,
  onUploadPlugin,
  onAddMarketplace,
  onCreateWithYuki,
  onRefresh,
  isRefreshing,
  onImportSkill,
}: {
  readonly query: string
  readonly onQueryChange: (value: string) => void
  readonly segment: ExploreSegment
  readonly onSegmentChange: (segment: ExploreSegment) => void
  readonly onOpenConnect: (mode?: "oauth" | "headers" | "hub") => void
  readonly onOpenSources: () => void
  readonly onUploadPlugin?: () => void
  readonly onAddMarketplace?: () => void
  readonly onCreateWithYuki?: () => void
  readonly onRefresh?: () => void
  readonly isRefreshing?: boolean
  readonly onImportSkill?: () => void
}): ReactElement {
  const segments: readonly { readonly id: ExploreSegment; readonly label: string }[] = [
    { id: "all", label: "All" },
    { id: "connector", label: "Connectors" },
    { id: "skill", label: "Skills" },
  ]

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex h-[26px] min-w-[180px] flex-1 items-center gap-2 rounded-[var(--yk-radius-pill)] bg-[var(--yk-bg-field)] px-2.5 text-muted focus-within:bg-[var(--yk-bg-raised)]">
        <AppIcon icon={Search01Icon} className="size-[15px] shrink-0 text-secondary" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search"
          aria-label="Search plugins, connectors, and skills"
          className="w-full min-w-0 bg-transparent text-base pointer-fine:text-body text-primary outline-none placeholder:text-muted"
        />
      </div>

      <div className="flex h-[26px] items-center rounded-[var(--yk-radius-card)] bg-[var(--yk-group-band)] text-body">
        {segments.map((seg) => {
          const active = segment === seg.id
          return (
            <button
              key={seg.id}
              type="button"
              onClick={() => onSegmentChange(seg.id)}
              className={cn(
                "grid h-full cursor-pointer place-items-center rounded-[var(--yk-radius-card)] px-[11px] text-body transition-colors duration-fast ease-out",
                active
                  ? "bg-selected text-primary [box-shadow:var(--yk-edge-top)] hover:bg-selected-hover"
                  : "text-secondary hover:text-primary",
              )}
            >
              {seg.label}
            </button>
          )
        })}
      </div>

      <button
        type="button"
        onClick={onOpenSources}
        title="Manage marketplaces"
        aria-label="Manage marketplaces"
        className={ICON_BUTTON_CLASS}
      >
        <AppIcon icon={SlidersHorizontalIcon} className="size-[17px]" />
      </button>

      <Menu>
        <MenuTrigger className={cn(PRIMARY_PILL_BUTTON_CLASS, "gap-1.5 px-2")}>
          <span>Add</span>
          <AppIcon icon={ArrowDown01Icon} className="size-[13px] opacity-80" />
        </MenuTrigger>
        <MenuContent align="end" width="content">
          {onUploadPlugin ? (
            <MenuItem onClick={onUploadPlugin}>
              <AppIcon icon={Upload01Icon} className="size-4" />
              <span>Upload plugin</span>
            </MenuItem>
          ) : null}
          <MenuItem onClick={() => onOpenConnect("oauth")}>
            <AppIcon icon={Plug01Icon} className="size-4" />
            <span>Add custom connector</span>
          </MenuItem>
          {onCreateWithYuki ? (
            <MenuItem onClick={onCreateWithYuki}>
              <AppIcon icon={SparklesIcon} className="size-4" />
              <span>Create with Yuki</span>
            </MenuItem>
          ) : null}
          <MenuSeparator />
          {onAddMarketplace ? (
            <MenuItem onClick={onAddMarketplace}>
              <AppIcon icon={Store01Icon} className="size-4" />
              <span>Add marketplace</span>
            </MenuItem>
          ) : null}
          <MenuItem onClick={onOpenSources}>
            <AppIcon icon={SlidersHorizontalIcon} className="size-4" />
            <span>Manage marketplaces</span>
          </MenuItem>
          {onImportSkill ? (
            <>
              <MenuSeparator />
              <MenuItem onClick={onImportSkill}>
                <AppIcon icon={Link01Icon} className="size-4" />
                <span>Import SKILL.md URL</span>
              </MenuItem>
            </>
          ) : null}
          {onRefresh && !onAddMarketplace ? (
            <MenuItem onClick={onRefresh} disabled={isRefreshing}>
              <AppIcon icon={Search01Icon} className="size-4" />
              <span>{isRefreshing ? "Refreshing catalogs…" : "Refresh all catalogs"}</span>
            </MenuItem>
          ) : null}
        </MenuContent>
      </Menu>
    </div>
  )
}

function CatalogRow({
  item,
  onSelect,
  onQuickAction,
  isLastRow = false,
  actionPending = false,
}: {
  readonly item: CatalogItem
  readonly onSelect: (item: CatalogItem) => void
  readonly onQuickAction?: (item: CatalogItem) => void
  readonly isLastRow?: boolean
  readonly actionPending?: boolean
}): ReactElement {
  const isActive = Boolean(item.installed || item.connected)
  const kindLabel =
    item.kind === "connector" ? "Connector" : item.kind === "plugin" ? "Plugin" : "Skill"
  const repoSlug = extractRepoSlug(item.repoUrl)
  const metaTail =
    item.kind === "connector"
      ? item.toolCount
        ? `By ${item.publisher}, ${item.toolCount} tools`
        : `By ${item.publisher}`
      : repoSlug
        ? repoSlug
        : item.sourceLabel || `By ${item.publisher}`

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          onSelect(item)
        }
      }}
      className={cn(
        "group relative -mx-2 flex cursor-pointer gap-[13px] rounded-[var(--yk-radius-card)] px-2 py-[11px] pb-3 transition-colors duration-fast ease-out hover:bg-hover active:bg-pressed focus-visible:outline-none",
      )}
    >
      <span className="mt-1 shrink-0">
        <ItemIcon name={item.name} slug={item.slug} kind={item.kind} logoUrl={item.logoUrl} size="md" />
      </span>

      <div
        className={cn(
          "min-w-0 flex-1",
          onQuickAction && "group-hover:pr-8 group-focus-within:pr-8 pointer-coarse:pr-8",
        )}
      >
        <div className="flex items-center gap-1.5 text-body text-primary">
          <span className="truncate">{item.name}</span>
          {item.verified ? <VerifiedBadge /> : null}
          {item.beta ? (
            <span className="rounded-[var(--yk-radius-pill)] bg-control px-1.5 text-2xs text-secondary">
              Beta
            </span>
          ) : null}
        </div>
        <div className="mt-px truncate text-footnote text-secondary">
          {item.description || "No description provided"}
        </div>
        <div className="mt-px flex items-center gap-1 truncate text-footnote text-muted">
          <span>{kindLabel},</span>
          <span className="truncate">{metaTail}</span>
        </div>
      </div>

      {onQuickAction ? (
        <button
          type="button"
          disabled={actionPending}
          aria-label={isActive ? `Open ${item.name}` : `Add ${item.name}`}
          onClick={(e) => {
            e.stopPropagation()
            onQuickAction(item)
          }}
          className={cn(
            "absolute top-3 right-2.5 grid size-[26px] cursor-pointer place-items-center rounded-[var(--yk-radius-pill)] bg-control text-primary opacity-0 transition-opacity duration-fast ease-out group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100 hover:bg-control-hover active:bg-control-pressed focus-visible:opacity-100",
            isActive && "text-tint-green",
          )}
        >
          {isActive ? <AppIcon icon={Tick02Icon} className="size-[15px]" /> : <AppIcon icon={PlusSignIcon} className="size-[15px]" />}
        </button>
      ) : null}

      {!isLastRow ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-2 bottom-0 left-[47px] h-px bg-hairline group-hover:opacity-0"
        />
      ) : null}
    </div>
  )
}

export function CatalogGrid({
  items,
  onSelect,
  onQuickAction,
  pendingId,
  pendingIds,
}: {
  readonly items: readonly CatalogItem[]
  readonly onSelect: (item: CatalogItem) => void
  readonly onQuickAction?: (item: CatalogItem) => void
  readonly pendingId?: string | null
  readonly pendingIds?: ReadonlySet<string>
}): ReactElement {
  return (
    <div className="grid grid-cols-1 gap-x-[38px] md:grid-cols-2">
      {items.map((item, idx) => {
        const isLastTwo = idx >= items.length - (items.length % 2 === 0 ? 2 : 1)
        const isPending =
          pendingId === item.id ||
          pendingId === item.slug ||
          Boolean(pendingIds && (pendingIds.has(item.id) || pendingIds.has(item.slug)))
        return (
          <CatalogRow
            key={`${item.kind}:${item.id}`}
            item={item}
            onSelect={onSelect}
            onQuickAction={onQuickAction}
            isLastRow={isLastTwo}
            actionPending={isPending}
          />
        )
      })}
    </div>
  )
}

const SAMPLE_CATALOG: readonly CatalogItem[] = [
  ["Google Workspace", "Gmail, Calendar and Drive in one connector"],
  ["GitHub", "Issues, pull requests and code search"],
  ["Notion", "Pages and databases"],
  ["Linear", "Issues, projects and cycles"],
  ["Slack", "Channels, threads and direct messages"],
  ["Figma", "Files, comments and components"],
].map(([name, description], index) => ({
  id: `sample-${index}`,
  slug: `sample-${index}`,
  kind: "connector",
  name: name!,
  description: description!,
  publisher: "Kiko",
  verified: true,
  official: true,
  categories: [],
  sourceId: "sample",
  sourceLabel: "Sample",
}))

/** The catalog while it loads: skullet's skeleton of real catalog cards, rendered unseen from sample items. */
export function CatalogSkeleton({ className }: { readonly className?: string }): ReactElement {
  return (
    <Skeleton data={null} sample={SAMPLE_CATALOG} label="Loading the catalog" {...(className ? { className } : {})}>
      {(items) => <CatalogGrid items={items} onSelect={() => undefined} />}
    </Skeleton>
  )
}

const SAMPLE_DETAIL = {
  name: "Google Workspace",
  subtitle: "Kiko · Verified publisher",
  lead: "Read and send mail, manage your calendar and find files in Drive, all from one conversation with Yuki.",
  body: "Yuki asks before sending anything on your behalf. You can disconnect at any time from Settings, and nothing is kept once you do.",
}

/** A detail page (plugin, connector, skill) while it loads: skullet's skeleton of the page's real header and lead. */
export function ExploreDetailSkeleton({ kind, backLabel }: { readonly kind: CatalogItemKind; readonly backLabel?: string }): ReactElement {
  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <Skeleton data={null} sample={SAMPLE_DETAIL} label="Loading details">
          {(detail) => (
            <>
              <BackToPluginsLink {...(backLabel ? { label: backLabel } : {})} onClick={() => undefined} />
              <div className="mt-3.5 flex items-start gap-[15px]">
                <ItemIcon name={detail.name} slug={detail.name} kind={kind} size="lg" />
                <div className="min-w-0 flex-1">
                  <h1 className="-mt-px mb-0.5 flex items-center gap-2 font-title text-title font-normal text-primary">
                    <span className="truncate">{detail.name}</span>
                  </h1>
                  <div className="truncate text-footnote text-secondary">{detail.subtitle}</div>
                </div>
                <div className="mt-1.5 flex shrink-0 items-center gap-1.5">
                  <span className={SECONDARY_PILL_BUTTON_CLASS}>Try</span>
                  <span className={PRIMARY_PILL_BUTTON_CLASS}>Install</span>
                </div>
              </div>
              <p className="mt-8 mb-0 text-body text-primary">{detail.lead}</p>
              <p className="mt-3 mb-0 text-body text-secondary">{detail.body}</p>
            </>
          )}
        </Skeleton>
      </div>
    </div>
  )
}
