import { ArrowDown01Icon, ArrowUpRight01Icon, BotIcon, ComputerTerminal01Icon, Copy01Icon, Delete02Icon, File02Icon, FlashIcon, PlusSignIcon, RefreshIcon, SparklesIcon, Tick02Icon } from "@hugeicons/core-free-icons"
import { useNavigate, useParams, useSearch } from "@tanstack/react-router"
import { KIKO_ROUTES, MAIN_THREAD_ID } from "@kiko/protocol"
import { type ReactElement, useCallback, useMemo, useState } from "react"
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { Skeleton } from "~/components/ui/skeleton"
import { toast } from "~/components/ui/toast"
import { AppIcon, MoreDotsIcon } from "~/components/ui/huge-icon"
import { callBackend } from "~/backend/calls"
import { cn } from "~/lib/utils"
import { sendMessage } from "~/state/app-store"
import {
  type CatalogConnectorSpec,
  type CatalogSkillSpec,
  type PluginAgentSpec,
  type PluginCommandSpec,
  type PluginHookSpec,
  readCatalogRepoFile,
  useCatalogExploreQuery,
  useCatalogInspectPluginQuery,
  useMcpServersQuery,
  usePluginInstallMutation,
  usePluginRefreshMutation,
  usePluginToggleMutation,
  usePluginUninstallMutation,
  usePluginsQuery,
} from "~/state/queries"
import { ConnectModal, type ConnectModalMode, type ConnectorAuth, toConnectorAuth } from "./ConnectModal"
import { SkillMarkdownViewer, type SkillViewMode } from "./SkillMarkdownViewer"
import {
  BackToPluginsLink,
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  ICON_BUTTON_CLASS,
  ItemIcon,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  VerifiedBadge,
  extractHost,
  extractRepoSlug,
  formatShortDate,
  isMcpServerConnected,
  ExploreDetailSkeleton,
} from "./explore-shared"
import { NO_ITEMS } from "~/lib/no-items"

function toggleSetKey(prev: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(prev)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  return next
}

function hookKindLabel(kind: PluginHookSpec["kind"]): string {
  if (kind === "prompt") return "Prompt hook"
  if (kind === "command") return "Command hook"
  return "Hook"
}


const SAMPLE_FILE = {
  title: "SKILL.md",
  lines: [
    "Use this skill when the owner asks for a weekly summary of their projects and open work.",
    "Collect what changed since the last summary, group it by project, and flag anything waiting on them.",
    "Keep it short: one line per change, newest first.",
  ],
}

