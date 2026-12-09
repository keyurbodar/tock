import { useNavigate, useParams } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Plug,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
} from "lucide-react"
import { type ReactElement, useCallback, useEffect, useMemo, useState } from "react"
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Skeleton,
  toast,
} from "~/components/ui"
import { MoreDotsIcon } from "~/components/ui/huge-icon"
import { cn } from "~/lib/utils"
import { sendMessage } from "~/state/app-store"
import {
  type CatalogItem,
  useCatalogExploreQuery,
  useCatalogToolsQuery,
  useComposioToolkitMutation,
  useMcpDeleteMutation,
  useMcpReconnectMutation,
  useMcpServersQuery,
  useMcpToolsQuery,
} from "~/state/queries"
import { ConnectModal, type ConnectModalMode, toConnectorAuth } from "./ConnectModal"
import {
  BackToPluginsLink,
  COMPOSIO_CONNECT_MCP_URL,
  CatalogGrid,
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  ICON_BUTTON_CLASS,
  ItemIcon,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  VerifiedBadge,
  extractHost,
  isComposioCatalogItem,
  isMcpServerConnected,
} from "./explore-shared"

const COMPOSIO_DASHBOARD_URL = "https://connect.composio.dev"

function formatAuthScheme(scheme: string): string {
  switch (scheme.toUpperCase()) {
    case "OAUTH2":
      return "OAuth 2.0"
    case "OAUTH1":
      return "OAuth 1.0"
    case "API_KEY":
      return "API Key"
    case "BEARER_TOKEN":
      return "Bearer Token"
    case "BASIC":
      return "Basic Auth"
    case "BASIC_WITH_JWT":
      return "Basic / JWT"
    case "NO_AUTH":
    case "NONE":
      return "No auth"
    default:
      return scheme.replace(/_/g, " ")
  }
}

type ToolGroupName =
  | "Read & Search"
  | "Create & Send"
  | "Update & Manage"
  | "Delete & Remove"
  | "Other"

const TOOL_GROUP_ORDER: readonly ToolGroupName[] = [
  "Read & Search",
  "Create & Send",
  "Update & Manage",
  "Delete & Remove",
  "Other",
]

function classifyToolGroup(name: string, key: string): ToolGroupName {
  const text = `${name} ${key}`.toLowerCase()
  if (/\b(delete|remove|trash|purge|revoke|destroy|clear|cancel|drop|unassign|unsubscribe)\b/.test(text)) {
    return "Delete & Remove"
  }
  if (/\b(create|add|insert|send|post|append|upload|reply|draft|compose|duplicate|invite|publish|schedule|submit|start|run|execute)\b/.test(text)) {
    return "Create & Send"
  }
  if (/\b(update|edit|modify|patch|set|move|archive|restore|mark|assign|rename|toggle|enable|disable|sync|batch|change|replace|configure)\b/.test(text)) {
    return "Update & Manage"
  }
  if (/\b(get|list|fetch|search|find|read|query|retrieve|lookup|check|count|show|describe|inspect|download|export|view)\b/.test(text)) {
    return "Read & Search"
  }
  return "Other"
}

