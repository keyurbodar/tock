import { Clock01Icon, Layers01Icon, PinIcon, Plug01Icon, RefreshIcon, SlidersHorizontalIcon, SparklesIcon, Store01Icon, Upload01Icon } from "@hugeicons/core-free-icons"
import { useNavigate } from "@tanstack/react-router"
import { KIKO_ROUTES, MAIN_THREAD_ID } from "@kiko/protocol"
import { type FormEvent, type ReactElement, useMemo, useState } from "react"
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Input, Skeleton } from "~/components/ui/controls"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { toast } from "~/components/ui/toast"
import { AppIcon, MoreDotsIcon } from "~/components/ui/huge-icon"
import { cn } from "~/lib/utils"
import { sendMessage } from "~/state/app-store"
import {
  type CatalogItem,
  type ManagedHubSpec,
  useCatalogExploreQuery,
  useCatalogRefreshMutation,
  useComposioToolkitMutation,
  useMcpServersQuery,
  usePluginInstallMutation,
  usePluginsQuery,
  useSkillImportMutation,
  useSkillsDetailQuery,
} from "~/state/queries"
import { AddMarketplaceModal } from "./AddMarketplaceModal"
import { CatalogSourcesModal } from "./CatalogSourcesModal"
import { ConnectModal, type ConnectModalMode, type ConnectorAuth, toConnectorAuth } from "./ConnectModal"
import { UploadPluginModal } from "./UploadPluginModal"
import {
  COMPOSIO_CONNECT_MCP_URL,
  CREATE_WITH_YUKI_PROMPT,
  CatalogGrid,
  CategoryIcon,
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  type ExploreSegment,
  ICON_BUTTON_CLASS,
  ItemIcon,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  SearchFilterBar,
  SectionHeader,
  isComposioCatalogItem,
  isMcpServerConnected,
  slugifyCategory,
  useDebouncedValue,
} from "./explore-shared"
import { NO_ITEMS } from "~/lib/no-items"

const FALLBACK_HUBS: readonly ManagedHubSpec[] = [
  {
    id: "composio",
    name: "Composio",
    description: "250+ app connectors",
    docsUrl: "https://docs.composio.dev",
    urlPlaceholder: "https://connect.composio.dev/mcp",
    authMode: "oauth",
  },
  {
    id: "monid",
    name: "Monid",
    description: "Unified SaaS MCP hub",
    docsUrl: "https://monid.ai",
    urlPlaceholder: "https://mcp.monid.ai/v1",
    authMode: "headers",
  },
  {
    id: "flovia",
    name: "Flovia",
    description: "Managed connector hub",
    docsUrl: "https://flovia.dev",
    urlPlaceholder: "https://api.flovia.dev/mcp",
    authMode: "headers",
  },
]