export function PluginDetailPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as {
    readonly id?: string
    readonly slug?: string
  }
  const search = useSearch({ strict: false }) as {
    readonly tab?: string
    readonly file?: string
    readonly view?: string
  }
  const slug = params.id ?? params.slug ?? ""

  const [activeTab, setActiveTab] = useState<"overview" | "files">(
    search.tab === "files" ? "files" : "overview",
  )
  const [selectedFile, setSelectedFile] = useState<string | undefined>(search.file)
  const [viewMode, setViewMode] = useState<SkillViewMode>(
    search.view === "raw" ? "raw" : "md",
  )
  const [disableConfirmOpen, setDisableConfirmOpen] = useState(false)
  const [expandedConnectors, setExpandedConnectors] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [expandedCommands, setExpandedCommands] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedSkills, setExpandedSkills] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedAgents, setExpandedAgents] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedHooks, setExpandedHooks] = useState<ReadonlySet<string>>(() => new Set())
  const [showAllSkills, setShowAllSkills] = useState(false)

  const [connectState, setConnectState] = useState<{
    readonly open: boolean
    readonly mode: ConnectModalMode
    readonly auth?: ConnectorAuth
    readonly name?: string
    readonly url?: string
  }>({ open: false, mode: "oauth" })

  const pluginsQuery = usePluginsQuery()
  const exploreQuery = useCatalogExploreQuery({})
  const mcpQuery = useMcpServersQuery()

  const installPlugin = usePluginInstallMutation()
  const togglePlugin = usePluginToggleMutation()
  const uninstallPlugin = usePluginUninstallMutation()
  const refreshPlugin = usePluginRefreshMutation()

  const installedPlugin = useMemo(
    () => (pluginsQuery.data ?? []).find((p) => p.slug === slug),
    [pluginsQuery.data, slug],
  )

  const catalogItem = useMemo(
    () =>
      (exploreQuery.data?.items ?? []).find(
        (i) => i.kind === "plugin" && (i.slug === slug || i.id === slug),
      ),
    [exploreQuery.data?.items, slug],
  )

  const inspectQuery = useCatalogInspectPluginQuery(
    slug,
    catalogItem?.repoUrl,
    !installedPlugin && Boolean(catalogItem?.repoUrl),
  )
  const inspectedPlugin = installedPlugin ? undefined : (inspectQuery.data ?? undefined)
  const sourcePlugin = installedPlugin ?? inspectedPlugin
  const isInspectingUninstalled = !installedPlugin && inspectQuery.isLoading

  const name = sourcePlugin?.name ?? catalogItem?.name ?? slug
  const description =
    sourcePlugin?.description ??
    catalogItem?.longDescription ??
    catalogItem?.description ??
    "Plugin bundle containing skills and MCP connectors."
  const repoUrl = installedPlugin?.repoUrl ?? catalogItem?.repoUrl ?? ""
  const repoSlug = extractRepoSlug(repoUrl)
  const version = sourcePlugin?.version ?? catalogItem?.version ?? "1.0.0"

  const connectors: readonly CatalogConnectorSpec[] =
    sourcePlugin?.connectors && sourcePlugin.connectors.length > 0
      ? sourcePlugin.connectors
      : catalogItem?.connectors ?? NO_ITEMS

  const skills: readonly CatalogSkillSpec[] =
    sourcePlugin?.skills && sourcePlugin.skills.length > 0
      ? sourcePlugin.skills
      : catalogItem?.skills ?? NO_ITEMS

  const commands: readonly PluginCommandSpec[] = sourcePlugin?.commands ?? NO_ITEMS
  const agents: readonly PluginAgentSpec[] = sourcePlugin?.agents ?? NO_ITEMS
  const hooks: readonly PluginHookSpec[] = sourcePlugin?.hooks ?? NO_ITEMS

  const categories = useMemo<readonly string[]>(() => {
    const merged = new Set<string>()
    for (const cat of sourcePlugin?.categories ?? []) {
      if (cat) merged.add(cat)
    }
    for (const cat of catalogItem?.categories ?? []) {
      if (cat) merged.add(cat)
    }
    return [...merged]
  }, [sourcePlugin?.categories, catalogItem?.categories])

  const filesMap = useMemo<Readonly<Record<string, string>>>(() => {
    const out: Record<string, string> = {}
    if (sourcePlugin?.files) {
      for (const [path, content] of Object.entries(sourcePlugin.files)) {
        out[path] = content
      }
    }
    if (catalogItem?.files) {
      for (const [path, content] of Object.entries(catalogItem.files)) {
        if (out[path] === undefined) out[path] = content
      }
    }
    for (const skill of skills) {
      const skillPath = skill.path || `skills/${skill.name}/SKILL.md`
      if (out[skillPath] === undefined && skill.bodyMd) {
        out[skillPath] = skill.bodyMd
      }
      if (skill.files) {
        for (const [subPath, content] of Object.entries(skill.files)) {
          if (out[subPath] === undefined) out[subPath] = content
        }
      }
    }
    for (const cmd of commands) {
      const cleanName = cmd.name.replace(/^\/+/, "")
      const cmdPath = cmd.path || `commands/${cleanName}.md`
      if (out[cmdPath] === undefined && cmd.bodyMd) {
        out[cmdPath] = cmd.bodyMd
      }
    }
    for (const agent of agents) {
      const agentPath = agent.path || `agents/${agent.name}.md`
      if (out[agentPath] === undefined && agent.bodyMd) {
        out[agentPath] = agent.bodyMd
      }
    }
    return out
  }, [sourcePlugin?.files, catalogItem?.files, skills, commands, agents])

  const allFilePaths = useMemo<readonly string[]>(() => {
    const merged = new Set<string>(Object.keys(filesMap))
    for (const path of sourcePlugin?.filePaths ?? []) {
      if (path) merged.add(path)
    }
    return [...merged].sort((a, b) => a.localeCompare(b))
  }, [filesMap, sourcePlugin?.filePaths])

  const fileCount = allFilePaths.length

  const mcpByNameOrUrl = useMemo(() => {
    const servers = mcpQuery.data ?? NO_ITEMS
    return (spec: CatalogConnectorSpec) =>
      servers.find(
        (s) =>
          s.name.toLowerCase() === spec.name.toLowerCase() ||
          (spec.url && s.url === spec.url),
      )
  }, [mcpQuery.data])

  const visibleSkills = showAllSkills ? skills : skills.slice(0, 5)

  const tryPrompts = useMemo<readonly string[]>(() => {
    if (catalogItem?.tryPrompts && catalogItem.tryPrompts.length > 0) {
      return catalogItem.tryPrompts
    }
    if (commands.length > 0) {
      return commands
        .slice(0, 3)
        .map((c) => `Run /${c.name.replace(/^\/+/, "")} on my current project`)
    }
    if (skills.length > 0) {
      return skills.slice(0, 3).map((s) => `Run /${s.name} on my current project`)
    }
    return [`Help me get started with ${name}`]
  }, [catalogItem?.tryPrompts, commands, skills, name])

  const connectorHosts = useMemo(() => {
    const hosts = new Set<string>()
    for (const c of connectors) {
      const h = c.host || extractHost(c.url)
      if (h) hosts.add(h)
    }
    return [...hosts]
  }, [connectors])

  const installedSlug = installedPlugin?.slug
  const catalogRepoUrl = catalogItem?.repoUrl
  const canReadFile = Boolean(installedSlug || catalogRepoUrl)
  const handleReadFile = useCallback(
    async (path: string): Promise<string> => {
      if (installedSlug) {
        const res = (await callBackend("plugin.readFile", {
          slug: installedSlug,
          path,
        })) as { readonly content: string }
        return res.content
      }
      if (catalogRepoUrl) {
        const res = await readCatalogRepoFile(catalogRepoUrl, path)
        return res.content
      }
      return ""
    },
    [installedSlug, catalogRepoUrl],
  )

  const handleInstall = async () => {
    if (!repoUrl) {
      toast.error("No repository URL available for this plugin.")
      return
    }
    try {
      await installPlugin.mutateAsync({
        slug,
        repoUrl,
        sourceId: catalogItem?.sourceId,
      })
      toast.success(`Installed ${name}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to install ${name}`)
    }
  }

  const openPathInFilesTab = (rawPath: string) => {
    const clean = rawPath.replace(/^\/+/, "")
    const exact = allFilePaths.find((p) => p === rawPath || p.replace(/^\/+/, "") === clean)
    const matched =
      exact ?? allFilePaths.find((p) => p.replace(/^\/+/, "").endsWith(`/${clean}`))
    setSelectedFile(matched ?? rawPath)
    setActiveTab("files")
  }

  if (pluginsQuery.isLoading && exploreQuery.isLoading) {
    return <ExploreDetailSkeleton kind="plugin" />
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <BackToPluginsLink onClick={() => void navigate({ to: KIKO_ROUTES.explore() as never })} />

        <div className="mt-3.5 flex items-start gap-[15px]">
          <ItemIcon name={name} slug={slug} kind="plugin" size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="-mt-px mb-0.5 flex items-center gap-2 font-title text-title font-normal text-primary">
              <span className="truncate">{name}</span>
              {catalogItem?.verified ? <VerifiedBadge /> : null}
            </h1>
            <div className="truncate text-footnote text-secondary">
              {repoSlug ?? sourcePlugin?.author ?? catalogItem?.publisher ?? "Plugin"}
              {version ? ` · v${version}` : ""}
            </div>
          </div>

          <div className="mt-1.5 flex shrink-0 items-center gap-1.5">
            {installedPlugin ? (
              <Menu>
                <MenuTrigger className={ICON_BUTTON_CLASS} aria-label="Plugin options">
                  <MoreDotsIcon size={17} />
                </MenuTrigger>
                <MenuContent align="end" width="content">
                  <MenuItem
                    onClick={() =>
                      void refreshPlugin
                        .mutateAsync({ slug })
                        .then(() => toast.success(`Refreshed ${name}`))
                        .catch((err) =>
                          toast.error(
                            err instanceof Error ? err.message : `Failed to refresh ${name}`,
                          ),
                        )
                    }
                  >
                    <AppIcon icon={RefreshIcon} className="size-4" />
                    <span>Refresh from repo</span>
                  </MenuItem>
                  <MenuItem
                    onClick={() =>
                      void togglePlugin
                        .mutateAsync({ slug, enabled: !installedPlugin.enabled })
                        .then(() =>
                          toast.success(
                            installedPlugin.enabled ? `Disabled ${name}` : `Enabled ${name}`,
                          ),
                        )
                        .catch((err) =>
                          toast.error(
                            err instanceof Error ? err.message : `Failed to update ${name}`,
                          ),
                        )
                    }
                  >
                    <AppIcon icon={SparklesIcon} className="size-4" />
                    <span>{installedPlugin.enabled ? "Disable plugin" : "Enable plugin"}</span>
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    variant="danger"
                    onClick={() =>
                      void uninstallPlugin
                        .mutateAsync({ slug })
                        .then(() => toast.success(`Uninstalled ${name}`))
                        .catch((err) =>
                          toast.error(
                            err instanceof Error ? err.message : `Failed to uninstall ${name}`,
                          ),
                        )
                    }
                  >
                    <AppIcon icon={Delete02Icon} className="size-4" />
                    <span>Uninstall</span>
                  </MenuItem>
                </MenuContent>
              </Menu>
            ) : null}

            {installedPlugin ? (
              installedPlugin.enabled ? (
                <button
                  type="button"
                  disabled={togglePlugin.isPending}
                  onClick={() => setDisableConfirmOpen(true)}
                  className={SECONDARY_PILL_BUTTON_CLASS}
                >
                  <AppIcon icon={Tick02Icon} className="size-3.5 text-tint-green" />
                  <span>Installed</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={togglePlugin.isPending}
                  onClick={() =>
                    void togglePlugin
                      .mutateAsync({ slug, enabled: true })
                      .then(() => toast.success(`Enabled ${name}`))
                      .catch((err) =>
                        toast.error(
                          err instanceof Error ? err.message : `Failed to enable ${name}`,
                        ),
                      )
                  }
                  className={PRIMARY_PILL_BUTTON_CLASS}
                >
                  <span>{togglePlugin.isPending ? "Enabling…" : "Enable"}</span>
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={installPlugin.isPending}
                onClick={() => void handleInstall()}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                <AppIcon icon={PlusSignIcon} className="size-3.5" />
                <span>{installPlugin.isPending ? "Installing…" : "Add"}</span>
              </button>
            )}
          </div>
        </div>

        <div className="mt-[26px] mb-[22px] flex gap-6 border-b border-hairline text-body">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className={cn(
              "-mb-px cursor-pointer border-b-2 pb-[7px] transition-colors duration-fast ease-out",
              activeTab === "overview"
                ? "border-ink text-primary"
                : "border-transparent text-secondary hover:text-primary",
            )}
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("files")}
            className={cn(
              "-mb-px cursor-pointer border-b-2 pb-[7px] transition-colors duration-fast ease-out",
              activeTab === "files"
                ? "border-ink text-primary"
                : "border-transparent text-secondary hover:text-primary",
            )}
          >
            <span>Files</span>
            <span className="px-1 text-secondary">·</span>
            <span className="tabular-nums text-secondary">
              {isInspectingUninstalled && fileCount === 0 ? "…" : fileCount}
            </span>
          </button>
        </div>

        {activeTab === "files" ? (
          isInspectingUninstalled && fileCount === 0 ? (
            <Skeleton data={null} sample={SAMPLE_FILE} label="Loading the plugin's files">
              {(file) => (
                <div className="space-y-3 rounded-[12px] bg-fill-ghost-hover p-4">
                  <div className="text-body font-medium text-primary">{file.title}</div>
                  {file.lines.map((line) => (
                    <p key={line} className="m-0 text-footnote text-secondary">
                      {line}
                    </p>
                  ))}
                </div>
              )}
            </Skeleton>
          ) : (
            <SkillMarkdownViewer
              files={filesMap}
              filePaths={allFilePaths}
              readFile={
                canReadFile
                  ? {
                      key: ["plugins", installedSlug ?? catalogRepoUrl, sourcePlugin?.commitSha ?? null, installedPlugin?.updatedAt ?? null],
                      read: handleReadFile,
                    }
                  : undefined
              }
              title={name}
              version={`v${version}`}
              commitSha={sourcePlugin?.commitSha}
              syncedFromRepo={Boolean(installedPlugin?.repoUrl || sourcePlugin?.commitSha)}
              syncedAt={installedPlugin?.updatedAt}
              selectedFile={selectedFile}
              onSelectFile={setSelectedFile}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              onRefresh={
                installedPlugin
                  ? () =>
                      void refreshPlugin
                        .mutateAsync({ slug })
                        .then(() => toast.success("Plugin files refreshed"))
                        .catch((err) =>
                          toast.error(
                            err instanceof Error ? err.message : "Failed to refresh plugin files",
                          ),
                        )
                  : undefined
              }
              isRefreshing={refreshPlugin.isPending}
            />
          )
        ) : (
          <>
            <p className="m-0 text-body text-primary">{description}</p>

            {connectors.length > 0 ? (
              <>
                <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">
                  Connectors
                </h2>
                <div className="divide-y divide-hairline rounded-[12px] bg-fill-ghost-hover py-0.5">
                  {connectors.map((conn) => {
                    const live = mcpByNameOrUrl(conn)
                    const isConnConnected = isMcpServerConnected(live)
                    const isOpen = expandedConnectors.has(conn.name)
                    const host = conn.host || extractHost(conn.url)
                    return (
                      <div key={conn.name}>
                        <div className="flex h-9 items-center gap-2 px-3 text-body text-primary">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() =>
                              setExpandedConnectors((prev) => {
                                const next = new Set(prev)
                                if (next.has(conn.name)) next.delete(conn.name)
                                else next.add(conn.name)
                                return next
                              })
                            }
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-[11px] rounded-[6px] py-1 text-left focus-visible:shadow-focus focus-visible:outline-none"
                          >
                            <ItemIcon name={conn.name} kind="connector" size="sm" />
                            <span className="shrink-0 text-body text-primary">{conn.name}</span>
                            {host ? (
                              <span className="hidden truncate text-footnote text-secondary sm:inline">
                                {host}
                              </span>
                            ) : null}
                            <span
                              className={cn(
                                "ml-auto text-footnote",
                                isConnConnected ? "text-tint-green" : "text-muted",
                              )}
                            >
                              {isConnConnected ? "Connected" : "Not connected"}
                            </span>
                            <AppIcon icon={ArrowDown01Icon}
                              className={cn(
                                "size-[15px] shrink-0 text-secondary transition-transform duration-fast ease-out",
                                isOpen && "rotate-180",
                              )}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const auth = toConnectorAuth(conn.authMode)
                              setConnectState({
                                open: true,
                                mode: auth === "key" ? "headers" : "oauth",
                                auth,
                                name: conn.name,
                                url: conn.url,
                              })
                            }}
                            className={cn(SECONDARY_PILL_BUTTON_CLASS, "h-6 text-footnote")}
                          >
                            {isConnConnected ? "Reconnect" : "Connect"}
                          </button>
                        </div>

                        {isOpen ? (
                          <div className="px-3 pt-0.5 pb-2.5 pl-[39px]">
                            <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2 text-footnote sm:grid-cols-[110px_1fr]">
                              <dt className="text-secondary">Connector URL</dt>
                              <dd className="m-0 flex items-center gap-1.5 font-mono text-caption text-primary">
                                <span className="break-all">{conn.url}</span>
                                <button
                                  type="button"
                                  aria-label="Copy connector URL"
                                  onClick={() =>
                                    void navigator.clipboard
                                      .writeText(conn.url)
                                      .then(() => toast.success("Copied URL"))
                                      .catch(() => toast.error("Couldn't copy URL"))
                                  }
                                  className="text-secondary hover:text-primary"
                                >
                                  <AppIcon icon={Copy01Icon} className="size-3" />
                                </button>
                              </dd>
                              {conn.tools && conn.tools.length > 0 ? (
                                <>
                                  <dt className="text-secondary">Tools</dt>
                                  <dd className="m-0 flex flex-wrap gap-1.5">
                                    {conn.tools.map((t) => (
                                      <span
                                        key={t}
                                        className="rounded-[6px] bg-fill-ghost-selected px-2 py-0.5 font-mono text-caption text-primary"
                                      >
                                        {t}
                                      </span>
                                    ))}
                                  </dd>
                                </>
                              ) : null}
                              <dt className="text-secondary">Sign-in</dt>
                              <dd className="m-0 text-primary">
                                {conn.authMode === "oauth"
                                  ? "Required (OAuth)"
                                  : conn.authMode === "headers"
                                    ? "API Key"
                                    : "None"}
                              </dd>
                            </dl>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </>
            ) : null}

            {commands.length > 0 ? (
              <>
                <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">
                  Commands
                </h2>
                <div className="divide-y divide-hairline rounded-[12px] bg-fill-ghost-hover py-0.5">
                  {commands.map((cmd) => {
                    const cleanName = cmd.name.replace(/^\/+/, "")
                    const key = cmd.path || cleanName
                    const isOpen = expandedCommands.has(key)
                    const filePath = cmd.path || `commands/${cleanName}.md`
                    return (
                      <div key={key}>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpandedCommands((prev) => toggleSetKey(prev, key))
                          }
                          className="flex min-h-[33px] w-full cursor-pointer items-start gap-[11px] px-3 py-2 text-left text-body text-primary focus-visible:shadow-focus focus-visible:outline-none"
                        >
                          <AppIcon icon={ComputerTerminal01Icon} className="mt-0.5 size-4 shrink-0 text-secondary" />
                          <span className="w-[160px] shrink-0 truncate font-mono text-caption text-primary max-sm:w-[110px]">
                            /{cleanName}
                          </span>
                          <span
                            className={cn(
                              "min-w-0 flex-1 text-footnote text-secondary",
                              !isOpen && "truncate",
                            )}
                          >
                            {cmd.description || "Slash command"}
                          </span>
                          <AppIcon icon={ArrowDown01Icon}
                            className={cn(
                              "mt-0.5 size-[15px] shrink-0 text-secondary transition-transform duration-fast ease-out",
                              isOpen && "rotate-180",
                            )}
                          />
                        </button>
                        {isOpen ? (
                          <div className="flex items-center gap-0 px-3 pt-0.5 pb-2.5 pl-[39px] text-footnote">
                            <span className="w-[160px] shrink-0 text-secondary max-sm:w-[110px]">
                              File
                            </span>
                            <button
                              type="button"
                              onClick={() => openPathInFilesTab(filePath)}
                              className="cursor-pointer truncate font-mono text-caption text-tint-blue underline underline-offset-2"
                            >
                              {filePath}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </>
            ) : null}

            {skills.length > 0 ? (
              <>
                <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">
                  Skills
                </h2>
                <div className="divide-y divide-hairline rounded-[12px] bg-fill-ghost-hover py-0.5">
                  {visibleSkills.map((skill) => {
                    const key = skill.path || skill.name
                    const isOpen = expandedSkills.has(key)
                    const filePath = skill.path || `skills/${skill.name}/SKILL.md`
                    return (
                      <div key={key}>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpandedSkills((prev) => toggleSetKey(prev, key))
                          }
                          className="flex min-h-[33px] w-full cursor-pointer items-start gap-[11px] px-3 py-2 text-left text-body text-primary focus-visible:shadow-focus focus-visible:outline-none"
                        >
                          <AppIcon icon={File02Icon} className="mt-0.5 size-4 shrink-0 text-secondary" />
                          <span className="w-[160px] shrink-0 truncate text-body text-primary max-sm:w-[110px]">
                            {skill.name}
                          </span>
                          <span
                            className={cn(
                              "min-w-0 flex-1 text-footnote text-secondary",
                              !isOpen && "truncate",
                            )}
                          >
                            {skill.description || "Skill definition"}
                          </span>
                          <AppIcon icon={ArrowDown01Icon}
                            className={cn(
                              "mt-0.5 size-[15px] shrink-0 text-secondary transition-transform duration-fast ease-out",
                              isOpen && "rotate-180",
                            )}
                          />
                        </button>
                        {isOpen ? (
                          <div className="flex items-center gap-0 px-3 pt-0.5 pb-2.5 pl-[39px] text-footnote">
                            <span className="w-[160px] shrink-0 text-secondary max-sm:w-[110px]">
                              File
                            </span>
                            <button
                              type="button"
                              onClick={() => openPathInFilesTab(filePath)}
                              className="cursor-pointer truncate font-mono text-caption text-tint-blue underline underline-offset-2"
                            >
                              {filePath}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
                {skills.length > 5 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllSkills((v) => !v)}
                    className="mt-2 ml-auto flex cursor-pointer items-center gap-1.5 text-footnote text-secondary hover:text-primary"
                  >
                    <span>
                      {showAllSkills ? "Show fewer" : `Show all ${skills.length}`}
                    </span>
                    <AppIcon icon={ArrowDown01Icon}
                      className={cn(
                        "size-3.5 transition-transform duration-fast ease-out",
                        showAllSkills && "rotate-180",
                      )}
                    />
                  </button>
                ) : null}
              </>
            ) : null}

            {agents.length > 0 ? (
              <>
                <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">
                  Agents
                </h2>
                <div className="divide-y divide-hairline rounded-[12px] bg-fill-ghost-hover py-0.5">
                  {agents.map((agent) => {
                    const key = agent.path || agent.name
                    const isOpen = expandedAgents.has(key)
                    const filePath = agent.path || `agents/${agent.name}.md`
                    return (
                      <div key={key}>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setExpandedAgents((prev) => toggleSetKey(prev, key))
                          }
                          className="flex min-h-[33px] w-full cursor-pointer items-start gap-[11px] px-3 py-2 text-left text-body text-primary focus-visible:shadow-focus focus-visible:outline-none"
                        >
                          <AppIcon icon={BotIcon} className="mt-0.5 size-4 shrink-0 text-secondary" />
                          <span className="w-[160px] shrink-0 truncate text-body text-primary max-sm:w-[110px]">
                            {agent.name}
                          </span>
                          <span
                            className={cn(
                              "min-w-0 flex-1 text-footnote text-secondary",
                              !isOpen && "truncate",
                            )}
                          >
                            {agent.description || "Agent definition"}
                          </span>
                          <AppIcon icon={ArrowDown01Icon}
                            className={cn(
                              "mt-0.5 size-[15px] shrink-0 text-secondary transition-transform duration-fast ease-out",
                              isOpen && "rotate-180",
                            )}
                          />
                        </button>
                        {isOpen ? (
                          <div className="space-y-1.5 px-3 pt-0.5 pb-2.5 pl-[39px] text-footnote">
                            {agent.model ? (
                              <div className="flex items-center gap-0">
                                <span className="w-[160px] shrink-0 text-secondary max-sm:w-[110px]">
                                  Model
                                </span>
                                <span className="truncate font-mono text-caption text-primary">
                                  {agent.model}
                                </span>
                              </div>
                            ) : null}
                            <div className="flex items-center gap-0">
                              <span className="w-[160px] shrink-0 text-secondary max-sm:w-[110px]">
                                File
                              </span>
                              <button
                                type="button"
                                onClick={() => openPathInFilesTab(filePath)}
                                className="cursor-pointer truncate font-mono text-caption text-tint-blue underline underline-offset-2"
                              >
                                {filePath}
                              </button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </>
            ) : null}

            {hooks.length > 0 ? (
              <>
                <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">
                  Hooks
                </h2>
                <div className="divide-y divide-hairline rounded-[12px] bg-fill-ghost-hover py-0.5">
                  {hooks.map((hook, index) => {
                    const key = `${hook.event}:${hook.kind}:${hook.command ?? index}`
                    const isExpandable = Boolean(hook.event || hook.command)
                    const isOpen = isExpandable && expandedHooks.has(key)
                    const label = hookKindLabel(hook.kind)
                    const desc =
                      hook.description ||
                      (hook.event ? `Runs on ${hook.event}` : "Lifecycle hook")
                    const rowInner = (
                      <>
                        <AppIcon icon={FlashIcon} className="mt-0.5 size-4 shrink-0 text-secondary" />
                        <span className="w-[160px] shrink-0 truncate text-body text-primary max-sm:w-[110px]">
                          {label}
                        </span>
                        <span
                          className={cn(
                            "min-w-0 flex-1 text-footnote text-secondary",
                            !isOpen && "truncate",
                          )}
                        >
                          {desc}
                        </span>
                        {!hook.supported ? (
                          <span className="shrink-0 rounded-[6px] bg-fill-ghost-selected px-2 py-0.5 text-caption text-secondary">
                            Local CLI only
                          </span>
                        ) : null}
                        {isExpandable ? (
                          <AppIcon icon={ArrowDown01Icon}
                            className={cn(
                              "mt-0.5 size-[15px] shrink-0 text-secondary transition-transform duration-fast ease-out",
                              isOpen && "rotate-180",
                            )}
                          />
                        ) : null}
                      </>
                    )
                    return (
                      <div key={key}>
                        {isExpandable ? (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() =>
                              setExpandedHooks((prev) => toggleSetKey(prev, key))
                            }
                            className="flex min-h-[33px] w-full cursor-pointer items-start gap-[11px] px-3 py-2 text-left text-body text-primary focus-visible:shadow-focus focus-visible:outline-none"
                          >
                            {rowInner}
                          </button>
                        ) : (
                          <div className="flex min-h-[33px] items-start gap-[11px] px-3 py-2 text-body text-primary">
                            {rowInner}
                          </div>
                        )}
                        {isOpen ? (
                          <div className="space-y-1.5 px-3 pt-0.5 pb-2.5 pl-[39px] text-footnote">
                            {hook.event ? (
                              <div className="flex items-center gap-0">
                                <span className="w-[160px] shrink-0 text-secondary max-sm:w-[110px]">
                                  Event
                                </span>
                                <span className="font-mono text-caption text-primary">
                                  {hook.event}
                                </span>
                              </div>
                            ) : null}
                            {hook.command ? (
                              <div className="flex items-start gap-0">
                                <span className="w-[160px] shrink-0 text-secondary max-sm:w-[110px]">
                                  Command
                                </span>
                                <span className="min-w-0 flex-1 break-all font-mono text-caption text-primary">
                                  {hook.command}
                                </span>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </>
            ) : null}

            <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">Try it</h2>
            <div className="flex flex-wrap gap-2">
              {tryPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => {
                    void navigate({ to: "/" })
                    void sendMessage(MAIN_THREAD_ID, prompt)
                  }}
                  className="grid h-[26px] cursor-pointer place-items-center rounded-[7px] bg-fill-ghost-hover px-2.5 text-footnote text-secondary transition-colors duration-fast ease-out hover:bg-fill-ghost-selected hover:text-primary"
                >
                  {prompt}
                </button>
              ))}
            </div>

            <div className="mt-9 grid grid-cols-1 gap-x-[38px] md:grid-cols-2">
              <div>
                <div className="mb-1 text-footnote text-secondary">Developer tier</div>
                <div className="mb-[22px] flex items-center gap-2 text-body text-primary">
                  <span>
                    {sourcePlugin?.author ?? catalogItem?.publisher ?? repoSlug ?? "Community"}
                  </span>
                  {catalogItem?.verified ? <VerifiedBadge pill /> : null}
                </div>

                <div className="mb-1 text-footnote text-secondary">Safety and access</div>
                <div className="mb-[22px] text-body text-primary">
                  {connectorHosts.length > 0 ? (
                    <ul className="m-0 list-disc pl-4 text-footnote text-primary">
                      {connectorHosts.map((h) => (
                        <li key={h}>Can connect to {h}</li>
                      ))}
                    </ul>
                  ) : (
                    "Skills run locally inside your Yuki workspace."
                  )}
                </div>

                {repoUrl ? (
                  <>
                    <div className="mb-1 text-footnote text-secondary">Source</div>
                    <div className="mb-[22px] text-body">
                      <a
                        href={repoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-tint-blue underline underline-offset-2"
                      >
                        <span>{repoSlug ?? repoUrl}</span>
                        <AppIcon icon={ArrowUpRight01Icon} className="size-3.5" />
                      </a>
                    </div>
                  </>
                ) : null}
              </div>

              <div>
                {categories.length > 0 ? (
                  <>
                    <div className="mb-1 text-footnote text-secondary">Categories</div>
                    <div className="mb-[22px] flex flex-wrap gap-1.5">
                      {categories.map((cat) => (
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

                <div className="mb-1 text-footnote text-secondary">Version</div>
                <div className="mb-[22px] flex flex-wrap items-baseline gap-2 text-body text-primary">
                  <span>v{version}</span>
                  {installedPlugin?.updatedAt ? (
                    <span className="text-footnote text-secondary">
                      Synced {formatShortDate(installedPlugin.updatedAt)}
                    </span>
                  ) : null}
                </div>

                <div className="mb-1 text-footnote text-secondary">Listed</div>
                <div className="mb-[22px] text-body text-primary">
                  {formatShortDate(installedPlugin?.installedAt ?? catalogItem?.listedAt)}
                </div>

                {catalogItem?.websiteUrl ||
                catalogItem?.docsUrl ||
                catalogItem?.supportUrl ||
                catalogItem?.privacyUrl ? (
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
                          <AppIcon icon={ArrowUpRight01Icon} className="size-3.5" />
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
                          <AppIcon icon={ArrowUpRight01Icon} className="size-3.5" />
                        </a>
                      ) : null}
                      {catalogItem.supportUrl ? (
                        <a
                          href={catalogItem.supportUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-tint-blue underline underline-offset-2"
                        >
                          <span>Support</span>
                          <AppIcon icon={ArrowUpRight01Icon} className="size-3.5" />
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
                          <AppIcon icon={ArrowUpRight01Icon} className="size-3.5" />
                        </a>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          </>
        )}
      </div>

      <ConnectModal
        open={connectState.open}
        onOpenChange={(open) => setConnectState((prev) => ({ ...prev, open }))}
        managedHubs={exploreQuery.data?.managedHubs}
        initialMode={connectState.mode}
        initialAuth={connectState.auth}
        initialName={connectState.name}
        initialUrl={connectState.url}
      />

      <Dialog open={disableConfirmOpen} onOpenChange={setDisableConfirmOpen}>
        <DialogPopup className="max-w-[420px]">
          <DialogHeader>
            <DialogTitle className="font-title font-normal text-title">
              Disable {name}?
            </DialogTitle>
            <DialogDescription>
              Skills bundled in {name} will be paused until you re-enable the plugin.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setDisableConfirmOpen(false)}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={togglePlugin.isPending}
              onClick={() =>
                void togglePlugin
                  .mutateAsync({ slug, enabled: false })
                  .then(() => {
                    toast.success(`Disabled ${name}`)
                    setDisableConfirmOpen(false)
                  })
                  .catch((err) =>
                    toast.error(
                      err instanceof Error ? err.message : `Failed to disable ${name}`,
                    ),
                  )
              }
              className={PRIMARY_PILL_BUTTON_CLASS}
            >
              {togglePlugin.isPending ? "Disabling…" : "Disable"}
            </button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  )
}
