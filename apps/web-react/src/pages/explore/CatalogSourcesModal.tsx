import { Alert02Icon, AlertCircleIcon, Delete02Icon, PowerServiceIcon, RefreshIcon, Store01Icon, Tick02Icon } from "@hugeicons/core-free-icons"
import { type ReactElement, useState } from "react"
import { Badge } from "~/components/ui/controls"
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { toast } from "~/components/ui/toast"
import { AppIcon, MoreDotsIcon } from "~/components/ui/huge-icon"
import { cn } from "~/lib/utils"
import {
  type CatalogSourceRecord,
  useCatalogRefreshMutation,
  useCatalogSourceRemoveMutation,
  useCatalogSourceToggleMutation,
  useCatalogSourcesQuery,
} from "~/state/queries"
import {
  ICON_BUTTON_CLASS,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  formatRelativeTime,
} from "./explore-shared"

export interface CatalogSourcesModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onAddMarketplace?: () => void
}

function getWarningCount(src: CatalogSourceRecord): number {
  if (typeof src.warningCount === "number" && src.warningCount > 0) {
    return src.warningCount
  }
  return src.lastError ? 1 : 0
}

export function CatalogSourcesModal({
  open,
  onOpenChange,
  onAddMarketplace,
}: CatalogSourcesModalProps): ReactElement {
  const {
    data: sources = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useCatalogSourcesQuery()
  const toggleSource = useCatalogSourceToggleMutation()
  const removeSource = useCatalogSourceRemoveMutation()
  const refreshCatalog = useCatalogRefreshMutation()

  const [refreshingId, setRefreshingId] = useState<string | null>(null)

  const handleRefresh = async (sourceId?: string) => {
    setRefreshingId(sourceId ?? "__all__")
    try {
      await refreshCatalog.mutateAsync(sourceId ? { sourceId } : {})
      toast.success(sourceId ? "Marketplace updated" : "All marketplaces refreshed")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refresh failed")
    } finally {
      setRefreshingId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-h-[calc(100dvh-2rem)] max-w-[540px]">
        <DialogHeader>
          <DialogTitle className="font-title font-normal text-title">
            Manage marketplaces
          </DialogTitle>
          <DialogDescription>
            Marketplaces you&apos;ve added. Removing one also uninstalls its plugins.
          </DialogDescription>
        </DialogHeader>

        <DialogPanel className="space-y-3">
          {isLoading ? (
            <div className="rounded-[12px] bg-fill-ghost-hover px-4 py-8 text-center text-footnote text-secondary">
              Loading marketplaces…
            </div>
          ) : isError ? (
            <div className="rounded-[12px] bg-fill-ghost-hover px-4 py-8 text-center">
              <div className="text-footnote text-danger">
                {error instanceof Error ? error.message : "Failed to load marketplaces."}
              </div>
              <button
                type="button"
                onClick={() => void refetch()}
                className={cn(SECONDARY_PILL_BUTTON_CLASS, "mt-3")}
              >
                Retry
              </button>
            </div>
          ) : sources.length === 0 ? (
            <div className="rounded-[12px] bg-fill-ghost-hover px-4 py-8 text-center">
              <div className="text-body text-primary">No marketplaces added yet</div>
              <div className="mt-1 text-footnote text-secondary">
                Add a curated marketplace or GitHub repository to discover plugins and skills.
              </div>
              {onAddMarketplace ? (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false)
                    onAddMarketplace()
                  }}
                  className={cn(PRIMARY_PILL_BUTTON_CLASS, "mt-4")}
                >
                  <AppIcon icon={Store01Icon} className="size-3.5" />
                  <span>Add marketplace</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2.5">
              {sources.map((src) => {
                const warnings = getWarningCount(src)
                const isRefreshingThis = refreshingId === src.id
                const shortSha = src.commitSha ? src.commitSha.slice(0, 7) : null

                return (
                  <div
                    key={src.id}
                    className={cn(
                      "rounded-[12px] bg-fill-ghost-hover px-3.5 py-3 transition-opacity duration-fast",
                      !src.enabled && "opacity-70",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-body font-medium text-primary">
                            {src.label}
                          </span>
                          {!src.enabled ? (
                            <Badge variant="secondary">Disabled</Badge>
                          ) : warnings > 0 ? (
                            <Badge variant="warning" title={src.lastError ?? undefined}>
                              <AppIcon icon={Alert02Icon} className="size-3" />
                              <span>{warnings} with warnings</span>
                            </Badge>
                          ) : src.fetchedAt ? (
                            <Badge variant="success">Synced</Badge>
                          ) : (
                            <Badge variant="secondary">Pending</Badge>
                          )}
                        </div>

                        <div className="mt-0.5 truncate font-mono text-caption text-muted">
                          {src.url}
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-secondary">
                          {shortSha ? (
                            <span className="font-mono">Synced commit: {shortSha}</span>
                          ) : (
                            <span>Synced {formatRelativeTime(src.fetchedAt)}</span>
                          )}
                          {shortSha && src.fetchedAt ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{formatRelativeTime(src.fetchedAt)}</span>
                            </>
                          ) : null}
                          {src.autoSync ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Auto-sync</span>
                            </>
                          ) : null}
                        </div>

                        {src.lastError ? (
                          <div className="mt-1.5 flex items-start gap-1.5 text-caption text-danger">
                            <AppIcon icon={AlertCircleIcon} className="mt-0.5 size-3 shrink-0" />
                            <span className="break-words">{src.lastError}</span>
                          </div>
                        ) : null}
                      </div>

                      <Menu>
                        <MenuTrigger
                          className={ICON_BUTTON_CLASS}
                          aria-label={`Actions for ${src.label}`}
                        >
                          <MoreDotsIcon size={17} />
                        </MenuTrigger>
                        <MenuContent align="end" width="content">
                          <MenuItem
                            disabled={isRefreshingThis}
                            onClick={() => void handleRefresh(src.id)}
                          >
                            <AppIcon icon={RefreshIcon}
                              className={cn("size-4", isRefreshingThis && "animate-spin")}
                            />
                            <span>
                              {isRefreshingThis ? "Checking for updates…" : "Check for updates"}
                            </span>
                          </MenuItem>

                          <MenuItem
                            onClick={() => {
                              const nextAutoSync = !src.autoSync
                              void toggleSource
                                .mutateAsync({ id: src.id, autoSync: nextAutoSync })
                                .then(() =>
                                  toast.success(
                                    nextAutoSync
                                      ? `Auto-sync enabled for ${src.label}`
                                      : `Auto-sync disabled for ${src.label}`,
                                  ),
                                )
                                .catch((err) =>
                                  toast.error(
                                    err instanceof Error
                                      ? err.message
                                      : `Failed to update ${src.label}`,
                                  ),
                                )
                            }}
                          >
                            <span className="grid size-4 shrink-0 place-items-center">
                              {src.autoSync ? <AppIcon icon={Tick02Icon} className="size-4" /> : null}
                            </span>
                            <span className="flex flex-col leading-snug">
                              <span>Sync automatically</span>
                              <span className="text-caption font-normal text-muted">
                                Re-syncs on GitHub changes
                              </span>
                            </span>
                          </MenuItem>

                          <MenuItem
                            onClick={() => {
                              const nextEnabled = !src.enabled
                              void toggleSource
                                .mutateAsync({ id: src.id, enabled: nextEnabled })
                                .then(() =>
                                  toast.success(
                                    nextEnabled
                                      ? `Enabled ${src.label}`
                                      : `Disabled ${src.label}`,
                                  ),
                                )
                                .catch((err) =>
                                  toast.error(
                                    err instanceof Error
                                      ? err.message
                                      : `Failed to update ${src.label}`,
                                  ),
                                )
                            }}
                          >
                            <AppIcon icon={PowerServiceIcon} className="size-4" />
                            <span>{src.enabled ? "Disable" : "Enable"}</span>
                          </MenuItem>

                          <MenuSeparator />

                          <MenuItem
                            variant="danger"
                            disabled={removeSource.isPending}
                            onClick={() => {
                              void removeSource
                                .mutateAsync({ id: src.id, uninstallPlugins: true })
                                .then(() => toast.success(`Removed ${src.label}`))
                                .catch((err) =>
                                  toast.error(
                                    err instanceof Error
                                      ? err.message
                                      : `Failed to remove ${src.label}`,
                                  ),
                                )
                            }}
                          >
                            <AppIcon icon={Delete02Icon} className="size-4" />
                            <span>Remove</span>
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </DialogPanel>

        <DialogFooter className="sm:items-center sm:justify-between">
          {onAddMarketplace ? (
            <button
              type="button"
              onClick={() => {
                onOpenChange(false)
                onAddMarketplace()
              }}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              <AppIcon icon={Store01Icon} className="size-3.5" />
              <span>Add marketplace</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={refreshingId === "__all__"}
              onClick={() => void handleRefresh()}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              <AppIcon icon={RefreshIcon}
                className={cn("size-3.5", refreshingId === "__all__" && "animate-spin")}
              />
              <span>Refresh all</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className={PRIMARY_PILL_BUTTON_CLASS}
            >
              Done
            </button>
          </div>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
