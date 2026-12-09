import { useNavigate, useParams } from "@tanstack/react-router"
import { type ReactElement, useMemo, useState } from "react"
import { Skeleton, toast } from "~/components/ui"
import {
  type CatalogItem,
  useCatalogExploreQuery,
  useCatalogRefreshMutation,
  useComposioToolkitMutation,
  useMcpServersQuery,
  usePluginInstallMutation,
  useSkillImportMutation,
} from "~/state/queries"
import { CatalogSourcesModal } from "./CatalogSourcesModal"
import { ConnectModal, type ConnectModalMode } from "./ConnectModal"
import {
  BackToPluginsLink,
  COMPOSIO_CONNECT_MCP_URL,
  CatalogGrid,
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  type ExploreSegment,
  SearchFilterBar,
  formatCategoryTitle,
  isComposioCatalogItem,
  isMcpServerConnected,
  slugifyCategory,
} from "./explore-shared"

export function ExploreCategoryPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { readonly slug?: string }
  const rawSlug = decodeURIComponent(params.slug ?? "")

  const [query, setQuery] = useState("")
  const [segment, setSegment] = useState<ExploreSegment>("all")
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [connectState, setConnectState] = useState<{
    readonly open: boolean
    readonly mode: ConnectModalMode
    readonly hubId?: string
    readonly name?: string
    readonly url?: string
  }>({ open: false, mode: "oauth" })
  const [pendingQuickId, setPendingQuickId] = useState<string | null>(null)

  const exploreQuery = useCatalogExploreQuery({
    query: query.trim() || undefined,
    kind: segment === "all" ? "all" : segment,
    category: rawSlug || undefined,
  })
  const refreshCatalog = useCatalogRefreshMutation()
  const installPlugin = usePluginInstallMutation()
  const importSkill = useSkillImportMutation()
  const composioToolkit = useComposioToolkitMutation()
  const mcpQuery = useMcpServersQuery()

  const categoryTitle = useMemo(() => {
    const matched = (exploreQuery.data?.categories ?? []).find(
      (c) => slugifyCategory(c) === rawSlug.toLowerCase(),
    )
    return matched ?? formatCategoryTitle(rawSlug || "Category")
  }, [exploreQuery.data?.categories, rawSlug])

  const items = exploreQuery.data?.items ?? []

  const handleSelectItem = (item: CatalogItem) => {
    if (item.kind === "connector") {
      void navigate({ to: `/explore/connector/${encodeURIComponent(item.id)}` as never })
    } else if (item.kind === "plugin") {
      void navigate({ to: `/explore/plugin/${encodeURIComponent(item.slug)}` as never })
    } else {
      void navigate({ to: `/explore/skill/${encodeURIComponent(item.slug)}` as never })
    }
  }

  const handleQuickAction = async (item: CatalogItem) => {
    if (item.kind === "connector") {
      if (isComposioCatalogItem(item)) {
        const composioHubConnected = (mcpQuery.data ?? []).some(
          (s) =>
            isMcpServerConnected(s) &&
            s.url.trim().replace(/\/+$/, "").toLowerCase() === COMPOSIO_CONNECT_MCP_URL,
        )
        if (composioHubConnected && item.id.startsWith("composio:")) {
          setPendingQuickId(item.id)
          try {
            const res = await composioToolkit.mutateAsync({
              slug: item.slug,
              action: item.connected ? "reconnect" : "connect",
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
            setPendingQuickId(null)
          }
          return
        }
        setConnectState({
          open: true,
          mode: "hub",
          hubId: "composio",
          name: item.name,
          url: item.connectorUrl ?? COMPOSIO_CONNECT_MCP_URL,
        })
        return
      }
      setConnectState({
        open: true,
        mode: item.authMode === "headers" ? "headers" : "oauth",
        name: item.name,
        url: item.connectorUrl ?? "",
      })
      return
    }
    if (item.kind === "plugin" && item.repoUrl && !item.installed) {
      setPendingQuickId(item.id)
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
        setPendingQuickId(null)
      }
      return
    }
    if (item.kind === "skill" && item.repoUrl && !item.installed) {
      setPendingQuickId(item.id)
      try {
        await importSkill.mutateAsync({ source: item.repoUrl })
        toast.success(`Imported ${item.name}`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Failed to import ${item.name}`)
      } finally {
        setPendingQuickId(null)
      }
      return
    }
    handleSelectItem(item)
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <BackToPluginsLink onClick={() => void navigate({ to: "/explore" as never })} />
        <h1 className="mt-2 mb-[22px] font-title text-display font-normal tracking-tight text-primary">
          {categoryTitle}
        </h1>

        <SearchFilterBar
          query={query}
          onQueryChange={setQuery}
          segment={segment}
          onSegmentChange={setSegment}
          onOpenConnect={(mode = "oauth") => setConnectState({ open: true, mode })}
          onOpenSources={() => setSourcesOpen(true)}
          onRefresh={() => void refreshCatalog.mutateAsync({})}
          isRefreshing={refreshCatalog.isPending}
        />

        <div className="mt-[22px] mb-2 text-footnote text-secondary">Most used first</div>

        {exploreQuery.isLoading ? (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[72px] rounded-[10px]" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="mt-4 rounded-[12px] bg-fill-ghost-hover px-4 py-8 text-center text-footnote text-secondary">
            No connectors, plugins, or skills found in {categoryTitle}.
          </div>
        ) : (
          <CatalogGrid
            items={items}
            onSelect={handleSelectItem}
            onQuickAction={(item) => void handleQuickAction(item)}
            pendingId={pendingQuickId}
          />
        )}
      </div>

      <ConnectModal
        open={connectState.open}
        onOpenChange={(open) => setConnectState((prev) => ({ ...prev, open }))}
        managedHubs={exploreQuery.data?.managedHubs}
        initialMode={connectState.mode}
        initialHubId={connectState.hubId}
        initialName={connectState.name}
        initialUrl={connectState.url}
      />

      <CatalogSourcesModal open={sourcesOpen} onOpenChange={setSourcesOpen} />
    </div>
  )
}
