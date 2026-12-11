import { useNavigate, useParams } from "@tanstack/react-router"
import { KIKO_ROUTES, MAIN_THREAD_ID } from "@kiko/protocol"
import { type FormEvent, type ReactElement, useMemo, useState } from "react"
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Input, Skeleton } from "~/components/ui/controls"
import { toast } from "~/components/ui/toast"
import { cn } from "~/lib/utils"
import { sendMessage } from "~/state/app-store"
import {
  type CatalogItem,
  useCatalogExploreQuery,
  useCatalogRefreshMutation,
  useComposioToolkitMutation,
  useMcpServersQuery,
  usePluginInstallMutation,
  useSkillImportMutation,
} from "~/state/queries"
import { AddMarketplaceModal } from "./AddMarketplaceModal"
import { CatalogSourcesModal } from "./CatalogSourcesModal"
import { ConnectModal, type ConnectModalMode, type ConnectorAuth, toConnectorAuth } from "./ConnectModal"
import { UploadPluginModal } from "./UploadPluginModal"
import {
  BackToPluginsLink,
  COMPOSIO_CONNECT_MCP_URL,
  CREATE_WITH_YUKI_PROMPT,
  CatalogGrid,
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  type ExploreSegment,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  SearchFilterBar,
  formatCategoryTitle,
  isComposioCatalogItem,
  isMcpServerConnected,
  slugifyCategory,
  useDebouncedValue,
} from "./explore-shared"

export function ExploreCategoryPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { readonly slug?: string }
  const rawSlug = params.slug ?? ""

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
    category: rawSlug || undefined,
  })
  const refreshCatalog = useCatalogRefreshMutation()
  const installPlugin = usePluginInstallMutation()
  const importSkill = useSkillImportMutation()
  const composioToolkit = useComposioToolkitMutation()
  const mcpQuery = useMcpServersQuery()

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

  const categoryTitle = useMemo(() => {
    const matched = (exploreQuery.data?.categories ?? []).find(
      (c) => slugifyCategory(c) === rawSlug.toLowerCase(),
    )
    return matched ?? formatCategoryTitle(rawSlug || "Category")
  }, [exploreQuery.data?.categories, rawSlug])

  const items = exploreQuery.data?.items ?? []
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
    if (item.kind === "plugin" && item.repoUrl) {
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
    if (item.kind === "skill" && item.repoUrl) {
      addPendingQuickId(item.id)
      try {
        await importSkill.mutateAsync({ source: item.repoUrl })
        toast.success(`Imported ${item.name}`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : `Failed to import ${item.name}`)
      } finally {
        removePendingQuickId(item.id)
      }
      return
    }
    handleSelectItem(item)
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
        <BackToPluginsLink onClick={() => void navigate({ to: KIKO_ROUTES.explore() as never })} />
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
          onUploadPlugin={() => setUploadOpen(true)}
          onAddMarketplace={() => setAddMarketplaceOpen(true)}
          onCreateWithYuki={handleCreateWithYuki}
          onRefresh={handleRefreshAll}
          isRefreshing={refreshCatalog.isPending}
          onImportSkill={() => setImportSkillOpen(true)}
        />

        <div className="mt-[22px] mb-2 text-footnote text-secondary">Most used first</div>

        {exploreQuery.isLoading ? (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2" aria-busy="true">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-[72px] rounded-[10px]" />
            ))}
          </div>
        ) : exploreQuery.isError ? (
          <div className="mt-4 rounded-[12px] bg-fill-ghost-hover px-5 py-8 text-center">
            <div className="text-body text-primary">Failed to load {categoryTitle}</div>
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
        ) : items.length === 0 ? (
          <div className="mt-4 rounded-[12px] bg-fill-ghost-hover px-4 py-8 text-center text-footnote text-secondary">
            No connectors, plugins, or skills found in {categoryTitle}.
          </div>
        ) : (
          <div
            className={cn(
              (isRefetching || isStaleResults) && "opacity-60 transition-opacity duration-fast",
            )}
            aria-busy={isRefetching || isStaleResults || undefined}
          >
            <CatalogGrid
              items={items}
              onSelect={handleSelectItem}
              onQuickAction={(item) => void handleQuickAction(item)}
              pendingIds={pendingQuickIds}
            />
          </div>
        )}
      </div>

      <ConnectModal
        open={connectState.open}
        onOpenChange={(open) => setConnectState((prev) => ({ ...prev, open }))}
        managedHubs={exploreQuery.data?.managedHubs}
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
              <label className="mb-1.5 block text-footnote text-secondary" htmlFor="category-skill-source">
                GitHub URL or owner/repo/path
              </label>
              <Input
                id="category-skill-source"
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
