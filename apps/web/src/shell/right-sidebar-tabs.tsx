import { createSignal, For, Show } from "solid-js"
import { IconButton, Pressable } from "~/components/ui/button"
import { writeTextToClipboard } from "~/components/ui/copy"
import { Icon, type IconName } from "~/components/ui/icon"
import { createMenuController, Menu, MenuContent, MenuItem, MenuItemLabel, MenuSeparator } from "~/components/ui/menu"
import { toast } from "~/components/ui/toast"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { cn } from "~/lib/utils"
import {
  anyWorking,
  closeOtherRightTabs,
  closeRightTab,
  closeRightTabsToRight,
  needsYou,
  reorderRightTabs,
  selectRightTab,
  toggleRightSidebar,
  toggleRightSidebarExpanded,
  workspace,
  type RightSidebarTab,
} from "~/state/workspace"

const tabMenu = createMenuController<RightSidebarTab>()

function iconForTab(tab: RightSidebarTab): IconName {
  if (tab.icon) return tab.icon
  if (tab.kind === "task") return "list-checks"
  if (tab.kind === "artifact") return "sparkle"
  if (tab.mime?.startsWith("image/")) return "image"
  if (tab.mime === "application/pdf") return "file-pdf"
  return "file-text"
}

function linkForTab(tab: RightSidebarTab): string {
  if (tab.fileUrl) {
    try {
      return new URL(tab.fileUrl, location.origin).href
    } catch {
      return tab.fileUrl
    }
  }
  const url = new URL(location.href)
  url.searchParams.set("tab", tab.id)
  return url.href
}