export function ConnectorDetailPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { readonly id?: string }
  const rawId = decodeURIComponent(params.id ?? "")

  const [activeTab, setActiveTab] = useState<"overview" | "tools">("overview")
  const [toolSearch, setToolSearch] = useState("")
  const [connectorExpanded, setConnectorExpanded] = useState(true)
  const [connectOpen, setConnectOpen] = useState(false)
  const [connectMode, setConnectMode] = useState<ConnectModalMode>("oauth")
  const [copiedUrl, setCopiedUrl] = useState(false)
  const [awaitingToolkitAuth, setAwaitingToolkitAuth] = useState(false)
  const [toolkitConnectedOverride, setToolkitConnectedOverride] = useState<boolean | null>(null)

  const exploreQuery = useCatalogExploreQuery({})
  const mcpQuery = useMcpServersQuery()
  const reconnectMcp = useMcpReconnectMutation()
  const deleteMcp = useMcpDeleteMutation()
  const composioToolkit = useComposioToolkitMutation()

  const cachedCatalogItem = useMemo<CatalogItem | undefined>(() => {
    const items = exploreQuery.data?.items ?? []
    return items.find(
      (i) =>
        i.kind === "connector" &&
        (i.id === rawId ||
          i.slug === rawId ||
          i.name.toLowerCase() === rawId.toLowerCase()),
    )
  }, [exploreQuery.data?.items, rawId])

  const composioLookupSlug = rawId.startsWith("composio:") ? rawId.slice("composio:".length) : ""
  const composioLookupQuery = useCatalogExploreQuery(
    { query: composioLookupSlug, kind: "connector" },
    Boolean(composioLookupSlug && !cachedCatalogItem && !exploreQuery.isLoading),
  )

  const catalogItem = useMemo<CatalogItem | undefined>(() => {
    if (cachedCatalogItem) return cachedCatalogItem
    const items = composioLookupQuery.data?.items ?? []
    return items.find(
      (i) => i.kind === "connector" && (i.id === rawId || i.slug === composioLookupSlug),
    )
  }, [cachedCatalogItem, composioLookupQuery.data?.items, rawId, composioLookupSlug])

  const isComposioToolkit =
    rawId.startsWith("composio:") || Boolean(catalogItem?.id.startsWith("composio:"))

  const composioHubServer = useMemo(() => {
    const servers = mcpQuery.data ?? []
    return servers.find(
      (s) => s.url.trim().replace(/\/+$/, "").toLowerCase() === COMPOSIO_CONNECT_MCP_URL,
    )
  }, [mcpQuery.data])

  const liveServer = useMemo(() => {
    if (isComposioToolkit) return undefined
    const servers = mcpQuery.data ?? []
    return servers.find(
      (s) =>
        s.name.toLowerCase() === rawId.toLowerCase() ||
        (catalogItem && s.name.toLowerCase() === catalogItem.name.toLowerCase()) ||
        (catalogItem?.connectorUrl && s.url === catalogItem.connectorUrl),
    )
  }, [isComposioToolkit, mcpQuery.data, rawId, catalogItem])

  const isHubConnected = isMcpServerConnected(composioHubServer)
  const isConnected = isComposioToolkit
    ? isHubConnected && (toolkitConnectedOverride ?? Boolean(catalogItem?.connected))
    : isMcpServerConnected(liveServer)

  const toolsQuery = useMcpToolsQuery(
    liveServer?.name ?? "",
    Boolean(!isComposioToolkit && liveServer?.name && isConnected),
  )
  const catalogToolsItemId = isComposioToolkit ? (catalogItem?.id ?? rawId) : ""
  const catalogToolsQuery = useCatalogToolsQuery(catalogToolsItemId, isComposioToolkit)

  const name = catalogItem?.name ?? liveServer?.name ?? (isComposioToolkit ? composioLookupSlug : rawId)
  const slug = catalogItem?.slug ?? (isComposioToolkit ? composioLookupSlug : liveServer?.name ?? rawId)
  const publisher = catalogItem?.publisher ?? extractHost(liveServer?.url) ?? "Custom MCP"
  const description =
    catalogItem?.longDescription ??
    catalogItem?.description ??
    "Remote MCP connector registered with Yuki."
  const connectorUrl =
    catalogItem?.connectorUrl ??
    liveServer?.url ??
    (rawId.startsWith("composio:") ? COMPOSIO_CONNECT_MCP_URL : "")
  const isComposio = isComposioCatalogItem({
    id: catalogItem?.id ?? rawId,
    connectorUrl,
  })
  const host = extractHost(connectorUrl)
  const authMode = catalogItem?.authMode ?? liveServer?.authMode ?? "oauth"
  const authSchemes = catalogItem?.authSchemes ?? []
  const signInLabel =
    authSchemes.length > 0
      ? authSchemes.map(formatAuthScheme).join(" · ")
      : authMode === "oauth"
        ? "Required (OAuth)"
        : authMode === "headers"
          ? "API Key"
          : "No authentication required"

  interface ToolDisplayItem {
    readonly key: string
    readonly name: string
    readonly description?: string
  }

  const discoveredTools = useMemo<readonly ToolDisplayItem[]>(() => {
    if (isComposioToolkit && catalogToolsQuery.data && catalogToolsQuery.data.length > 0) {
      return catalogToolsQuery.data.map((t) => ({
        key: t.slug ?? t.name,
        name: t.name,
        ...(t.description ? { description: t.description } : {}),
      }))
    }
    if (toolsQuery.data && toolsQuery.data.length > 0) {
      return toolsQuery.data.map((t) =>
        typeof t === "string"
          ? { key: t, name: t }
          : { key: t.name, name: t.name, ...(t.description ? { description: t.description } : {}) },
      )
    }
    return (catalogItem?.tools ?? []).map((t) => ({ key: t, name: t }))
  }, [isComposioToolkit, catalogToolsQuery.data, toolsQuery.data, catalogItem?.tools])

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase()
    if (!q) return discoveredTools
    return discoveredTools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.key.toLowerCase().includes(q) ||
        (t.description?.toLowerCase().includes(q) ?? false),
    )
  }, [discoveredTools, toolSearch])

  const groupedTools = useMemo(() => {
    const buckets = new Map<ToolGroupName, ToolDisplayItem[]>()
    for (const group of TOOL_GROUP_ORDER) buckets.set(group, [])
    for (const tool of filteredTools) {
      const group = classifyToolGroup(tool.name, tool.key)
      buckets.get(group)!.push(tool)
    }
    return TOOL_GROUP_ORDER.map((group) => ({
      group,
      items: buckets.get(group) ?? [],
    })).filter((entry) => entry.items.length > 0)
  }, [filteredTools])

  const toolBadgeCount = discoveredTools.length > 0 ? discoveredTools.length : (catalogItem?.toolCount ?? 0)

  const tryPrompts = useMemo<readonly string[]>(() => {
    if (catalogItem?.tryPrompts && catalogItem.tryPrompts.length > 0) {
      return catalogItem.tryPrompts
    }
    return [
      `List available actions in ${name}`,
      `Summarize recent activity from ${name}`,
      `Search ${name} for my latest items`,
    ]
  }, [catalogItem?.tryPrompts, name])

  const relatedItems = useMemo(() => {
    const all = exploreQuery.data?.items ?? []
    const cats = new Set(catalogItem?.categories ?? [])
    return all
      .filter((i) => i.id !== catalogItem?.id && i.slug !== slug)
      .filter((i) => cats.size === 0 || i.categories.some((c) => cats.has(c)))
      .slice(0, 4)
  }, [exploreQuery.data?.items, catalogItem, slug])

  const handleCopyUrl = () => {
    if (!connectorUrl) return
    void navigator.clipboard.writeText(connectorUrl).then(() => {
      setCopiedUrl(true)
      toast.success("Connector URL copied")
    })
  }

  useEffect(() => {
    setActiveTab("overview")
    setToolSearch("")
    setAwaitingToolkitAuth(false)
    setToolkitConnectedOverride(null)
  }, [rawId])

  const runComposioToolkitAction = useCallback(
    async (action: "status" | "connect" | "reconnect" | "disconnect", silent = false) => {
      try {
        const res = await composioToolkit.mutateAsync({ slug, action })
        if (action === "disconnect") {
          setAwaitingToolkitAuth(false)
          setToolkitConnectedOverride(false)
          if (!silent) {
            toast.success(
              `Disconnected ${name} in Tock. You can also revoke upstream access in Composio Connect.`,
            )
          }
          return
        }
        if (!res.hubConnected) {
          setConnectMode("hub")
          setConnectOpen(true)
          return
        }
        setToolkitConnectedOverride(res.connected)
        if (res.connected) {
          setAwaitingToolkitAuth(false)
          if (!silent) toast.success(`${name} is connected via Composio`)
          return
        }
        if (action !== "status" && res.redirectUrl) {
          window.open(res.redirectUrl, "_blank", "noopener,noreferrer")
          setAwaitingToolkitAuth(true)
          toast.info(
            action === "reconnect"
              ? `Link another ${name} account in the opened Composio tab.`
              : `Finish authorizing ${name} in the opened Composio tab.`,
          )
          return
        }
        if (!silent) {
          toast.info(res.message ?? `${name} is not connected yet in Composio.`)
        }
      } catch (err) {
        if (!silent) {
          toast.error(err instanceof Error ? err.message : `Failed to connect ${name}`)
        }
      }
    },
    [composioToolkit, name, slug],
  )

  useEffect(() => {
    if (!isComposioToolkit || !isHubConnected || !slug) return
    let cancelled = false
    void composioToolkit
      .mutateAsync({ slug, action: "status" })
      .then((res) => {
        if (!cancelled && res.hubConnected) {
          setToolkitConnectedOverride(res.connected)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isComposioToolkit, isHubConnected, slug])

  useEffect(() => {
    if (!awaitingToolkitAuth || !isComposioToolkit || !isHubConnected) return
    let checked = false
    const checkOnceOnReturn = () => {
      if (checked) return
      checked = true
      void runComposioToolkitAction("status", true)
    }
    const onFocus = () => checkOnceOnReturn()
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkOnceOnReturn()
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [awaitingToolkitAuth, isComposioToolkit, isHubConnected, runComposioToolkitAction])

  const openConnect = () => {
    if (isComposioToolkit) {
      if (!isHubConnected) {
        setConnectMode("hub")
        setConnectOpen(true)
        return
      }
      void runComposioToolkitAction(isConnected ? "reconnect" : "connect")
      return
    }
    setConnectMode(isComposio ? "hub" : authMode === "headers" ? "headers" : "oauth")
    setConnectOpen(true)
  }

  const handleTryPrompt = (prompt: string) => {
    void navigate({ to: "/" })
    void sendMessage(MAIN_THREAD_ID, prompt)
  }

  if (exploreQuery.isLoading && mcpQuery.isLoading) {
    return (
      <div className={EXPLORE_PAGE_SHELL_CLASS}>
        <div className={EXPLORE_PAGE_INNER_CLASS}>
          <Skeleton className="h-6 w-24 rounded-[7px]" />
          <Skeleton className="mt-4 h-12 w-72 rounded-[10px]" />
          <Skeleton className="mt-8 h-32 w-full rounded-[12px]" />
        </div>
      </div>
    )
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <BackToPluginsLink onClick={() => void navigate({ to: "/explore" as never })} />

        <div className="mt-3.5 flex items-start gap-[15px]">
          <ItemIcon name={name} slug={slug} kind="connector" logoUrl={catalogItem?.logoUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="-mt-px mb-0.5 flex items-center gap-2 font-title text-title font-normal text-primary">
              <span className="truncate">{name}</span>
              {catalogItem?.verified ? <VerifiedBadge /> : null}
            </h1>
            <div className="truncate text-footnote text-secondary">
              By {publisher}
              {catalogItem?.description ? ` · ${catalogItem.description}` : ""}
            </div>
          </div>

          <div className="mt-1.5 flex shrink-0 items-center gap-1.5">
            <Menu>
              <MenuTrigger className={ICON_BUTTON_CLASS} aria-label="Connector options">
                <MoreDotsIcon size={17} />
              </MenuTrigger>
              <MenuContent align="end" width="content">
                {connectorUrl ? (
                  <MenuItem onClick={handleCopyUrl}>
                    <Copy className="size-4" />
                    <span>Copy connector URL</span>
                  </MenuItem>
                ) : null}
                {isComposioToolkit && isHubConnected ? (
                  <>
                    <MenuItem onClick={() => void runComposioToolkitAction("reconnect")}>
                      <UserPlus className="size-4" />
                      <span>{isConnected ? "Add another account" : "Connect in Composio"}</span>
                    </MenuItem>
                    <MenuItem onClick={() => void runComposioToolkitAction("status")}>
                      <RefreshCw className="size-4" />
                      <span>Check connection status</span>
                    </MenuItem>
                    <MenuItem
                      onClick={() =>
                        window.open(COMPOSIO_DASHBOARD_URL, "_blank", "noopener,noreferrer")
                      }
                    >
                      <ArrowUpRight className="size-4" />
                      <span>Manage &amp; revoke in Composio</span>
                    </MenuItem>
                    {isConnected ? (
                      <>
                        <MenuSeparator />
                        <MenuItem
                          variant="danger"
                          onClick={() => void runComposioToolkitAction("disconnect")}
                        >
                          <Trash2 className="size-4" />
                          <span>Disconnect</span>
                        </MenuItem>
                      </>
                    ) : null}
                  </>
                ) : null}
                {liveServer ? (
                  <>
                    <MenuItem
                      onClick={() =>
                        void reconnectMcp
                          .mutateAsync({
                            idOrName: liveServer.name,
                            callbackHost: window.location.origin,
                          })
                          .then(() => toast.success(`Reconnecting ${liveServer.name}…`))
                      }
                    >
                      <RefreshCw className="size-4" />
                      <span>Reconnect</span>
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      variant="danger"
                      onClick={() =>
                        void deleteMcp
                          .mutateAsync({ idOrName: liveServer.name })
                          .then(() => toast.success(`Disconnected ${liveServer.name}`))
                      }
                    >
                      <Trash2 className="size-4" />
                      <span>Disconnect</span>
                    </MenuItem>
                  </>
                ) : null}
              </MenuContent>
            </Menu>

            <button
              type="button"
              disabled={composioToolkit.isPending}
              onClick={
                isComposioToolkit && awaitingToolkitAuth && !isConnected
                  ? () => void runComposioToolkitAction("status")
                  : openConnect
              }
              className={
                isConnected ? SECONDARY_PILL_BUTTON_CLASS : PRIMARY_PILL_BUTTON_CLASS
              }
            >
              {isConnected ? (
                <>
                  <Check className="size-3.5 text-tint-green" />
                  <span>Connected</span>
                </>
              ) : composioToolkit.isPending ? (
                <span>Connecting…</span>
              ) : isComposioToolkit && awaitingToolkitAuth ? (
                <>
                  <RefreshCw className="size-3.5" />
                  <span>Verify connection</span>
                </>
              ) : (
                <>
                  <Plug className="size-3.5" />
                  <span>Connect</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mt-6 mb-6 flex items-center gap-1 border-b border-hairline pb-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className={cn(
              "h-7 cursor-pointer rounded-[7px] px-3 text-footnote transition-colors duration-fast ease-out",
              activeTab === "overview"
                ? "bg-fill-ghost-selected text-primary"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("tools")}
            className={cn(
              "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] px-3 text-footnote transition-colors duration-fast ease-out",
              activeTab === "tools"
                ? "bg-fill-ghost-selected text-primary"
                : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
            )}
          >
            <span>Tools</span>
            {toolBadgeCount > 0 ? (
              <span className="rounded-[5px] bg-fill-ghost-hover px-1.5 py-px text-2xs text-secondary">
                {toolBadgeCount}
              </span>
            ) : null}
          </button>
        </div>

        {activeTab === "tools" ? (
          <div>
            <div className="mb-4 flex items-center gap-2.5">
              <div className="flex h-8 flex-1 items-center gap-2 rounded-[9px] bg-fill-ghost-hover px-3 text-body text-primary">
                <Search className="size-3.5 shrink-0 text-secondary" />
                <input
                  type="text"
                  value={toolSearch}
                  onChange={(e) => setToolSearch(e.target.value)}
                  placeholder={`Search ${name} tools…`}
                  className="w-full border-0 bg-transparent text-footnote text-primary outline-none placeholder:text-secondary"
                />
                {toolSearch ? (
                  <button
                    type="button"
                    onClick={() => setToolSearch("")}
                    className="cursor-pointer bg-transparent p-0 text-caption text-secondary hover:text-primary"
                  >
                    Clear
                  </button>
                ) : null}
              </div>
              <span className="shrink-0 text-caption text-secondary">
                {filteredTools.length}
                {discoveredTools.length !== filteredTools.length
                  ? ` of ${discoveredTools.length}`
                  : ""}{" "}
                tools
              </span>
            </div>

            {catalogToolsQuery.isLoading || toolsQuery.isLoading ? (
              <div className="space-y-2 py-4">
                <Skeleton className="h-14 w-full rounded-[10px]" />
                <Skeleton className="h-14 w-full rounded-[10px]" />
                <Skeleton className="h-14 w-full rounded-[10px]" />
              </div>
            ) : groupedTools.length > 0 ? (
              <div className="max-h-[min(560px,calc(100vh-300px))] space-y-5 overflow-y-auto pr-1">
                {groupedTools.map(({ group, items: groupItems }) => (
                  <div key={group}>
                    <div className="mb-2 flex items-center justify-between px-0.5 text-caption font-medium text-secondary">
                      <span>{group}</span>
                      <span>{groupItems.length}</span>
                    </div>
                    <ul className="m-0 list-none space-y-1.5 p-0">
                      {groupItems.map((tool) => (
                        <li
                          key={tool.key}
                          className="rounded-[9px] bg-fill-ghost-hover px-3 py-2"
                        >
                          <div className="font-mono text-caption text-primary">{tool.name}</div>
                          {tool.description ? (
                            <div className="mt-0.5 text-caption text-secondary">
                              {tool.description}
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-[10px] bg-fill-ghost-hover px-4 py-6 text-center text-footnote text-secondary">
                {toolSearch
                  ? `No tools matching "${toolSearch}".`
                  : isConnected || isComposioToolkit
                    ? "No tools advertised by upstream yet."
                    : "Connect this connector to discover its live tools."}
              </div>
            )}
          </div>
        ) : (
          <>
        <p className="m-0 text-body text-primary">{description}</p>

        <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">Connectors</h2>
        <div className="rounded-[12px] bg-fill-ghost-hover py-1">
          <div
            role="button"
            tabIndex={0}
            onClick={() => setConnectorExpanded((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                setConnectorExpanded((v) => !v)
              }
            }}
            className="flex h-9 cursor-pointer items-center gap-[11px] px-3 text-body text-primary"
          >
            <ItemIcon name={name} slug={slug} kind="connector" logoUrl={catalogItem?.logoUrl} size="sm" />
            <span className="shrink-0 text-body text-primary">{name}</span>
            {host ? (
              <span className="hidden truncate text-footnote text-secondary sm:inline">
                {host}
              </span>
            ) : null}
            <span
              className={cn(
                "ml-auto mr-1.5 text-footnote",
                isConnected ? "text-tint-green" : "text-muted",
              )}
            >
              {isConnected
                ? "Connected"
                : isComposioToolkit && awaitingToolkitAuth
                  ? "Awaiting sign-in"
                  : isComposioToolkit && !isHubConnected
                    ? "Connect Composio first"
                    : "Not connected"}
            </span>
            <button
              type="button"
              disabled={composioToolkit.isPending}
              onClick={(e) => {
                e.stopPropagation()
                if (isComposioToolkit) {
                  if (!isHubConnected) {
                    setConnectMode("hub")
                    setConnectOpen(true)
                  } else if (awaitingToolkitAuth && !isConnected) {
                    void runComposioToolkitAction("status")
                  } else {
                    void runComposioToolkitAction(isConnected ? "reconnect" : "connect")
                  }
                } else if (liveServer) {
                  void reconnectMcp
                    .mutateAsync({
                      idOrName: liveServer.name,
                      callbackHost: window.location.origin,
                    })
                    .then(() => toast.success(`Reconnecting ${liveServer.name}…`))
                } else {
                  openConnect()
                }
              }}
              className={cn(SECONDARY_PILL_BUTTON_CLASS, "h-6 text-footnote")}
            >
              {composioToolkit.isPending
                ? "Connecting…"
                : isConnected
                  ? isComposioToolkit
                    ? "Add account"
                    : "Reconnect"
                  : isComposioToolkit && awaitingToolkitAuth
                    ? "Verify"
                    : "Connect"}
            </button>
            <ChevronDown
              className={cn(
                "size-[15px] shrink-0 text-secondary transition-transform duration-fast ease-out",
                connectorExpanded && "rotate-180",
              )}
            />
          </div>

          {connectorExpanded ? (
            <div className="px-3 pt-0.5 pb-2.5 pl-[39px]">
              <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2.5 text-footnote sm:grid-cols-[110px_1fr]">
                <dt className="text-secondary">Connector URL</dt>
                <dd className="m-0 flex flex-wrap items-center gap-1.5 text-primary">
                  <span className="break-all font-mono text-caption">
                    {connectorUrl || "Configure on connect"}
                  </span>
                  {connectorUrl ? (
                    <button
                      type="button"
                      onClick={handleCopyUrl}
                      aria-label="Copy connector URL"
                      className="grid size-4 cursor-pointer place-items-center text-secondary hover:text-primary"
                    >
                      {copiedUrl ? (
                        <Check className="size-3 text-tint-green" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                    </button>
                  ) : null}
                </dd>

                <dt className="text-secondary">Sign-in</dt>
                <dd className="m-0 text-primary">{signInLabel}</dd>

                <dt className="text-secondary">Tools</dt>
                <dd className="m-0 text-primary">
                  {toolBadgeCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("tools")}
                      className="cursor-pointer bg-transparent p-0 text-footnote text-secondary underline-offset-2 hover:text-primary hover:underline"
                    >
                      Browse {toolBadgeCount} available tools →
                    </button>
                  ) : (
                    <span className="text-secondary">
                      {isConnected ? "No tools advertised yet" : "Connect to discover available tools"}
                    </span>
                  )}
                </dd>
              </dl>
            </div>
          ) : null}
        </div>

        <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">Try it</h2>
        <div className="flex flex-wrap gap-2">
          {tryPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => handleTryPrompt(prompt)}
              className="grid h-[26px] cursor-pointer place-items-center rounded-[7px] bg-fill-ghost-hover px-2.5 text-footnote text-secondary transition-colors duration-fast ease-out hover:bg-fill-ghost-selected hover:text-primary"
            >
              {prompt}
            </button>
          ))}
        </div>

        <div className="mt-9 grid grid-cols-1 gap-x-[38px] md:grid-cols-2">
          <div>
            <div className="mb-1 text-footnote text-secondary">Developer</div>
            <div className="mb-[22px] flex flex-wrap items-center gap-2 text-body text-primary">
              <span>{publisher}</span>
              {catalogItem?.verified ? <VerifiedBadge pill /> : null}
            </div>

            <div className="mb-1 text-footnote text-secondary">Safety and access</div>
            <div className="mb-[22px] text-body text-primary">
              {host ? `Can send data to ${host}` : "Remote MCP server access"}
            </div>

            <div className="mb-1 text-footnote text-secondary">Authorization</div>
            <div className="mb-[22px] text-body text-primary">{signInLabel}</div>
          </div>

          <div>
            {catalogItem?.categories && catalogItem.categories.length > 0 ? (
              <>
                <div className="mb-1 text-footnote text-secondary">Category</div>
                <div className="mb-[22px] flex flex-wrap gap-1.5">
                  {catalogItem.categories.map((cat) => (
                    <span
                      key={cat}
                      className="inline-grid h-6 place-items-center rounded-[7px] bg-fill-ghost-selected px-2 text-footnote text-primary"
                    >
                      {cat}
                    </span>
                  ))}
                </div>
              </>
            ) : null}

            <div className="mb-1 text-footnote text-secondary">Source</div>
            <div className="mb-[22px] text-body text-primary">
              {catalogItem?.sourceLabel ?? "User configured"}
            </div>

            {catalogItem?.websiteUrl || catalogItem?.docsUrl || catalogItem?.privacyUrl ? (
              <>
                <div className="mb-1 text-footnote text-secondary">More info</div>
                <div className="mb-[22px] flex flex-wrap items-center gap-3 text-body">
                  {catalogItem.websiteUrl ? (
                    <a
                      href={catalogItem.websiteUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-tint-blue underline underline-offset-2"
                    >
                      <span>Developer website</span>
                      <ArrowUpRight className="size-3.5" />
                    </a>
                  ) : null}
                  {catalogItem.docsUrl ? (
                    <a
                      href={catalogItem.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-tint-blue underline underline-offset-2"
                    >
                      <span>Documentation</span>
                      <ArrowUpRight className="size-3.5" />
                    </a>
                  ) : null}
                  {catalogItem.privacyUrl ? (
                    <a
                      href={catalogItem.privacyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-tint-blue underline underline-offset-2"
                    >
                      <span>Privacy policy</span>
                      <ArrowUpRight className="size-3.5" />
                    </a>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
        </div>

        {relatedItems.length > 0 ? (
          <>
            <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">
              Related plugins
            </h2>
            <CatalogGrid
              items={relatedItems}
              onSelect={(item) => {
                if (item.kind === "connector") {
                  void navigate({ to: `/explore/connector/${encodeURIComponent(item.id)}` as never })
                } else if (item.kind === "plugin") {
                  void navigate({ to: `/explore/plugin/${encodeURIComponent(item.slug)}` as never })
                } else {
                  void navigate({ to: `/explore/skill/${encodeURIComponent(item.slug)}` as never })
                }
              }}
            />
          </>
        ) : null}
          </>
        )}
      </div>

      <ConnectModal
        open={connectOpen}
        onOpenChange={setConnectOpen}
        managedHubs={exploreQuery.data?.managedHubs}
        initialMode={connectMode}
        initialHubId={isComposio ? "composio" : undefined}
        initialName={name}
        initialSlug={slug}
        initialUrl={connectorUrl}
        initialAuth={toConnectorAuth(authMode)}
        initialDocsUrl={catalogItem?.docsUrl ?? catalogItem?.websiteUrl}
      />
    </div>
  )
}
