import { useNavigate } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Plug,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react"
import { type ReactElement, useMemo, useState } from "react"
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
  Skeleton,
  Switch,
  toast,
} from "~/components/ui"
import { MoreDotsIcon } from "~/components/ui/huge-icon"
import { sendMessage } from "~/state/app-store"
import {
  useCatalogExploreQuery,
  useCatalogRefreshMutation,
  useMcpDeleteMutation,
  useMcpEnableMutation,
  useMcpReconnectMutation,
  useMcpServersQuery,
  usePluginRefreshMutation,
  usePluginToggleMutation,
  usePluginUninstallMutation,
  usePluginsQuery,
  useSkillDeleteMutation,
  useSkillsDetailQuery,
} from "~/state/queries"
import { CatalogSourcesModal } from "./CatalogSourcesModal"
import { ConnectModal, type ConnectModalMode } from "./ConnectModal"
import {
  BackToPluginsLink,
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  type ExploreSegment,
  ICON_BUTTON_CLASS,
  ItemIcon,
  SECONDARY_PILL_BUTTON_CLASS,
  SearchFilterBar,
  isMcpServerConnected,
  isMcpServerNeedsAuth,
} from "./explore-shared"

interface InstalledEntry {
  readonly id: string
  readonly kind: "plugin" | "connector" | "skill"
  readonly name: string
  readonly slug: string
  readonly logoUrl?: string
  readonly detailId?: string
  readonly subtitle: string
  readonly active: boolean
  readonly includedSkills?: readonly string[]
  readonly url?: string
}

