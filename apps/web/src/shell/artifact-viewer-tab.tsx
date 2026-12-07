import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import {
  createHostBridge,
  type ArtifactInspectMessage,
  type ArtifactMode,
  type HostBridge,
  type PageDataPayload,
} from "@tock/artifact-runtime"
import { DEFAULT_PALETTE_ID } from "@tock/artifacts"
import type {
  ArtifactRecord,
  ArtifactRefreshPolicy,
  ArtifactTheme,
  ArtifactThemePatch,
  ArtifactVersion,
} from "@tock/protocol"
import { ChatMarkdown } from "~/components/ChatMarkdown"
import { Button, buttonClass, IconButton } from "~/components/ui/button"
import { Toggle } from "~/components/ui/choice"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Icon, type IconName } from "~/components/ui/icon"
import { Menu, MenuContent, MenuItem, MenuItemLabel, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { toast } from "~/components/ui/toast"
import { TooltipLabel } from "~/components/ui/tooltip"
import { previewKind } from "~/chat/preview-kind"
import { behavior } from "~/lib/behavior"
import { useDomainInvalidation } from "~/lib/live-sync"
import { rpc } from "~/lib/rpc"
import { shortTime } from "~/lib/time"
import { cn } from "~/lib/utils"
import { setPageDataAttachment } from "~/state/page-data"
import {
  refreshArtifactById,
  rollbackArtifactById,
  selectRightTab,
  updateArtifactThemeById,
  workspace,
  type ArtifactSummary,
  type RightSidebarTab,
} from "~/state/workspace"
import { ProvenanceDrawer } from "./provenance-drawer"
import { buildLiveThemeVars, mergeArtifactTheme, ThemePopover } from "./theme-popover"

const DEFAULT_THEME: ArtifactTheme = {
  palette: DEFAULT_PALETTE_ID,
  mode: "auto",
  density: "comfortable",
  radius: "8px",
}

function artifactUrlFor(id: string, version: number | null, cacheBust = 0): string {
  const base =
    version !== null
      ? `/api/artifacts/${encodeURIComponent(id)}/v/${version}`
      : `/api/artifacts/${encodeURIComponent(id)}`
  return version === null && cacheBust > 0 ? `${base}?r=${cacheBust}` : base
}

function fileIconFor(kind: ReturnType<typeof previewKind>): IconName {
  if (kind === "image") return "image"
  if (kind === "pdf") return "file-pdf"
  if (kind === "markdown" || kind === "text") return "file-text"
  return "file"
}

function ArtifactPane(props: { artifactId: string; fallbackTitle: string }) {
  const storeArtifact = createMemo<ArtifactSummary | undefined>(() =>
    workspace.artifacts.find((item) => item.id === props.artifactId),
  )

  const [fetched, setFetched] = createSignal<ArtifactRecord | null>(null)
  const [versions, setVersions] = createSignal<readonly ArtifactVersion[]>([])
  const [selectedVersion, setSelectedVersion] = createSignal<number | null>(null)
  const [theme, setTheme] = createSignal<ArtifactTheme>(DEFAULT_THEME)
  const [mode, setMode] = createSignal<ArtifactMode>("view")
  const [sourcesOpen, setSourcesOpen] = createSignal(false)
  const [inspected, setInspected] = createSignal<ArtifactInspectMessage | null>(null)
  const [refreshPolicy, setRefreshPolicy] = createSignal<ArtifactRefreshPolicy>("on-visit")
  const [refreshing, setRefreshing] = createSignal(false)
  const [rollingBack, setRollingBack] = createSignal(false)
  const [copiedLink, setCopiedLink] = createSignal(false)
  const [cacheBust, setCacheBust] = createSignal(0)
  const [iframeEl, setIframeEl] = createSignal<HTMLIFrameElement | null>(null)

  let activeBridge: HostBridge | null = null
  let themeSaveTimer: ReturnType<typeof setTimeout> | undefined
  let pendingThemePatch: ArtifactThemePatch = {}
  let copiedTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    clearTimeout(themeSaveTimer)
    clearTimeout(copiedTimer)
  })

  const artifact = createMemo<ArtifactRecord | null>(() => fetched())
  const title = () => fetched()?.title || storeArtifact()?.title || props.fallbackTitle || "Artifact"
  const artifactKind = () => fetched()?.kind || storeArtifact()?.kind || "page"
  const artifactSlug = () => fetched()?.slug || storeArtifact()?.slug
  const latestVersion = () =>
    fetched()?.publishedVersion ?? storeArtifact()?.publishedVersion ?? versions()[0]?.version ?? 0
  const viewingHistorical = () =>
    selectedVersion() !== null && selectedVersion() !== latestVersion()

  const iframeSrc = createMemo(() =>
    artifactUrlFor(props.artifactId, selectedVersion(), cacheBust()),
  )

  const loadMetadata = async (id: string, isCurrent: () => boolean) => {
    try {
      const [metaRes, versionsRes] = await Promise.all([
        rpc.call("artifact.get", { artifactId: id }),
        rpc.call("artifact.versions", { artifactId: id }),
      ])
      if (!isCurrent()) return
      if (metaRes.artifact) {
        setFetched(metaRes.artifact)
        setTheme({ ...DEFAULT_THEME, ...metaRes.artifact.theme })
        setRefreshPolicy(metaRes.artifact.refreshPolicy)
      }
      setVersions([...versionsRes.versions].sort((a, b) => b.version - a.version))
    } catch {
      // Keep store fallback metadata when offline or in fixture mode.
    }
  }

  createEffect(
    () => props.artifactId,
    (id) => {
      let alive = true
      setSelectedVersion(null)
      setInspected(null)
      setMode("view")
      const cached = storeArtifact()
      if (cached) {
        setTheme({ ...DEFAULT_THEME, ...cached.theme })
        setRefreshPolicy(cached.refreshPolicy)
      } else {
        setTheme(DEFAULT_THEME)
      }
      void loadMetadata(id, () => alive)
      return () => {
        alive = false
      }
    },
  )

  createEffect(
    () => [storeArtifact()?.publishedVersion, storeArtifact()?.updatedAt] as const,
    ([nextVer, nextUpdated], prev) => {
      const latest = storeArtifact()
      if (!latest) return
      setTheme((p) => ({ ...p, ...latest.theme }))
      setRefreshPolicy(latest.refreshPolicy)
      if (prev && (nextVer !== prev[0] || nextUpdated !== prev[1])) {
        let alive = true
        if (selectedVersion() === null && nextVer !== prev[0]) {
          setCacheBust((n) => n + 1)
        }
        void loadMetadata(props.artifactId, () => alive)
        return () => {
          alive = false
        }
      }
    },
  )

  let latestLoadToken = 0

  useDomainInvalidation(
    "artifacts",
    (ev) => {
      if (ev?.action === "delete") return
      const token = ++latestLoadToken
      if (selectedVersion() === null) {
        setCacheBust((n) => n + 1)
      }
      void loadMetadata(props.artifactId, () => token === latestLoadToken)
    },
    { match: (ev) => !ev.id || ev.id === props.artifactId },
  )

  createEffect(
    () => iframeEl(),
    (el) => {
      if (!el) return
      const bridge = createHostBridge(el, {
        onReady: () => {
          const live = buildLiveThemeVars(theme())
          bridge.setTheme(live.vars, live.appearance)
          bridge.setMode(mode())
        },
        onInspect: (msg) => {
          setInspected(msg)
          setSourcesOpen(true)
        },
        onRequestAgent: (msg) => {
          if (msg.pageData) {
            setPageDataAttachment(msg.pageData)
          } else {
            const payload: PageDataPayload = {
              artifactId: props.artifactId,
              slug: artifactSlug(),
              title: msg.title || title(),
              kind: artifactKind(),
              version: selectedVersion() ?? (latestVersion() > 0 ? latestVersion() : undefined),
              writeTo: msg.draftPath,
              selectionKind: msg.selectedText ? "text" : "element",
              text: msg.prompt || msg.request || msg.selectedText || title(),
            }
            setPageDataAttachment(payload)
          }
          toast({
            type: "info",
            title: "Attached to chat",
            description: msg.title || title(),
          })
        },
      })
      activeBridge = bridge
      return () => {
        bridge.destroy()
        if (activeBridge === bridge) activeBridge = null
      }
    },
  )

  createEffect(
    () => mode(),
    (nextMode) => {
      activeBridge?.setMode(nextMode)
    },
  )

  const handleThemeChange = (patch: ArtifactThemePatch) => {
    const next = mergeArtifactTheme(theme(), patch)
    setTheme(next)
    const live = buildLiveThemeVars(next)
    activeBridge?.setTheme(live.vars, live.appearance)

    pendingThemePatch = { ...pendingThemePatch, ...patch }
    clearTimeout(themeSaveTimer)
    const id = props.artifactId
    themeSaveTimer = setTimeout(() => {
      const toPersist = pendingThemePatch
      pendingThemePatch = {}
      void Promise.resolve(updateArtifactThemeById(id, { ...toPersist })).catch(() => {
        toast.error("Couldn't save theme changes.")
      })
    }, behavior.composer.draftSaveMs)
  }

  const toggleInspect = () => {
    const opening = !sourcesOpen() || mode() !== "inspect"
    setSourcesOpen(opening)
    setMode(opening ? "inspect" : "view")
  }

  const toggleSelect = () => {
    setMode((current) => (current === "select" ? "view" : "select"))
  }

  const handleRefresh = async () => {
    if (refreshing()) return
    setRefreshing(true)
    try {
      await refreshArtifactById(props.artifactId)
      setCacheBust((n) => n + 1)
      toast({ type: "success", title: "Artifact refreshed" })
    } catch {
      toast.error("Couldn't refresh artifact data.")
    } finally {
      setRefreshing(false)
    }
  }

  const handleRollback = async () => {
    const target = selectedVersion()
    if (target === null || rollingBack()) return
    setRollingBack(true)
    try {
      await rollbackArtifactById(props.artifactId, target)
      setSelectedVersion(null)
      toast({ type: "success", title: `Restored v${target}` })
    } catch {
      toast.error(`Couldn't restore version v${target}.`)
    } finally {
      setRollingBack(false)
    }
  }

  const handleCopyLink = () => {
    const path = artifactUrlFor(props.artifactId, selectedVersion())
    const fullUrl = typeof location !== "undefined" ? `${location.origin}${path}` : path
    void writeTextToClipboard(fullUrl, {
      target: "the artifact link",
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: "Couldn't copy the artifact link.",
    }).then(
      () => {
        setCopiedLink(true)
        clearTimeout(copiedTimer)
        copiedTimer = setTimeout(() => setCopiedLink(false), behavior.ackMs)
        toast({ type: "success", title: "Link copied" })
      },
      (err: unknown) => toast.error(err instanceof Error ? err.message : "Couldn't copy link."),
    )
  }

  const handleOpenExternal = () => {
    const path = artifactUrlFor(props.artifactId, selectedVersion())
    window.open(path, "_blank", "noopener,noreferrer")
  }

  const handleIframeLoad = () => {
    const live = buildLiveThemeVars(theme())
    activeBridge?.setTheme(live.vars, live.appearance)
    activeBridge?.setMode(mode())
  }

  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-0">
      <header class="flex h-10 min-w-0 flex-none items-center justify-between gap-1.5 border-b border-hairline bg-surface-1 px-2">
        <div class="flex min-w-0 flex-1 items-center gap-1">
          <IconButton
            size="icon-xs"
            variant="ghost-muted"
            label="Back to Files"
            onClick={() => selectRightTab("files")}
          >
            <Icon name="caret-left" class="size-4" />
          </IconButton>
          <span class="min-w-0 truncate text-body font-control text-primary" title={title()}>
            {title()}
          </span>
          <Show when={viewingHistorical()}>
            <span class="shrink-0 rounded-md bg-warning px-1.5 py-0.5 text-2xs font-control text-warning tabular-nums">
              v{selectedVersion()}
            </span>
          </Show>
        </div>

        <div class="flex shrink-0 items-center gap-0.5">
          <Show when={viewingHistorical()}>
            <Button
              size="xs"
              variant="secondary"
              disabled={rollingBack()}
              onClick={() => void handleRollback()}
              class="me-1"
            >
              <Icon name="arrow-counter-clockwise" class="size-3.5" />
              Restore this version
            </Button>
          </Show>

          <Menu
            onAction={(value) => {
              if (value === "latest") {
                setSelectedVersion(null)
                return
              }
              const parsed = Number.parseInt(value, 10)
              if (Number.isFinite(parsed)) setSelectedVersion(parsed)
            }}
          >
            <MenuTrigger
              aria-label="Version history"
              class={buttonClass("ghost-muted", "xs", "gap-1 px-2 text-caption tabular-nums")}
            >
              <span>{selectedVersion() === null ? "Latest" : `v${selectedVersion()}`}</span>
              <Icon name="caret-down" class="size-3" />
            </MenuTrigger>
            <MenuContent side="bottom" align="end">
              <MenuItem value="latest">
                <span class="grid size-4 place-items-center">
                  <Show when={selectedVersion() === null}>
                    <Icon name="check" class="size-3.5 text-accent" />
                  </Show>
                </span>
                <MenuItemLabel>
                  Latest{latestVersion() > 0 ? ` (v${latestVersion()})` : ""}
                </MenuItemLabel>
              </MenuItem>
              <For each={versions()}>
                {(checkpoint) => (
                  <MenuItem value={String(checkpoint.version)}>
                    <span class="grid size-4 place-items-center">
                      <Show when={selectedVersion() === checkpoint.version}>
                        <Icon name="check" class="size-3.5 text-accent" />
                      </Show>
                    </span>
                    <MenuItemLabel>
                      v{checkpoint.version}
                      {checkpoint.summary ? ` · ${checkpoint.summary}` : ""}
                    </MenuItemLabel>
                    <Show when={checkpoint.createdAt > 0}>
                      <span class="ms-auto ps-2 text-2xs text-muted tabular-nums">
                        {shortTime(checkpoint.createdAt)}
                      </span>
                    </Show>
                  </MenuItem>
                )}
              </For>
            </MenuContent>
          </Menu>

          <ThemePopover theme={theme()} onChange={handleThemeChange} />

          <TooltipLabel
            label="Inspect sources"
            render={(trigger) => (
              <Toggle
                pressed={sourcesOpen() || mode() === "inspect"}
                onPressedChange={toggleInspect}
                aria-label="Inspect sources"
                class={buttonClass("ghost-muted", "icon-xs")}
                {...trigger}
              >
                <Icon name="layers" class="size-4" />
              </Toggle>
            )}
          />

          <TooltipLabel
            label="Select to ask Tock"
            render={(trigger) => (
              <Toggle
                pressed={mode() === "select"}
                onPressedChange={toggleSelect}
                aria-label="Select to ask Tock"
                class={buttonClass("ghost-muted", "icon-xs")}
                {...trigger}
              >
                <Icon name="sparkle" class="size-4" />
              </Toggle>
            )}
          />

          <Menu
            onAction={(val) => {
              if (val === "inspect") toggleInspect()
              else if (val === "refresh") void handleRefresh()
              else if (val === "copy") handleCopyLink()
              else if (val === "open") handleOpenExternal()
            }}
          >
            <MenuTrigger
              aria-label="More artifact actions"
              class={buttonClass("ghost-muted", "icon-xs")}
            >
              <Icon name="dots-three" class="size-4" />
            </MenuTrigger>
            <MenuContent side="bottom" align="end" width="content">
              <MenuItem value="inspect">
                <Icon name="layers" class="size-4" />
                <MenuItemLabel>{sourcesOpen() ? "Hide sources" : "Inspect sources"}</MenuItemLabel>
              </MenuItem>
              <MenuItem value="refresh">
                <Icon name="arrow-clockwise" class={cn("size-4", refreshing() && "animate-spin")} />
                <MenuItemLabel>Refresh data</MenuItemLabel>
              </MenuItem>
              <MenuItem value="copy">
                <Icon name={copiedLink() ? "check" : "link-simple"} class="size-4" />
                <MenuItemLabel>{copiedLink() ? "Link copied" : "Copy link"}</MenuItemLabel>
              </MenuItem>
              <MenuItem value="open">
                <Icon name="arrow-square-out" class="size-4" />
                <MenuItemLabel>Open in new tab</MenuItemLabel>
              </MenuItem>
            </MenuContent>
          </Menu>
        </div>
      </header>

      <div class="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <iframe
          ref={(el) => setIframeEl(el)}
          src={iframeSrc()}
          title={title()}
          sandbox="allow-scripts allow-same-origin allow-downloads allow-popups"
          onLoad={handleIframeLoad}
          class="min-h-0 w-full flex-1 border-0 bg-surface-0"
        />

        <ProvenanceDrawer
          open={sourcesOpen()}
          onClose={() => {
            setSourcesOpen(false)
            if (mode() === "inspect") setMode("view")
          }}
          artifact={artifact()}
          inspected={inspected()}
          onClearInspect={() => setInspected(null)}
          onSelectSource={(sourceId) => {
            activeBridge?.highlight({ source: sourceId })
          }}
          refreshPolicy={refreshPolicy()}
          onRefreshPolicyChange={(policy) => {
            if (policy === refreshPolicy()) return
            toast({
              type: "info",
              title: "Refresh cadence is managed by the artifact",
              description: "Ask Tock in chat to change this artifact’s refresh schedule.",
            })
          }}
          onRefreshNow={() => void handleRefresh()}
          refreshing={refreshing()}
        />
      </div>
    </div>
  )
}

