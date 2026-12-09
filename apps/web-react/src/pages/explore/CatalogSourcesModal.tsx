import { AlertCircle, Plus, RefreshCw, Trash2 } from "lucide-react"
import { type FormEvent, type ReactElement, useEffect, useState } from "react"
import {
  Badge,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  Input,
  Select,
  Switch,
  toast,
} from "~/components/ui"
import { cn } from "~/lib/utils"
import {
  type CatalogSourceKind,
  useCatalogRefreshMutation,
  useCatalogSourceAddMutation,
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

const SOURCE_KIND_OPTIONS = [
  { value: "mcp-registry", label: "MCP Registry" },
  { value: "composio-toolkits", label: "Composio Toolkits" },
  { value: "github-marketplace", label: "GitHub Marketplace" },
  { value: "github-skills", label: "GitHub Skills" },
  { value: "manifest-url", label: "Manifest URL" },
] as const

const SOURCE_KIND_LABELS: Readonly<Record<CatalogSourceKind, string>> = {
  "mcp-registry": "MCP Registry",
  "composio-toolkits": "Composio Toolkits",
  "github-marketplace": "GitHub Marketplace",
  "github-skills": "GitHub Skills",
  "manifest-url": "Manifest URL",
}

export interface CatalogSourcesModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}

export function CatalogSourcesModal({
  open,
  onOpenChange,
}: CatalogSourcesModalProps): ReactElement {
  const {
    data: sources = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useCatalogSourcesQuery()
  const addSource = useCatalogSourceAddMutation()
  const toggleSource = useCatalogSourceToggleMutation()
  const removeSource = useCatalogSourceRemoveMutation()
  const refreshCatalog = useCatalogRefreshMutation()

  const [kind, setKind] = useState<CatalogSourceKind>("github-marketplace")
  const [label, setLabel] = useState("")
  const [url, setUrl] = useState("")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [refreshingId, setRefreshingId] = useState<string | null>(null)

  useEffect(() => {
    if (open) setErrorMessage(null)
  }, [open])

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)
    if (!label.trim() || !url.trim()) {
      setErrorMessage("Provide both a label and a URL.")
      return
    }
    try {
      await addSource.mutateAsync({
        kind,
        label: label.trim(),
        url: url.trim(),
      })
      setLabel("")
      setUrl("")
      toast.success(`Added source ${label.trim()}`)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to add catalog source.")
    }
  }

  const handleRefreshOne = async (sourceId?: string) => {
    setRefreshingId(sourceId ?? "__all__")
    try {
      await refreshCatalog.mutateAsync(sourceId ? { sourceId } : {})
      toast.success(sourceId ? "Catalog source refreshed" : "All catalogs refreshed")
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
            Catalog sources
          </DialogTitle>
          <DialogDescription>
            Manage the live registries and repositories powering Explore. Default sources can be
            disabled or removed at any time.
          </DialogDescription>
        </DialogHeader>

        <DialogPanel className="space-y-4">
          <div className="divide-y divide-hairline rounded-[12px] bg-fill-ghost-hover">
            {isLoading ? (
              <div className="px-3.5 py-6 text-center text-footnote text-secondary">
                Loading sources…
              </div>
            ) : isError ? (
              <div className="px-3.5 py-6 text-center">
                <div className="text-footnote text-danger">
                  {error instanceof Error ? error.message : "Failed to load catalog sources."}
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
              <div className="px-3.5 py-6 text-center text-footnote text-secondary">
                No catalog sources configured. Add one below to populate Explore.
              </div>
            ) : (
              sources.map((src) => (
                <div key={src.id} className="flex items-start gap-3 px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-body text-primary">{src.label}</span>
                      <Badge variant="secondary">
                        {SOURCE_KIND_LABELS[src.kind] ?? src.kind}
                      </Badge>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-caption text-muted">
                      {src.url}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-caption text-secondary">
                      <span>Synced {formatRelativeTime(src.fetchedAt)}</span>
                      {src.lastError ? (
                        <span className="inline-flex items-center gap-1 text-danger">
                          <AlertCircle className="size-3" />
                          <span className="truncate">{src.lastError}</span>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      checked={src.enabled}
                      label={`Toggle ${src.label}`}
                      onCheckedChange={(checked) => {
                        void toggleSource
                          .mutateAsync({ id: src.id, enabled: checked })
                          .catch((err) =>
                            toast.error(
                              err instanceof Error
                                ? err.message
                                : `Failed to update ${src.label}`,
                            ),
                          )
                      }}
                    />
                    <button
                      type="button"
                      title="Refresh source"
                      aria-label={`Refresh ${src.label}`}
                      disabled={refreshingId === src.id}
                      onClick={() => void handleRefreshOne(src.id)}
                      className={ICON_BUTTON_CLASS}
                    >
                      <RefreshCw
                        className={cn("size-3.5", refreshingId === src.id && "animate-spin")}
                      />
                    </button>
                    <button
                      type="button"
                      title="Remove source"
                      aria-label={`Remove ${src.label}`}
                      disabled={removeSource.isPending}
                      onClick={() => {
                        void removeSource
                          .mutateAsync({ id: src.id })
                          .then(() => toast.success(`Removed ${src.label}`))
                          .catch((err) =>
                            toast.error(
                              err instanceof Error
                                ? err.message
                                : `Failed to remove ${src.label}`,
                            ),
                          )
                      }}
                      className={cn(ICON_BUTTON_CLASS, "hover:text-danger")}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <form
            noValidate
            onSubmit={(e) => void handleAdd(e)}
            className="space-y-3 rounded-[12px] bg-fill-ghost-hover p-3.5"
          >
            <div className="text-body font-medium text-primary">Add source</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-caption text-secondary">Kind</label>
                <Select
                  value={kind}
                  onValueChange={(v) => {
                    setKind(v as CatalogSourceKind)
                    setErrorMessage(null)
                  }}
                  options={[...SOURCE_KIND_OPTIONS]}
                  label="Catalog source kind"
                />
              </div>
              <div>
                <label className="mb-1 block text-caption text-secondary" htmlFor="source-label">
                  Label
                </label>
                <Input
                  id="source-label"
                  value={label}
                  onChange={(e) => {
                    setLabel(e.target.value)
                    setErrorMessage(null)
                  }}
                  placeholder="My Team Plugins"
                  className="text-base pointer-fine:text-body"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-caption text-secondary" htmlFor="source-url">
                URL
              </label>
              <Input
                id="source-url"
                type="url"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value)
                  setErrorMessage(null)
                }}
                placeholder="https://github.com/org/plugins-repo"
                className="text-base pointer-fine:text-body"
              />
            </div>

            {errorMessage ? (
              <div className="rounded-[8px] bg-danger px-3 py-2 text-footnote text-danger">
                {errorMessage}
              </div>
            ) : null}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={addSource.isPending}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                <Plus className="size-3.5" />
                <span>{addSource.isPending ? "Adding…" : "Add source"}</span>
              </button>
            </div>
          </form>
        </DialogPanel>

        <DialogFooter>
          <button
            type="button"
            disabled={refreshingId === "__all__"}
            onClick={() => void handleRefreshOne()}
            className={SECONDARY_PILL_BUTTON_CLASS}
          >
            <RefreshCw className={cn("size-3.5", refreshingId === "__all__" && "animate-spin")} />
            <span>Refresh all</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className={PRIMARY_PILL_BUTTON_CLASS}
          >
            Done
          </button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
