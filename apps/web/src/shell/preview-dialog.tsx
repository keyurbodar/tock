import { createEffect, createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { ChatMarkdown } from "~/components/ChatMarkdown"
import { Button, buttonClass, IconButton } from "~/components/ui/button"
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Icon, type IconName } from "~/components/ui/icon"
import { ScrollArea } from "~/components/ui/scroll-area"
import { useDomainInvalidation } from "~/lib/live-sync"
import { rpc } from "~/lib/rpc"
import {
  closeQuickPeek,
  openRightTab,
  stepQuickPeek,
  workspace,
  type RightSidebarTab,
} from "~/state/workspace"

function iconForTab(tab: RightSidebarTab): IconName {
  if (tab.icon) return tab.icon
  if (tab.kind === "artifact") return "sparkle"
  if (tab.kind === "task") return "list-checks"
  if (isImageTab(tab)) return "image"
  if (isPdfTab(tab)) return "file-pdf"
  if (isMarkdownTab(tab)) return "file-text"
  return "file"
}

function isImageTab(tab: RightSidebarTab): boolean {
  if (tab.mime?.startsWith("image/")) return true
  const target = tab.filePath || tab.fileUrl || tab.title
  return /\.(png|jpe?g|gif|webp|svg|avif|ico)$/i.test(target)
}

function isPdfTab(tab: RightSidebarTab): boolean {
  if (tab.mime === "application/pdf") return true
  const target = tab.filePath || tab.fileUrl || tab.title
  return /\.pdf$/i.test(target)
}

function isMarkdownTab(tab: RightSidebarTab): boolean {
  if (tab.mime === "text/markdown") return true
  const target = tab.filePath || tab.title
  return /\.(md|markdown|mdx)$/i.test(target)
}

function isTextTab(tab: RightSidebarTab): boolean {
  if (tab.filePath) return true
  if (tab.mime?.startsWith("text/") || tab.mime?.includes("json") || tab.mime?.includes("javascript") || tab.mime?.includes("xml")) {
    return true
  }
  const target = tab.fileUrl || tab.title
  return /\.(md|markdown|txt|json|ts|tsx|js|jsx|py|rs|go|html?|css|ya?ml|toml|sql|sh|csv|xml|log)$/i.test(target)
}

function TextFilePreview(props: { tab: RightSidebarTab }) {
  const [text, setText] = createSignal<string | null>(null)
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)
  const [reloadTick, setReloadTick] = createSignal(0)
  let loadedSourceKey = ""

  useDomainInvalidation(
    ["workspace", "files"],
    () => setReloadTick((n) => n + 1),
    {
      enabled: () => Boolean(props.tab.filePath || props.tab.fileUrl),
      match: (ev) => {
        if (ev.domain === "workspace") return Boolean(props.tab.filePath) && (!ev.id || ev.id === props.tab.filePath)
        if (ev.domain === "files") {
          const url = props.tab.fileUrl ?? ""
          return Boolean(url) && (!ev.id || url.includes(encodeURIComponent(ev.id)) || url.includes(ev.id))
        }
        return false
      },
    },
  )

  createEffect(
    () => [props.tab.filePath, props.tab.fileUrl, reloadTick()] as const,
    ([filePath, fileUrl]) => {
      const sourceKey = `${filePath ?? ""}|${fileUrl ?? ""}`
      const isInitialLoad = sourceKey !== loadedSourceKey
      loadedSourceKey = sourceKey

      let cancelled = false
      if (isInitialLoad) {
        setLoading(true)
        setError(null)
        setText(null)
      }

      const load = async () => {
        if (filePath) {
          const res = await rpc.call("workspace.read", { path: filePath })
          if (!cancelled) {
            if (res.content === null) {
              setError("File not found in workspace.")
              setText(null)
            } else {
              setError(null)
              setText(res.content)
            }
            setLoading(false)
          }
          return
        }
        if (fileUrl) {
          const resp = await fetch(fileUrl)
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
          const body = await resp.text()
          if (!cancelled) {
            setError(null)
            setText(body)
            setLoading(false)
          }
          return
        }
        if (!cancelled) {
          setError("No preview available for this file.")
          setLoading(false)
        }
      }

      void load().catch(() => {
        if (!cancelled && isInitialLoad) {
          setError("Unable to load file preview.")
          setLoading(false)
        }
      })

      return () => {
        cancelled = true
      }
    },
  )

  return (
    <Switch>
      <Match when={loading()}>
        <div class="flex flex-col gap-2.5 p-6">
          <i class="h-4 w-[42%] animate-skeleton rounded-md bg-fill-ghost-hover" />
          <i class="h-3.5 w-[88%] animate-skeleton rounded-md bg-fill-ghost-hover" />
          <i class="h-3.5 w-[76%] animate-skeleton rounded-md bg-fill-ghost-hover" />
          <i class="h-3.5 w-[64%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        </div>
      </Match>
      <Match when={error()}>
        {(msg) => (
          <div class="grid h-full place-items-center p-8 text-center">
            <div class="flex flex-col items-center gap-2">
              <Icon name="file" class="size-7 text-muted" />
              <p class="m-0 text-body text-secondary">{msg()}</p>
            </div>
          </div>
        )}
      </Match>
      <Match when={isMarkdownTab(props.tab)}>
        <ScrollArea class="h-full">
          <div class="px-6 py-5">
            <ChatMarkdown text={text() ?? ""} />
          </div>
        </ScrollArea>
      </Match>
      <Match when={true}>
        <ScrollArea class="h-full">
          <pre class="m-0 p-5 font-mono text-code leading-relaxed whitespace-pre-wrap break-words text-primary">
            {text() ?? ""}
          </pre>
        </ScrollArea>
      </Match>
    </Switch>
  )
}