export function ExplorePage(): ReactElement {
  const navigate = useNavigate()
  const [query, setQuery] = useState("")
  const [segment, setSegment] = useState<ExploreSegment>("all")
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [addMarketplaceOpen, setAddMarketplaceOpen] = useState(false)
  const [connectState, setConnectState] = useState<{
    readonly open: boolean
    readonly mode: ConnectModalMode
    readonly hubId?: string
    readonly name?: string
    readonly slug?: string
    readonly url?: string
    readonly auth?: ConnectorAuth
    readonly docsUrl?: string
  }>({ open: false, mode: "oauth" })
  const [importSkillOpen, setImportSkillOpen] = useState(false)
  const [skillSourceUrl, setSkillSourceUrl] = useState("")
  const [pendingQuickIds, setPendingQuickIds] = useState<ReadonlySet<string>>(() => new Set())

  const debouncedQuery = useDebouncedValue(query, 250)
  const exploreQuery = useCatalogExploreQuery({
    query: debouncedQuery.trim() || undefined,
    kind: segment === "all" ? "all" : segment,
  })
  const connectorsCatalogQuery = useCatalogExploreQuery({ kind: "connector" })
  const pluginsQuery = usePluginsQuery()
  const mcpQuery = useMcpServersQuery()
  const skillsQuery = useSkillsDetailQuery()

  const refreshCatalog = useCatalogRefreshMutation()
  const installPlugin = usePluginInstallMutation()
  const importSkill = useSkillImportMutation()
  const composioToolkit = useComposioToolkitMutation()

  const addPendingQuickId = (id: string) => {
    setPendingQuickIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }

  const removePendingQuickId = (id: string) => {
    setPendingQuickIds((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  const items = exploreQuery.data?.items ?? NO_ITEMS
  const categories = exploreQuery.data?.categories ?? NO_ITEMS
  const managedHubs =
    exploreQuery.data?.managedHubs && exploreQuery.data.managedHubs.length > 0
      ? exploreQuery.data.managedHubs
      : FALLBACK_HUBS

  const activePlugins = useMemo(
    () => (pluginsQuery.data ?? []).filter((p) => p.enabled),
    [pluginsQuery.data],
  )
  const activeConnectors = useMemo(
    () => (mcpQuery.data ?? []).filter((s) => isMcpServerConnected(s)),
    [mcpQuery.data],
  )
  const connectedComposioApps = useMemo(
    () =>
      (connectorsCatalogQuery.data?.items ?? []).filter(
        (item) =>
          item.id.startsWith("composio:") &&
          item.id !== "composio:composio" &&
          Boolean(item.connected),
      ),
    [connectorsCatalogQuery.data?.items],
  )
  const activeStandaloneSkills = useMemo(
    () => (skillsQuery.data ?? []).filter((s) => s.enabled && !s.source?.startsWith("plugin:")),
    [skillsQuery.data],
  )
  const totalActiveCount =
    activePlugins.length +
    activeConnectors.length +
    connectedComposioApps.length +
    activeStandaloneSkills.length

  const previewItems = useMemo(() => {
    const out: {
      readonly key: string
      readonly name: string
      readonly slug: string
      readonly logoUrl?: string
      readonly kind: "plugin" | "connector" | "skill"
      readonly subtitle: string
      readonly to: string
    }[] = []
    for (const p of activePlugins.slice(0, 2)) {
      out.push({
        key: `plugin:${p.slug}`,
        name: p.name,
        slug: p.slug,
        kind: "plugin",
        subtitle: `${p.skills.length} skills · v${p.version}`,
        to: KIKO_ROUTES.explorePlugin(p.slug),
      })
    }
    for (const app of connectedComposioApps) {
      if (out.length >= 4) break
      out.push({
        key: app.id,
        name: app.name,
        slug: app.slug,
        ...(app.logoUrl ? { logoUrl: app.logoUrl } : {}),
        kind: "connector",
        subtitle: "Connector · Connected via Composio",
        to: KIKO_ROUTES.exploreConnector(app.id),
      })
    }
    for (const c of activeConnectors) {
      if (out.length >= 4) break
      out.push({
        key: `connector:${c.name}`,
        name: c.name,
        slug: c.name,
        kind: "connector",
        subtitle: "Connector · Connected",
        to: KIKO_ROUTES.exploreConnector(c.name),
      })
    }
    for (const s of activeStandaloneSkills) {
      if (out.length >= 4) break
      out.push({
        key: `skill:${s.name}`,
        name: s.name,
        slug: s.name,
        kind: "skill",
        subtitle: `Skill · ${s.description || "Installed skill"}`,
        to: KIKO_ROUTES.exploreSkill(s.name),
      })
    }
    for (const p of activePlugins.slice(2)) {
      if (out.length >= 4) break
      out.push({
        key: `plugin:${p.slug}`,
        name: p.name,
        slug: p.slug,
        kind: "plugin",
        subtitle: `${p.skills.length} skills · v${p.version}`,
        to: KIKO_ROUTES.explorePlugin(p.slug),
      })
    }
    return out
  }, [activePlugins, connectedComposioApps, activeConnectors, activeStandaloneSkills])

  const connectorItems = useMemo(
    () => items.filter((item) => item.kind === "connector"),
    [items],
  )
  const pluginItems = useMemo(() => items.filter((item) => item.kind === "plugin"), [items])
  const skillItems = useMemo(() => items.filter((item) => item.kind === "skill"), [items])

  const isSearching = debouncedQuery.trim().length > 0
  const isPendingDebounce = query.trim() !== debouncedQuery.trim()
  const isStaleResults = exploreQuery.isPlaceholderData || isPendingDebounce
  const isRefetching = exploreQuery.isFetching && !exploreQuery.isLoading && !isStaleResults

  const handleSelectItem = (item: CatalogItem) => {
    if (item.kind === "connector") {
      void navigate({ to: KIKO_ROUTES.exploreConnector(item.id) as never })
    } else if (item.kind === "plugin") {
      void navigate({ to: KIKO_ROUTES.explorePlugin(item.slug) as never })
    } else {
      void navigate({ to: KIKO_ROUTES.exploreSkill(item.slug) as never })
    }
  }

  const handleQuickAction = async (item: CatalogItem) => {
    if (item.installed || item.connected) {
      handleSelectItem(item)
      return
    }

    if (item.kind === "connector") {
      if (isComposioCatalogItem(item)) {
        const composioHubConnected = (mcpQuery.data ?? []).some(
          (s) =>
            isMcpServerConnected(s) &&
            s.url.trim().replace(/\/+$/, "").toLowerCase() === COMPOSIO_CONNECT_MCP_URL,
        )
        if (composioHubConnected && item.id.startsWith("composio:")) {
          addPendingQuickId(item.id)
          try {
            const res = await composioToolkit.mutateAsync({
              slug: item.slug,
              action: "connect",
            })
            if (res.connected) {
              toast.success(`${item.name} is connected via Composio`)
            } else if (res.redirectUrl) {
              window.open(res.redirectUrl, "_blank", "noopener,noreferrer")
              toast.info(`Finish authorizing ${item.name} in the opened Composio tab.`)
            } else {
              toast.info(res.message ?? `${item.name} is not connected yet in Composio.`)
            }
          } catch (err) {
            toast.error(err instanceof Error ? err.message : `Failed to connect ${item.name}`)
          } finally {
            removePendingQuickId(item.id)
          }
          return
        }
        setConnectState({
          open: true,
          mode: "hub",
          hubId: "composio",
          name: item.name,
          slug: item.slug,
          url: item.connectorUrl ?? COMPOSIO_CONNECT_MCP_URL,
          auth: "oauth",
          docsUrl: item.docsUrl ?? item.websiteUrl,
        })
        return
      }
      const auth = toConnectorAuth(item.authMode)
      setConnectState({
        open: true,
        mode: auth === "key" ? "headers" : "oauth",
        name: item.name,
        slug: item.slug,
        url: item.connectorUrl ?? "",
        auth,
        docsUrl: item.docsUrl ?? item.websiteUrl,
      })
      return
    }

    if (item.kind === "plugin") {
      if (!item.repoUrl) {
        toast.error("This plugin does not have a repository URL to install from.")
        return
      }
      addPendingQuickId(item.id)
      try {
        await installPlugin.mutateAsync({
          slug: item.slug,
          repoUrl: item.repoUrl,
          sourceId: item.sourceId,
        })
        toast.success(`Installed ${item.name}`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Failed to install ${item.name}`)
      } finally {
        removePendingQuickId(item.id)
      }
      return
    }

    if (item.kind === "skill") {
      if (!item.repoUrl) {
        void navigate({ to: KIKO_ROUTES.exploreSkill(item.slug) as never })
        return
      }
      addPendingQuickId(item.id)
      try {
        await importSkill.mutateAsync({ source: item.repoUrl })
        toast.success(`Imported skill ${item.name}`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Failed to import ${item.name}`)
      } finally {
        removePendingQuickId(item.id)
      }
    }
  }

  const handleRefreshAll = () => {
    void refreshCatalog
      .mutateAsync({})
      .then(() => toast.success("Catalogs refreshed"))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Refresh failed"))
  }

  const handleCreateWithYuki = () => {
    void navigate({ to: "/" })
    void sendMessage(MAIN_THREAD_ID, CREATE_WITH_YUKI_PROMPT)
  }

  const handleImportSkillSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!skillSourceUrl.trim()) return
    try {
      await importSkill.mutateAsync({ source: skillSourceUrl.trim() })
      toast.success("Skill imported")
      setSkillSourceUrl("")
      setImportSkillOpen(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to import skill")
    }
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <h1 className="mt-0.5 mb-[26px] font-title text-display font-normal tracking-tight text-primary">
          Explore
        </h1>

        <div className="flex flex-wrap gap-[22px]">
          <div>
            <div className="mb-3 text-footnote text-secondary">Yuki features</div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void navigate({ to: KIKO_ROUTES.routines() as never })}
                className="relative h-[90px] w-[150px] cursor-pointer rounded-[12px] bg-fill-ghost-hover px-[11px] pt-3.5 pb-2.5 text-left transition-colors duration-fast ease-out hover:bg-fill-ghost-selected"
              >
                <div className="mb-[15px] flex h-5 items-center text-primary">
                  <AppIcon icon={Clock01Icon} className="size-[17px]" />
                </div>
                <span className="absolute top-3 right-[11px] grid size-3.5 place-items-center text-primary">
                  <AppIcon icon={PinIcon} className="size-3.5 fill-current" />
                </span>
                <div className="text-body text-primary">Routines</div>
                <div className="truncate text-caption text-secondary">Run it at a set time</div>
              </button>

              <button
                type="button"
                onClick={() => void navigate({ to: KIKO_ROUTES.explorePlugins() as never })}
                className="relative h-[90px] w-[150px] cursor-pointer rounded-[12px] bg-fill-ghost-hover px-[11px] pt-3.5 pb-2.5 text-left transition-colors duration-fast ease-out hover:bg-fill-ghost-selected"
              >
                <div className="mb-[15px] flex h-5 items-center">
                  <img
                    src="/brand/yuki-fuji.svg"
                    alt=""
                    className="size-[22px] object-contain"
                  />
                </div>
                <div className="text-body text-primary">Your plugins</div>
                <div className="truncate text-caption text-secondary">
                  {totalActiveCount === 0
                    ? "Manage installed"
                    : `${totalActiveCount} active`}
                </div>
              </button>
            </div>
          </div>

          <div>
            <div className="mb-3 text-footnote text-secondary">Connector hubs</div>
            <div className="flex flex-wrap gap-3">
              {managedHubs.slice(0, 3).map((hub) => (
                <button
                  key={hub.id}
                  type="button"
                  onClick={() =>
                    setConnectState({
                      open: true,
                      mode: "hub",
                      hubId: hub.id,
                      name: hub.name,
                      url: "",
                    })
                  }
                  className="relative h-[90px] w-[150px] cursor-pointer rounded-[12px] bg-fill-ghost-hover px-[11px] pt-3.5 pb-2.5 text-left transition-colors duration-fast ease-out hover:bg-fill-ghost-selected"
                >
                  <div className="mb-[15px] flex h-5 items-center">
                    <ItemIcon
                      name={hub.name}
                      slug={hub.id}
                      kind="connector"
                      size="sm"
                      className="size-5 rounded-[5px]"
                    />
                  </div>
                  <div className="truncate text-body text-primary">{hub.name}</div>
                  <div className="truncate text-caption text-secondary">{hub.description}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        <SectionHeader
          title="Plugins"
          className="mt-[38px] mb-3.5"
          rightSlot={
            <Menu>
              <MenuTrigger className={ICON_BUTTON_CLASS} aria-label="Catalog options">
                <MoreDotsIcon size={17} />
              </MenuTrigger>
              <MenuContent align="end" width="content">
                <MenuItem onClick={() => setAddMarketplaceOpen(true)}>
                  <AppIcon icon={Store01Icon} className="size-4" />
                  <span>Add marketplace</span>
                </MenuItem>
                <MenuItem onClick={() => setSourcesOpen(true)}>
                  <AppIcon icon={SlidersHorizontalIcon} className="size-4" />
                  <span>Manage marketplaces</span>
                </MenuItem>
                <MenuItem onClick={handleRefreshAll} disabled={refreshCatalog.isPending}>
                  <AppIcon icon={RefreshIcon} className="size-4" />
                  <span>
                    {refreshCatalog.isPending ? "Refreshing…" : "Refresh all marketplaces"}
                  </span>
                </MenuItem>
                <MenuSeparator />
                <MenuItem onClick={() => setUploadOpen(true)}>
                  <AppIcon icon={Upload01Icon} className="size-4" />
                  <span>Upload plugin</span>
                </MenuItem>
                <MenuItem onClick={() => setConnectState({ open: true, mode: "oauth" })}>
                  <AppIcon icon={Plug01Icon} className="size-4" />
                  <span>Add custom connector</span>
                </MenuItem>
                <MenuItem onClick={() => setImportSkillOpen(true)}>
                  <AppIcon icon={SparklesIcon} className="size-4" />
                  <span>Import SKILL.md URL</span>
                </MenuItem>
              </MenuContent>
            </Menu>
          }
        />

        <SearchFilterBar
          query={query}
          onQueryChange={setQuery}
          segment={segment}
          onSegmentChange={setSegment}
          onOpenConnect={(mode = "oauth") => setConnectState({ open: true, mode })}
          onOpenSources={() => setSourcesOpen(true)}
          onUploadPlugin={() => setUploadOpen(true)}
          onAddMarketplace={() => setAddMarketplaceOpen(true)}
          onCreateWithYuki={handleCreateWithYuki}
          onRefresh={handleRefreshAll}
          isRefreshing={refreshCatalog.isPending}
          onImportSkill={() => setImportSkillOpen(true)}
        />

        {!isSearching && !isPendingDebounce ? (
          <>
            <SectionHeader
              title="Your plugins"
              actionLabel="Show all"
              onAction={() => void navigate({ to: KIKO_ROUTES.explorePlugins() as never })}
            />
            {previewItems.length > 0 ? (
              <div className="space-y-1">
                {previewItems.map((entry) => (
                  <div
                    key={entry.key}
                    className="-mx-2 flex items-center gap-2 rounded-[10px] px-2 py-2 transition-colors duration-fast ease-out hover:bg-fill-ghost-hover"
                  >
                    <button
                      type="button"
                      onClick={() => void navigate({ to: entry.to as never })}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-[15px] rounded-[7px] text-left focus-visible:shadow-focus focus-visible:outline-none"
                    >
                      <ItemIcon
                        name={entry.name}
                        slug={entry.slug}
                        logoUrl={entry.logoUrl}
                        kind={entry.kind}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-body text-primary">{entry.name}</div>
                        <div className="mt-px truncate text-footnote text-secondary">
                          {entry.subtitle}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label={`Manage ${entry.name}`}
                      onClick={() => void navigate({ to: KIKO_ROUTES.explorePlugins() as never })}
                      className={ICON_BUTTON_CLASS}
                    >
                      <MoreDotsIcon size={17} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-[10px] bg-fill-ghost-hover px-3.5 py-2.5 text-footnote text-secondary">
                <span>No plugins or connectors active yet.</span>
                <button
                  type="button"
                  onClick={() => setConnectState({ open: true, mode: "oauth" })}
                  className={SECONDARY_PILL_BUTTON_CLASS}
                >
                  Connect MCP
                </button>
              </div>
            )}
          </>
        ) : null}

        {exploreQuery.isLoading ? (
          <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-2" aria-busy="true">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[72px] rounded-[10px]" />
            ))}
          </div>
        ) : exploreQuery.isError ? (
          <div className="mt-8 rounded-[12px] bg-fill-ghost-hover px-5 py-8 text-center">
            <div className="text-body text-primary">Failed to load catalog</div>
            <div className="mt-1 text-footnote text-secondary">
              {exploreQuery.error instanceof Error
                ? exploreQuery.error.message
                : "Could not fetch catalog items right now."}
            </div>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => void exploreQuery.refetch()}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                Retry
              </button>
            </div>
          </div>
        ) : isSearching ? (
          <div
            className={cn(
              (isRefetching || isStaleResults) && "opacity-60 transition-opacity duration-fast",
            )}
            aria-busy={isRefetching || isStaleResults || undefined}
          >
            <SectionHeader title={`Results (${items.length})`} />
            {items.length > 0 ? (
              <CatalogGrid
                items={items}
                onSelect={handleSelectItem}
                onQuickAction={(item) => void handleQuickAction(item)}
                pendingIds={pendingQuickIds}
              />
            ) : (
              <div className="rounded-[12px] bg-fill-ghost-hover px-4 py-8 text-center text-footnote text-secondary">
                No matching connectors, plugins, or skills found for “{debouncedQuery.trim()}”.
              </div>
            )}
          </div>
        ) : items.length === 0 ? (
          <div className="mt-8 rounded-[12px] bg-fill-ghost-hover px-5 py-8 text-center">
            <div className="text-body text-primary">No catalog items loaded</div>
            <div className="mt-1 text-footnote text-secondary">
              Enable or add a live catalog source to discover connectors, plugins, and skills.
            </div>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={handleRefreshAll}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                Refresh catalogs
              </button>
              <button
                type="button"
                onClick={() => setSourcesOpen(true)}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                Manage sources
              </button>
            </div>
          </div>
        ) : (
          <div
            className={cn(
              (isRefetching || isStaleResults) && "opacity-60 transition-opacity duration-fast",
            )}
            aria-busy={isRefetching || isStaleResults || undefined}
          >
            {segment !== "skill" && connectorItems.length > 0 ? (
              <>
                <SectionHeader
                  title="Most used"
                  actionLabel={connectorItems.length > 8 ? "Show all" : undefined}
                  onAction={
                    connectorItems.length > 8 ? () => setSegment("connector") : undefined
                  }
                />
                <CatalogGrid
                  items={segment === "connector" ? connectorItems : connectorItems.slice(0, 8)}
                  onSelect={handleSelectItem}
                  onQuickAction={(item) => void handleQuickAction(item)}
                  pendingIds={pendingQuickIds}
                />
              </>
            ) : null}

            {segment === "all" && pluginItems.length > 0 ? (
              <>
                <SectionHeader title="Plugins & workflows" />
                <CatalogGrid
                  items={pluginItems.slice(0, 8)}
                  onSelect={handleSelectItem}
                  onQuickAction={(item) => void handleQuickAction(item)}
                  pendingIds={pendingQuickIds}
                />
              </>
            ) : null}

            {segment !== "connector" && skillItems.length > 0 ? (
              <>
                <SectionHeader
                  title="Skills"
                  actionLabel={skillItems.length > 8 ? "Show all" : undefined}
                  onAction={skillItems.length > 8 ? () => setSegment("skill") : undefined}
                />
                <CatalogGrid
                  items={segment === "skill" ? skillItems : skillItems.slice(0, 8)}
                  onSelect={handleSelectItem}
                  onQuickAction={(item) => void handleQuickAction(item)}
                  pendingIds={pendingQuickIds}
                />
              </>
            ) : null}
          </div>
        )}

        {categories.length > 0 && !isSearching ? (
          <>
            <SectionHeader title="Categories" />
            <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 sm:grid-cols-3">
              {categories.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() =>
                    void navigate({
                      to: KIKO_ROUTES.exploreCategory(slugifyCategory(category)) as never,
                    })
                  }
                  className="-mx-2 flex h-[26px] cursor-pointer items-center gap-2.5 rounded-[7px] px-2 text-left text-body text-primary transition-colors duration-fast ease-out hover:bg-fill-ghost-hover"
                >
                  <CategoryIcon category={category} />
                  <span className="truncate">{category}</span>
                </button>
              ))}
            </div>
          </>
        ) : null}

        <div className="mt-[54px] flex flex-wrap items-center justify-between gap-4 rounded-[12px] bg-fill-ghost-hover px-4 py-[18px]">
          <div>
            <div className="text-body text-primary">Add a catalog source</div>
            <div className="mt-1 text-footnote text-secondary">
              Connect any MCP registry, GitHub marketplace, or custom manifest URL.
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSourcesOpen(true)}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              <AppIcon icon={Layers01Icon} className="size-[15px]" />
              <span>Manage sources</span>
            </button>
            <button
              type="button"
              onClick={() => setAddMarketplaceOpen(true)}
              className={PRIMARY_PILL_BUTTON_CLASS}
            >
              Add marketplace
            </button>
          </div>
        </div>
      </div>

      <ConnectModal
        open={connectState.open}
        onOpenChange={(open) => setConnectState((prev) => ({ ...prev, open }))}
        managedHubs={managedHubs}
        initialMode={connectState.mode}
        initialHubId={connectState.hubId}
        initialName={connectState.name}
        initialSlug={connectState.slug}
        initialUrl={connectState.url}
        initialAuth={connectState.auth}
        initialDocsUrl={connectState.docsUrl}
      />

      <CatalogSourcesModal
        open={sourcesOpen}
        onOpenChange={setSourcesOpen}
        onAddMarketplace={() => setAddMarketplaceOpen(true)}
      />

      <UploadPluginModal open={uploadOpen} onOpenChange={setUploadOpen} />

      <AddMarketplaceModal open={addMarketplaceOpen} onOpenChange={setAddMarketplaceOpen} />

      <Dialog open={importSkillOpen} onOpenChange={setImportSkillOpen}>
        <DialogPopup className="max-w-[460px]">
          <DialogHeader>
            <DialogTitle className="font-title font-normal text-title">
              Import SKILL.md
            </DialogTitle>
            <DialogDescription>
              Paste a GitHub repository or direct path to a skill folder containing SKILL.md.
            </DialogDescription>
          </DialogHeader>
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => void handleImportSkillSubmit(e)}>
            <DialogPanel>
              <label className="mb-1.5 block text-footnote text-secondary" htmlFor="skill-source">
                GitHub URL or owner/repo/path
              </label>
              <Input
                id="skill-source"
                value={skillSourceUrl}
                onChange={(e) => setSkillSourceUrl(e.target.value)}
                placeholder="https://github.com/anthropics/skills/tree/main/skills/..."
                className="text-base pointer-fine:text-body"
              />
            </DialogPanel>
            <DialogFooter>
              <button
                type="button"
                onClick={() => setImportSkillOpen(false)}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importSkill.isPending || !skillSourceUrl.trim()}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                {importSkill.isPending ? "Importing…" : "Import"}
              </button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
    </div>
  )
}