export function RightSidebarTabs() {
  const [draggingIndex, setDraggingIndex] = createSignal<number | null>(null)
  const [dropIndex, setDropIndex] = createSignal<number | null>(null)

  const isDynamicActive = () => workspace.activeTabId !== "tasks" && workspace.activeTabId !== "files"

  const openContextMenu = (event: MouseEvent, tab: RightSidebarTab) => {
    event.preventDefault()
    const at = DOMRect.fromRect({ x: event.clientX, y: event.clientY, width: 0, height: 0 })
    void tabMenu.open({ payload: tab, anchor: { getBoundingClientRect: () => at } as Element })
  }

  const runMenuAction = (action: string) => {
    const tab = tabMenu.getPayload()
    if (!tab) return
    switch (action) {
      case "close":
        closeRightTab(tab.id)
        return
      case "close-others":
        closeOtherRightTabs(tab.id)
        return
      case "close-right":
        closeRightTabsToRight(tab.id)
        return
      case "toggle-expand":
        toggleRightSidebarExpanded()
        return
      case "copy-link":
        void writeTextToClipboard(linkForTab(tab), {
          target: "the tab link",
          unavailable: "Copying needs a secure page (https) or a newer browser.",
          failure: "Couldn’t copy link",
        })
          .then(() => toast({ type: "info", title: "Link copied" }))
          .catch((error: unknown) =>
            toast({
              type: "error",
              title: error instanceof Error ? error.message : "Couldn’t copy link",
            }),
          )
        return
    }
  }

  return (
    <div
      data-right-sidebar-tabs=""
      class="flex h-10 flex-none items-center gap-1 border-b border-hairline bg-surface-1 px-2 select-none"
    >
      <div class="flex flex-none items-center gap-0.5">
        <Pressable
          data-fixed-tab="tasks"
          data-active={workspace.activeTabId === "tasks" ? "" : undefined}
          aria-current={workspace.activeTabId === "tasks" ? "page" : undefined}
          class={cn(
            "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-caption font-control outline-none transition-colors duration-fast focus-visible:shadow-focus",
            workspace.activeTabId === "tasks"
              ? "bg-fill-secondary text-primary"
              : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
          )}
          onClick={() => selectRightTab("tasks")}
        >
          <Show
            when={needsYou() === 0 && anyWorking()}
            fallback={<Icon class="size-3.5" name="list-checks" />}
          >
            <span
              aria-hidden="true"
              class="size-3.5 animate-spin rounded-full border-[1.5px] border-line border-t-fill-accent"
            />
          </Show>
          <span>Tasks</span>
          <Show when={needsYou() > 0}>
            <span class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-tint-yellow px-1 text-2xs font-medium text-warning tabular-nums">
              {needsYou()}
            </span>
          </Show>
        </Pressable>

        <Pressable
          data-fixed-tab="files"
          data-active={workspace.activeTabId === "files" ? "" : undefined}
          aria-current={workspace.activeTabId === "files" ? "page" : undefined}
          class={cn(
            "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-caption font-control outline-none transition-colors duration-fast focus-visible:shadow-focus",
            workspace.activeTabId === "files"
              ? "bg-fill-secondary text-primary"
              : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
          )}
          onClick={() => selectRightTab("files")}
        >
          <Icon class="size-3.5" name="files" />
          <span>Files</span>
        </Pressable>
      </div>

      <Show when={workspace.openTabs.length > 0}>
        <span aria-hidden="true" class="mx-0.5 h-4 w-px flex-none bg-hairline" />
      </Show>

      <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        <For each={workspace.openTabs} keyed={(tab) => tab.id}>
          {(tab, index) => {
            const active = () => workspace.activeTabId === tab().id
            const isDropTarget = () => dropIndex() === index() && draggingIndex() !== null && draggingIndex() !== index()
            return (
              <div
                data-dynamic-tab={tab().id}
                data-active={active() ? "" : undefined}
                draggable="true"
                onDragStart={(e) => {
                  setDraggingIndex(index())
                  e.dataTransfer?.setData("text/plain", tab().id)
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move"
                  setDropIndex(index())
                }}
                onDragLeave={() => {
                  if (dropIndex() === index()) setDropIndex(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  const from = draggingIndex()
                  const to = index()
                  if (from !== null && from !== to) reorderRightTabs(from, to)
                  setDraggingIndex(null)
                  setDropIndex(null)
                }}
                onDragEnd={() => {
                  setDraggingIndex(null)
                  setDropIndex(null)
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault()
                    closeRightTab(tab().id)
                  }
                }}
                onContextMenu={(e) => openContextMenu(e, tab())}
                class={cn(
                  "group/tab flex h-7 max-w-44 shrink-0 items-center gap-0.5 rounded-md pe-0.5 transition-colors duration-fast",
                  active()
                    ? "bg-fill-secondary text-primary"
                    : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                  draggingIndex() === index() && "opacity-50",
                  isDropTarget() && "ring-1 ring-fill-accent",
                )}
              >
                <Tooltip closeOnPress={true}>
                  <TooltipTrigger
                    {...({ onClick: () => selectRightTab(tab().id) } as object)}
                    render={(trigger) => (
                      <Pressable
                        aria-current={active() ? "page" : undefined}
                        class="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md ps-2 pe-1 text-caption font-control text-inherit outline-none focus-visible:shadow-focus"
                        {...(trigger as object)}
                      >
                        <Icon class="size-3.5 shrink-0" name={iconForTab(tab())} />
                        <span class="min-w-0 truncate">{tab().title}</span>
                      </Pressable>
                    )}
                  />
                  <TooltipPopup side="bottom">
                    <div class="flex flex-col">
                      <span>{tab().title}</span>
                      <Show when={tab().subtitle}>{(sub) => <span class="text-secondary">{sub()}</span>}</Show>
                    </div>
                  </TooltipPopup>
                </Tooltip>
                <IconButton
                  variant="ghost-muted"
                  size="icon-micro"
                  tip={false}
                  label={`Close ${tab().title}`}
                  class={cn(
                    "size-5 shrink-0 rounded-sm opacity-0 transition-opacity duration-fast group-hover/tab:opacity-100 focus-visible:opacity-100",
                    active() && "opacity-75 hover:opacity-100",
                  )}
                  onClick={() => closeRightTab(tab().id)}
                >
                  <Icon class="size-3" name="x" />
                </IconButton>
              </div>
            )
          }}
        </For>
      </div>

      <div class="flex flex-none items-center gap-0.5">
        <Show when={isDynamicActive()}>
          <IconButton
            variant="ghost-muted"
            size="icon-xs"
            side="bottom"
            label={workspace.rightSidebarExpanded ? "Restore sidebar width" : "Expand sidebar width"}
            onClick={() => toggleRightSidebarExpanded()}
          >
            <Icon class="size-4" name={workspace.rightSidebarExpanded ? "caret-right" : "caret-left"} />
          </IconButton>
        </Show>
        <IconButton
          variant="ghost-muted"
          size="icon-xs"
          side="bottom"
          label="Hide workspace sidebar"
          onClick={() => toggleRightSidebar(false)}
        >
          <Icon class="size-4" name="sidebar-simple" />
        </IconButton>
      </div>

      <Menu controller={tabMenu} onAction={(value) => runMenuAction(String(value))}>
        <MenuContent<RightSidebarTab> align="start">
          {(state) => (
            <Show when={state.payload}>
              {(tab) => {
                const idx = () => workspace.openTabs.findIndex((t) => t.id === tab().id)
                const hasOthers = () => workspace.openTabs.length > 1
                const hasToRight = () => idx() >= 0 && idx() < workspace.openTabs.length - 1
                return (
                  <>
                    <MenuItem value="close">
                      <Icon name="x" />
                      <MenuItemLabel>Close</MenuItemLabel>
                    </MenuItem>
                    <MenuItem value="close-others" disabled={!hasOthers()}>
                      <Icon name="minus" />
                      <MenuItemLabel>Close others</MenuItemLabel>
                    </MenuItem>
                    <MenuItem value="close-right" disabled={!hasToRight()}>
                      <Icon name="caret-right" />
                      <MenuItemLabel>Close to the right</MenuItemLabel>
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem value="toggle-expand">
                      <Icon name={workspace.rightSidebarExpanded ? "caret-right" : "caret-left"} />
                      <MenuItemLabel>{workspace.rightSidebarExpanded ? "Restore width" : "Expand width"}</MenuItemLabel>
                    </MenuItem>
                    <MenuItem value="copy-link">
                      <Icon name="link-simple" />
                      <MenuItemLabel>Copy link</MenuItemLabel>
                    </MenuItem>
                  </>
                )
              }}
            </Show>
          )}
        </MenuContent>
      </Menu>
    </div>
  )
}