function FilePane(props: { tab: RightSidebarTab }) {
  const filePath = () => props.tab.filePath ?? ""
  const fileUrl = () => props.tab.fileUrl ?? ""
  const fileName = () => {
    if (props.tab.title) return props.tab.title
    const source = filePath() || fileUrl()
    return source.split("/").filter(Boolean).at(-1) || "File"
  }
  const kind = createMemo(() => previewKind(fileName(), props.tab.mime))
  const [content, setContent] = createSignal<string | null>(null)
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [copiedPath, setCopiedPath] = createSignal(false)
  let copiedTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => clearTimeout(copiedTimer))

  const [reloadTick, setReloadTick] = createSignal(0)
  let loadedSourceKey = ""

  useDomainInvalidation(
    ["workspace", "files"],
    () => setReloadTick((n) => n + 1),
    {
      enabled: () => Boolean(filePath() || fileUrl()),
      match: (ev) => {
        if (ev.domain === "workspace") return Boolean(filePath()) && (!ev.id || ev.id === filePath())
        if (ev.domain === "files") {
          const url = fileUrl()
          return Boolean(url) && (!ev.id || url.includes(encodeURIComponent(ev.id)) || url.includes(ev.id))
        }
        return false
      },
    },
  )

  createEffect(
    () => [filePath(), fileUrl(), kind(), reloadTick()] as const,
    ([path, url, fileKind]) => {
      if (fileKind === "image" || fileKind === "pdf") {
        setContent(null)
        setLoading(false)
        setError(null)
        return
      }
      if (!path && !url) {
        setContent(null)
        setError("No file path or URL provided.")
        return
      }

      const sourceKey = `${path}|${url}|${fileKind}`
      const isInitialLoad = sourceKey !== loadedSourceKey
      loadedSourceKey = sourceKey

      let alive = true
      if (isInitialLoad) {
        setLoading(true)
        setError(null)
      }

      const load = async () => {
        try {
          if (path) {
            const result = await rpc.call("workspace.read", { path })
            if (!alive) return
            if (result.content === null) {
              setError("File not found in workspace.")
              setContent(null)
            } else {
              setError(null)
              setContent(result.content)
            }
          } else if (url) {
            const response = await fetch(url, { credentials: "same-origin" })
            if (!alive) return
            if (!response.ok) {
              setError(`Failed to load file (${response.status}).`)
              setContent(null)
            } else {
              setError(null)
              setContent(await response.text())
            }
          }
        } catch (err) {
          if (!alive) return
          if (isInitialLoad) {
            setError(err instanceof Error ? err.message : "Couldn't read file.")
            setContent(null)
          }
        } finally {
          if (alive) setLoading(false)
        }
      }

      void load()
      return () => {
        alive = false
      }
    },
  )

  const handleCopyPath = () => {
    const target = filePath() || fileUrl() || fileName()
    void writeTextToClipboard(target, {
      target: "the file path",
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: "Couldn't copy the file path.",
    }).then(
      () => {
        setCopiedPath(true)
        clearTimeout(copiedTimer)
        copiedTimer = setTimeout(() => setCopiedPath(false), behavior.ackMs)
        toast({ type: "success", title: "Path copied" })
      },
      (err: unknown) => toast.error(err instanceof Error ? err.message : "Couldn't copy path."),
    )
  }

  return (
    <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface-0">
      <header class="flex h-10 min-w-0 flex-none items-center justify-between gap-1.5 border-b border-hairline bg-surface-1 px-2">
        <div class="flex min-w-0 flex-1 items-center gap-1.5">
          <IconButton
            size="icon-xs"
            variant="ghost-muted"
            label="Back to Files"
            onClick={() => selectRightTab("files")}
          >
            <Icon name="caret-left" class="size-4" />
          </IconButton>
          <Icon name={fileIconFor(kind())} class="size-4 shrink-0 text-secondary" />
          <span
            class="min-w-0 truncate text-body font-control text-primary"
            title={filePath() || fileName()}
          >
            {fileName()}
          </span>
        </div>

        <div class="flex shrink-0 items-center gap-0.5">
          <IconButton
            size="icon-xs"
            variant="ghost-muted"
            label={copiedPath() ? "Path copied" : "Copy path"}
            onClick={handleCopyPath}
          >
            <Icon name={copiedPath() ? "check" : "copy"} class="size-4" />
          </IconButton>
          <Show when={fileUrl()}>
            {(url) => (
              <IconButton
                size="icon-xs"
                variant="ghost-muted"
                label="Open raw"
                onClick={() => window.open(url(), "_blank", "noopener,noreferrer")}
              >
                <Icon name="arrow-square-out" class="size-4" />
              </IconButton>
            )}
          </Show>
        </div>
      </header>

      <Switch>
        <Match when={kind() === "image" && fileUrl()}>
          <ScrollArea class="min-h-0 flex-1">
            <div class="grid min-h-full place-items-center p-6">
              <img
                src={fileUrl()}
                alt={fileName()}
                class="max-h-full max-w-full rounded-lg border border-hairline object-contain shadow-sm"
              />
            </div>
          </ScrollArea>
        </Match>

        <Match when={kind() === "pdf" && fileUrl()}>
          <iframe
            src={fileUrl()}
            title={fileName()}
            class="min-h-0 w-full flex-1 border-0 bg-surface-0"
          />
        </Match>

        <Match when={loading()}>
          <div class="flex flex-1 flex-col gap-2.5 p-6">
            <div class="h-4 w-[48%] animate-skeleton rounded-md bg-fill-ghost-hover" />
            <div class="h-3.5 w-[86%] animate-skeleton rounded-md bg-fill-ghost-hover" />
            <div class="h-3.5 w-[72%] animate-skeleton rounded-md bg-fill-ghost-hover" />
            <div class="h-3.5 w-[64%] animate-skeleton rounded-md bg-fill-ghost-hover" />
          </div>
        </Match>

        <Match when={error()}>
          {(err) => (
            <div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <Icon name="warning-circle" class="size-6 text-secondary" />
              <p class="m-0 max-w-80 text-footnote text-secondary">{err()}</p>
              <Show when={fileUrl()}>
                {(url) => (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => window.open(url(), "_blank", "noopener,noreferrer")}
                  >
                    Open raw file
                  </Button>
                )}
              </Show>
            </div>
          )}
        </Match>

        <Match when={kind() === "markdown" && content() !== null}>
          <ScrollArea class="min-h-0 flex-1">
            <article class="px-6 py-5">
              <ChatMarkdown text={content() ?? ""} />
            </article>
          </ScrollArea>
        </Match>

        <Match when={content() !== null}>
          <ScrollArea class="min-h-0 flex-1">
            <pre class="m-0 p-5 font-mono text-code leading-relaxed whitespace-pre-wrap wrap-anywhere text-primary">
              <code>{content()}</code>
            </pre>
          </ScrollArea>
        </Match>

        <Match when={true}>
          <div class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <Icon name="file" class="size-6 text-secondary" />
            <p class="m-0 text-footnote text-secondary">Preview unavailable for this file type.</p>
            <Show when={fileUrl()}>
              {(url) => (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => window.open(url(), "_blank", "noopener,noreferrer")}
                >
                  Open raw file
                </Button>
              )}
            </Show>
          </div>
        </Match>
      </Switch>
    </div>
  )
}

export function ArtifactViewerTab(props: { tab: RightSidebarTab }) {
  return (
    <Switch>
      <Match when={props.tab.kind === "artifact" && props.tab.artifactId}>
        {(artifactId) => (
          <ArtifactPane artifactId={artifactId()} fallbackTitle={props.tab.title} />
        )}
      </Match>
      <Match when={props.tab.kind === "file"}>
        <FilePane tab={props.tab} />
      </Match>
    </Switch>
  )
}