export function QuickPeekDialog() {
  const quickPeek = () => workspace.quickPeek
  const isOpen = () => Boolean(quickPeek() && quickPeek()!.items.length > 0)
  const items = () => quickPeek()?.items ?? []
  const currentIndex = () => quickPeek()?.index ?? 0
  const currentItem = createMemo<RightSidebarTab | undefined>(() => items()[currentIndex()])
  const canStep = () => items().length > 1
  const [artifactRev, setArtifactRev] = createSignal(0)

  useDomainInvalidation(
    "artifacts",
    () => setArtifactRev((n) => n + 1),
    {
      enabled: () => Boolean(isOpen() && currentItem()?.kind === "artifact" && currentItem()?.artifactId),
      match: (ev) => !ev.id || ev.id === currentItem()?.artifactId,
    },
  )

  const promoteToTab = () => {
    const item = currentItem()
    if (!item) return
    openRightTab(item)
    closeQuickPeek()
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!canStep()) return
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === "INPUT" || tag === "TEXTAREA") return
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      stepQuickPeek(-1)
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      stepQuickPeek(1)
    }
  }

  return (
    <Dialog open={isOpen()} onOpenChange={(next: boolean) => void (!next && closeQuickPeek())}>
      <DialogPopup
        showCloseButton={false}
        class="h-[min(82dvh,720px)] max-w-3xl overflow-hidden p-0"
        onKeyDown={handleKeyDown}
      >
        <Show when={currentItem()}>
          {(item) => (
            <div class="flex h-full min-h-0 flex-col">
              <header class="flex flex-none items-center gap-2 border-b border-hairline bg-surface-1 px-4 py-2.5">
                <span class="grid size-7 shrink-0 place-items-center rounded-md bg-neutral text-secondary">
                  <Icon name={iconForTab(item())} class="size-4" />
                </span>

                <div class="flex min-w-0 flex-1 items-baseline gap-2">
                  <DialogTitle class="min-w-0 truncate text-body font-header text-primary">
                    {item().title}
                  </DialogTitle>
                  <Show when={item().subtitle}>
                    {(sub) => <span class="hidden shrink-0 text-caption text-muted sm:inline">{sub()}</span>}
                  </Show>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <Show when={items().length > 0}>
                    <span class="me-1 text-caption text-secondary tabular-nums">
                      {currentIndex() + 1} of {items().length}
                    </span>
                  </Show>
                  <IconButton
                    variant="ghost-muted"
                    size="icon-xs"
                    label="Previous item"
                    disabled={!canStep()}
                    onClick={() => stepQuickPeek(-1)}
                  >
                    <Icon name="caret-left" class="size-4" />
                  </IconButton>
                  <IconButton
                    variant="ghost-muted"
                    size="icon-xs"
                    label="Next item"
                    disabled={!canStep()}
                    onClick={() => stepQuickPeek(1)}
                  >
                    <Icon name="caret-right" class="size-4" />
                  </IconButton>
                  <Button size="xs" variant="secondary" class="ms-1.5 gap-1" onClick={promoteToTab}>
                    <Icon name="arrow-square-out" class="size-3.5" />
                    Open
                  </Button>
                  <DialogClose aria-label="Close quick preview" class={buttonClass("ghost", "icon-xs", "ms-0.5")}>
                    <Icon name="x" class="size-4" />
                  </DialogClose>
                </div>
              </header>

              <div class="min-h-0 flex-1 overflow-hidden bg-surface-0">
                <Switch>
                  <Match when={item().kind === "artifact" && item().artifactId}>
                    <iframe
                      src={`/api/artifacts/${encodeURIComponent(item().artifactId!)}${artifactRev() > 0 ? `?r=${artifactRev()}` : ""}`}
                      title={item().title}
                      sandbox="allow-scripts allow-forms"
                      referrerpolicy="no-referrer"
                      class="block size-full border-0 bg-page"
                    />
                  </Match>

                  <Match when={isImageTab(item()) && item().fileUrl}>
                    <div class="grid size-full place-items-center overflow-auto p-6">
                      <img
                        src={item().fileUrl}
                        alt={item().title}
                        class="max-h-full max-w-full rounded-lg object-contain shadow-md"
                      />
                    </div>
                  </Match>

                  <Match when={isPdfTab(item()) && item().fileUrl}>
                    <iframe
                      src={item().fileUrl}
                      title={item().title}
                      class="block size-full border-0 bg-page"
                    />
                  </Match>

                  <Match when={isTextTab(item())}>
                    <TextFilePreview tab={item()} />
                  </Match>

                  <Match when={true}>
                    <div class="grid h-full place-items-center p-8 text-center">
                      <div class="flex flex-col items-center gap-2.5">
                        <span class="grid size-12 place-items-center rounded-xl bg-surface-1 text-secondary shadow-card-ring">
                          <Icon name={iconForTab(item())} class="size-6" />
                        </span>
                        <p class="m-0 text-body font-control text-primary">{item().title}</p>
                        <Show when={item().subtitle}>
                          {(sub) => <p class="m-0 text-footnote text-secondary">{sub()}</p>}
                        </Show>
                        <Button size="sm" variant="secondary" class="mt-2" onClick={promoteToTab}>
                          Open in tab
                        </Button>
                      </div>
                    </div>
                  </Match>
                </Switch>
              </div>
            </div>
          )}
        </Show>
      </DialogPopup>
    </Dialog>
  )
}
