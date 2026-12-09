import { useNavigate, useParams, useSearch } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react"
import { type ReactElement, useEffect, useMemo, useState } from "react"
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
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
  type CatalogConnectorSpec,
  type CatalogSkillSpec,
  useCatalogExploreQuery,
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
} from "./explore-shared"

export function PluginDetailPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { readonly slug?: string }
  const search = useSearch({ strict: false }) as {
    readonly tab?: string
    readonly file?: string
    readonly view?: string
  }
  const slug = params.slug ?? ""

  const [activeTab, setActiveTab] = useState<"overview" | "files">(
    search.tab === "files" ? "files" : "overview",
  )
  const [selectedFile, setSelectedFile] = useState<string | undefined>(search.file)
  const [viewMode, setViewMode] = useState<SkillViewMode>(
    search.view === "raw" ? "raw" : "md",
  )
  const [disableConfirmOpen, setDisableConfirmOpen] = useState(false)

  useEffect(() => {
    setActiveTab(search.tab === "files" ? "files" : "overview")
    setSelectedFile(search.file)
    if (search.view === "raw" || search.view === "md") {
      setViewMode(search.view)
    }
  }, [slug, search.tab, search.file, search.view])
  const [expandedConnectors, setExpandedConnectors] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [expandedSkills, setExpandedSkills] = useState<ReadonlySet<string>>(() => new Set())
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

  const name = installedPlugin?.name ?? catalogItem?.name ?? slug
  const description =
    installedPlugin?.description ??
    catalogItem?.longDescription ??
    catalogItem?.description ??
    "Plugin bundle containing skills and MCP connectors."
  const repoUrl = installedPlugin?.repoUrl ?? catalogItem?.repoUrl ?? ""
  const repoSlug = extractRepoSlug(repoUrl)
  const version = installedPlugin?.version ?? catalogItem?.version ?? "1.0.0"

  const connectors: readonly CatalogConnectorSpec[] =
    installedPlugin?.connectors && installedPlugin.connectors.length > 0
      ? installedPlugin.connectors
      : catalogItem?.connectors ?? []

  const skills: readonly CatalogSkillSpec[] =
    installedPlugin?.skills && installedPlugin.skills.length > 0
      ? installedPlugin.skills
      : catalogItem?.skills ?? []

  const filesMap = useMemo<Readonly<Record<string, string>>>(() => {
    const out: Record<string, string> = {}
    if (installedPlugin?.files) {
      for (const [path, content] of Object.entries(installedPlugin.files)) {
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
    return out
  }, [installedPlugin?.files, catalogItem?.files, skills])

  const fileCount = Object.keys(filesMap).length

  const mcpByNameOrUrl = useMemo(() => {
    const servers = mcpQuery.data ?? []
    return (spec: CatalogConnectorSpec) =>
      servers.find(
        (s) =>
          s.name.toLowerCase() === spec.name.toLowerCase() ||
          (spec.url && s.url === spec.url),
      )
  }, [mcpQuery.data])

  const visibleSkills = showAllSkills ? skills : skills.slice(0, 4)

  const tryPrompts = useMemo<readonly string[]>(() => {
    if (catalogItem?.tryPrompts && catalogItem.tryPrompts.length > 0) {
      return catalogItem.tryPrompts
    }
    if (skills.length > 0) {
      return skills.slice(0, 3).map((s) => `Run /${s.name} on my current project`)
    }
    return [`Help me get started with ${name}`]
  }, [catalogItem?.tryPrompts, skills, name])

  const connectorHosts = useMemo(() => {
    const hosts = new Set<string>()
    for (const c of connectors) {
      const h = c.host || extractHost(c.url)
      if (h) hosts.add(h)
    }
    return [...hosts]
  }, [connectors])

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

  const openSkillInFilesTab = (skill: CatalogSkillSpec) => {
    const targetPath = skill.path || `skills/${skill.name}/SKILL.md`
    setSelectedFile(targetPath)
    setActiveTab("files")
  }

  if (pluginsQuery.isLoading && exploreQuery.isLoading) {
    return (
      <div className={EXPLORE_PAGE_SHELL_CLASS}>
        <div className={EXPLORE_PAGE_INNER_CLASS}>
          <Skeleton className="h-6 w-24 rounded-[7px]" />
          <Skeleton className="mt-4 h-12 w-72 rounded-[10px]" />
          <Skeleton className="mt-8 h-48 w-full rounded-[12px]" />
        </div>
      </div>
    )
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <BackToPluginsLink onClick={() => void navigate({ to: "/explore" as never })} />

        <div className="mt-3.5 flex items-start gap-[15px]">
          <ItemIcon name={name} slug={slug} kind="plugin" size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="-mt-px mb-0.5 flex items-center gap-2 font-title text-title font-normal text-primary">
              <span className="truncate">{name}</span>
              {catalogItem?.verified ? <VerifiedBadge /> : null}
            </h1>
            <div className="truncate text-footnote text-secondary">
              {repoSlug ?? catalogItem?.publisher ?? "Plugin"}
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
                    <RefreshCw className="size-4" />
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
                    <Sparkles className="size-4" />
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
                    <Trash2 className="size-4" />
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
                  <Check className="size-3.5 text-tint-green" />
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
                <Plus className="size-3.5" />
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
            <span className="text-secondary">{fileCount}</span>
          </button>
        </div>

        {activeTab === "files" ? (
          <SkillMarkdownViewer
            files={filesMap}
            title={name}
            version={`v${version}`}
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
                            <ChevronDown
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
                                  }
                                  className="text-secondary hover:text-primary"
                                >
                                  <Copy className="size-3" />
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

            {skills.length > 0 ? (
              <>
                <h2 className="mt-[34px] mb-3.5 text-heading font-medium text-primary">
                  Skills
                </h2>
                <div className="divide-y divide-hairline rounded-[12px] bg-fill-ghost-hover py-0.5">
                  {visibleSkills.map((skill) => {
                    const isOpen = expandedSkills.has(skill.name)
                    const filePath = skill.path || `skills/${skill.name}/SKILL.md`
                    return (
                      <div key={skill.name}>
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            setExpandedSkills((prev) => {
                              const next = new Set(prev)
                              if (next.has(skill.name)) next.delete(skill.name)
                              else next.add(skill.name)
                              return next
                            })
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault()
                              setExpandedSkills((prev) => {
                                const next = new Set(prev)
                                if (next.has(skill.name)) next.delete(skill.name)
                                else next.add(skill.name)
                                return next
                              })
                            }
                          }}
                          className="flex min-h-[33px] cursor-pointer items-start gap-[11px] px-3 py-2 text-body text-primary"
                        >
                          <FileText className="mt-0.5 size-4 shrink-0 text-secondary" />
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
                          <ChevronDown
                            className={cn(
                              "mt-0.5 size-[15px] shrink-0 text-secondary transition-transform duration-fast ease-out",
                              isOpen && "rotate-180",
                            )}
                          />
                        </div>
                        {isOpen ? (
                          <div className="flex items-center gap-0 px-3 pt-0.5 pb-2.5 pl-[39px] text-footnote">
                            <span className="w-[160px] shrink-0 text-secondary max-sm:w-[110px]">
                              File
                            </span>
                            <button
                              type="button"
                              onClick={() => openSkillInFilesTab(skill)}
                              className="cursor-pointer font-mono text-caption text-tint-blue underline underline-offset-2"
                            >
                              {filePath}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
                {skills.length > 4 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllSkills((v) => !v)}
                    className="mt-2 ml-auto flex cursor-pointer items-center gap-1.5 text-footnote text-secondary hover:text-primary"
                  >
                    <span>
                      {showAllSkills ? "Show fewer" : `Show all ${skills.length}`}
                    </span>
                    <ChevronDown
                      className={cn(
                        "size-3.5 transition-transform duration-fast ease-out",
                        showAllSkills && "rotate-180",
                      )}
                    />
                  </button>
                ) : null}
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
                  <span>{catalogItem?.publisher ?? repoSlug ?? "Community"}</span>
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
                        <ArrowUpRight className="size-3.5" />
                      </a>
                    </div>
                  </>
                ) : null}
              </div>

              <div>
                {catalogItem?.categories && catalogItem.categories.length > 0 ? (
                  <>
                    <div className="mb-1 text-footnote text-secondary">Categories</div>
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

                <div className="mb-1 text-footnote text-secondary">Version</div>
                <div className="mb-[22px] text-body text-primary">v{version}</div>

                <div className="mb-1 text-footnote text-secondary">Listed</div>
                <div className="mb-[22px] text-body text-primary">
                  {formatShortDate(installedPlugin?.installedAt ?? catalogItem?.listedAt)}
                </div>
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