export function YourPluginsPage(): ReactElement {
  const navigate = useNavigate()
  const [query, setQuery] = useState("")
  const [segment, setSegment] = useState<ExploreSegment>("all")
  const [expandedPlugins, setExpandedPlugins] = useState<ReadonlySet<string>>(() => new Set())
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [connectState, setConnectState] = useState<{
    readonly open: boolean
    readonly mode: ConnectModalMode
    readonly name?: string
    readonly url?: string
  }>({ open: false, mode: "oauth" })

  const pluginsQuery = usePluginsQuery()
  const mcpQuery = useMcpServersQuery()
  const skillsQuery = useSkillsDetailQuery()
  const catalogQuery = useCatalogExploreQuery({ kind: "connector" })

  const togglePlugin = usePluginToggleMutation()
  const uninstallPlugin = usePluginUninstallMutation()
  const refreshPlugin = usePluginRefreshMutation()
  const enableMcp = useMcpEnableMutation()
  const deleteMcp = useMcpDeleteMutation()
  const reconnectMcp = useMcpReconnectMutation()
  const deleteSkill = useSkillDeleteMutation()
  const refreshCatalog = useCatalogRefreshMutation()

  const entries = useMemo<readonly InstalledEntry[]>(() => {
    const list: InstalledEntry[] = []

    for (const plugin of pluginsQuery.data ?? []) {
      list.push({
        id: `plugin:${plugin.slug}`,
        kind: "plugin",
        name: plugin.name,
        slug: plugin.slug,
        subtitle: `Plugin · ${plugin.skills.length} skill${plugin.skills.length === 1 ? "" : "s"} · v${plugin.version}`,
        active: plugin.enabled,
        includedSkills: plugin.skills.map((s) => s.name),
      })
    }

    for (const server of mcpQuery.data ?? []) {
      const connected = isMcpServerConnected(server)
      const needsAuth = isMcpServerNeedsAuth(server)
      const statusLabel = !server.enabled
        ? "Disabled"
        : connected
          ? "Connected"
          : needsAuth
            ? "Needs sign-in"
            : "Disconnected"
      list.push({
        id: `connector:${server.name}`,
        kind: "connector",
        name: server.name,
        slug: server.name,
        subtitle: `Connector · ${statusLabel}`,
        active: connected,
        url: server.url,
      })
    }

    for (const item of catalogQuery.data?.items ?? []) {
      if (!item.id.startsWith("composio:") || !item.connected) continue
      list.push({
        id: item.id,
        kind: "connector",
        name: item.name,
        slug: item.slug,
        ...(item.logoUrl ? { logoUrl: item.logoUrl } : {}),
        detailId: item.id,
        subtitle: "Connector · Connected via Composio",
        active: true,
        url: item.connectorUrl,
      })
    }

    for (const skill of skillsQuery.data ?? []) {
      if (skill.source?.startsWith("plugin:")) continue
      list.push({
        id: `skill:${skill.name}`,
        kind: "skill",
        name: skill.name,
        slug: skill.name,
        subtitle: `Skill · ${skill.description || "Installed skill"}`,
        active: skill.enabled,
      })
    }

    const needle = query.trim().toLowerCase()
    return list.filter((entry) => {
      if (segment === "connector" && entry.kind !== "connector") return false
      if (segment === "skill" && entry.kind !== "skill" && entry.kind !== "plugin") return false
      if (!needle) return true
      return (
        entry.name.toLowerCase().includes(needle) ||
        entry.subtitle.toLowerCase().includes(needle)
      )
    })
  }, [pluginsQuery.data, mcpQuery.data, catalogQuery.data?.items, skillsQuery.data, query, segment])

  const activeEntries = useMemo(() => entries.filter((e) => e.active), [entries])
  const inactiveEntries = useMemo(() => entries.filter((e) => !e.active), [entries])

  const isLoading = pluginsQuery.isLoading || mcpQuery.isLoading || skillsQuery.isLoading

  const handleInspect = (entry: InstalledEntry) => {
    if (entry.kind === "plugin") {
      void navigate({ to: `/explore/plugin/${encodeURIComponent(entry.slug)}` as never })
    } else if (entry.kind === "connector") {
      void navigate({
        to: `/explore/connector/${encodeURIComponent(entry.detailId ?? entry.slug)}` as never,
      })
    } else {
      void navigate({ to: `/explore/skill/${encodeURIComponent(entry.slug)}` as never })
    }
  }

  const handleTry = (entry: InstalledEntry) => {
    const prompt =
      entry.kind === "connector"
        ? `Show me what you can do with the ${entry.name} connector.`
        : `Use the ${entry.name} ${entry.kind} to help me get started.`
    void navigate({ to: "/" })
    void sendMessage(MAIN_THREAD_ID, prompt)
  }

  const togglePluginIncluded = (slug: string) => {
    setExpandedPlugins((prev) => {
      const next = new Set(prev)
      if (next.has(slug)) next.delete(slug)
      else next.add(slug)
      return next
    })
  }

  const renderEntryRow = (entry: InstalledEntry) => {
    const isExpanded = expandedPlugins.has(entry.slug)
    const skills = entry.includedSkills ?? []

    return (
      <div key={entry.id} className="py-2.5">
        <div className="flex items-center gap-[15px]">
          <button
            type="button"
            onClick={() => handleInspect(entry)}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-[15px] text-left"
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
              <div className="mt-px truncate text-footnote text-secondary">{entry.subtitle}</div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {entry.active ? (
              <button
                type="button"
                onClick={() => handleTry(entry)}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                <Sparkles className="size-3.5" />
                <span>Try</span>
              </button>
            ) : entry.kind === "connector" ? (
              <button
                type="button"
                onClick={() =>
                  void reconnectMcp
                    .mutateAsync({
                      idOrName: entry.slug,
                      callbackHost: window.location.origin,
                    })
                    .then(() => toast.success(`Reconnecting ${entry.name}…`))
                    .catch(() =>
                      setConnectState({
                        open: true,
                        mode: "oauth",
                        name: entry.name,
                        url: entry.url ?? "",
                      }),
                    )
                }
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                <Plug className="size-3.5" />
                <span>Connect</span>
              </button>
            ) : entry.kind === "plugin" ? (
              <button
                type="button"
                onClick={() =>
                  void togglePlugin
                    .mutateAsync({ slug: entry.slug, enabled: true })
                    .then(() => toast.success(`Enabled ${entry.name}`))
                }
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                Enable
              </button>
            ) : null}

            {entry.kind === "plugin" ? (
              <Switch
                checked={entry.active}
                label={`Toggle ${entry.name}`}
                onCheckedChange={(checked) =>
                  void togglePlugin.mutateAsync({ slug: entry.slug, enabled: checked })
                }
              />
            ) : entry.kind === "connector" ? (
              <Switch
                checked={entry.active}
                label={`Toggle ${entry.name}`}
                onCheckedChange={(checked) =>
                  void enableMcp.mutateAsync({ idOrName: entry.slug, enabled: checked })
                }
              />
            ) : null}

            <Menu>
              <MenuTrigger className={ICON_BUTTON_CLASS} aria-label={`Actions for ${entry.name}`}>
                <MoreDotsIcon size={17} />
              </MenuTrigger>
              <MenuContent align="end" width="content">
                <MenuItem onClick={() => handleInspect(entry)}>
                  <ExternalLink className="size-4" />
                  <span>Inspect details</span>
                </MenuItem>
                {entry.kind === "plugin" ? (
                  <MenuItem
                    onClick={() =>
                      void refreshPlugin
                        .mutateAsync({ slug: entry.slug })
                        .then(() => toast.success(`Refreshed ${entry.name}`))
                    }
                  >
                    <RefreshCw className="size-4" />
                    <span>Refresh from repo</span>
                  </MenuItem>
                ) : null}
                {entry.kind === "connector" ? (
                  <MenuItem
                    onClick={() =>
                      void reconnectMcp
                        .mutateAsync({
                          idOrName: entry.slug,
                          callbackHost: window.location.origin,
                        })
                        .then(() => toast.success(`Reconnected ${entry.name}`))
                    }
                  >
                    <RefreshCw className="size-4" />
                    <span>Reconnect</span>
                  </MenuItem>
                ) : null}
                <MenuSeparator />
                <MenuItem
                  variant="danger"
                  onClick={() => {
                    if (entry.kind === "plugin") {
                      void uninstallPlugin
                        .mutateAsync({ slug: entry.slug })
                        .then(() => toast.success(`Uninstalled ${entry.name}`))
                    } else if (entry.kind === "connector") {
                      void deleteMcp
                        .mutateAsync({ idOrName: entry.slug })
                        .then(() => toast.success(`Disconnected ${entry.name}`))
                    } else {
                      void deleteSkill
                        .mutateAsync({ name: entry.slug })
                        .then(() => toast.success(`Deleted ${entry.name}`))
                    }
                  }}
                >
                  <Trash2 className="size-4" />
                  <span>
                    {entry.kind === "connector"
                      ? "Disconnect"
                      : entry.kind === "plugin"
                        ? "Uninstall"
                        : "Delete"}
                  </span>
                </MenuItem>
              </MenuContent>
            </Menu>
          </div>
        </div>

        {entry.kind === "plugin" && skills.length > 0 ? (
          <div className="mt-3 pl-[41px]">
            <button
              type="button"
              onClick={() => togglePluginIncluded(entry.slug)}
              className="flex cursor-pointer items-center gap-2 text-body text-secondary transition-colors duration-fast ease-out hover:text-primary"
            >
              {isExpanded ? (
                <ChevronDown className="size-[15px]" />
              ) : (
                <ChevronRight className="size-[15px]" />
              )}
              <span>
                Included:{" "}
                {skills.slice(0, 2).join(", ")}
                {skills.length > 2 ? ` and ${skills.length - 2} more` : ""}
              </span>
            </button>
            {isExpanded ? (
              <div className="mt-2 flex flex-wrap gap-1.5 pl-5">
                {skills.map((skillName) => (
                  <button
                    key={skillName}
                    type="button"
                    onClick={() =>
                      void navigate({
                        to: `/explore/plugin/${encodeURIComponent(entry.slug)}` as never,
                        search: {
                          tab: "files",
                          file: `skills/${skillName}/SKILL.md`,
                        } as never,
                      })
                    }
                    className="cursor-pointer rounded-[7px] bg-fill-ghost-hover px-2.5 py-1 text-footnote text-primary transition-colors duration-fast ease-out hover:bg-fill-ghost-selected"
                  >
                    {skillName}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <BackToPluginsLink onClick={() => void navigate({ to: "/explore" as never })} />
        <h1 className="mt-2 mb-[22px] font-title text-display font-normal tracking-tight text-primary">
          Your plugins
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

        {isLoading ? (
          <div className="mt-8 space-y-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <Skeleton key={idx} className="h-14 rounded-[10px]" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <div className="mt-9 rounded-[12px] bg-fill-ghost-hover px-5 py-8 text-center">
            <div className="text-body text-primary">No installed plugins or connectors yet</div>
            <div className="mt-1 text-footnote text-secondary">
              Browse Explore to install plugins or connect a remote MCP server.
            </div>
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => void navigate({ to: "/explore" as never })}
                className={SECONDARY_PILL_BUTTON_CLASS}
              >
                Browse Explore
              </button>
            </div>
          </div>
        ) : (
          <>
            <h2 className="mt-9 mb-[18px] text-heading font-medium text-primary">
              Active ({activeEntries.length})
            </h2>
            {activeEntries.length > 0 ? (
              <div className="divide-y divide-hairline">{activeEntries.map(renderEntryRow)}</div>
            ) : (
              <div className="text-footnote text-secondary">No active items right now.</div>
            )}

            {inactiveEntries.length > 0 ? (
              <>
                <h2 className="mt-9 mb-[18px] text-heading font-medium text-primary">
                  Not active ({inactiveEntries.length})
                </h2>
                <div className="divide-y divide-hairline">
                  {inactiveEntries.map(renderEntryRow)}
                </div>
              </>
            ) : null}
          </>
        )}
      </div>

      <ConnectModal
        open={connectState.open}
        onOpenChange={(open) => setConnectState((prev) => ({ ...prev, open }))}
        initialMode={connectState.mode}
        initialName={connectState.name}
        initialUrl={connectState.url}
      />
      <CatalogSourcesModal open={sourcesOpen} onOpenChange={setSourcesOpen} />
    </div>
  )
}
