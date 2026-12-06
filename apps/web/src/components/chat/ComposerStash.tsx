import { createEffect, For } from "solid-js"
import * as P from "@ui-sdk/solid/popover"
import { Listbox, ListboxItem } from "@ui-sdk/solid/listbox"
import type { PromptStashEntry } from "@tock/client/chat/promptStash"
import { stashSnippet } from "@tock/client/chat/promptStash"
import { Icon } from "~/components/ui/icon"
import { buttonClass, Pressable } from "~/components/ui/button"
import { Popover, PopoverTrigger } from "~/components/ui/popover"
import { menuItemClass, menuPopupClass, menuViewportClass } from "~/components/ui/menu"
import { cn } from "~/lib/utils"
import {
  ComposerBannerActions,
  ComposerBannerContent,
  ComposerBannerCount,
  ComposerBannerIcon,
  ComposerBannerRoot,
  ComposerBannerRow,
} from "./composer-banner"

function relativeStashTime(createdAt: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(createdAt)) / 1000))
  if (Number.isNaN(diffSec) || diffSec < 60) return "just now"
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

/**
 * The stash: a pill above the composer that opens the stashed prompts. ui-sdk Popover owns opening, the top layer,
 * Escape and the outside press, and ui-sdk Listbox owns the rows' focus, arrow keys and typeahead, so nothing here
 * listens on the window. Enter or a press restores a prompt; Delete or the row's × removes it. Drawn as Duet's Menu.
 */
export function ComposerStash(props: {
  entries: readonly PromptStashEntry[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onRestore: (entry: PromptStashEntry) => void
  onDelete: (entry: PromptStashEntry) => void
}) {
  let highlighted: string | null = null
  const entry = (id: string | null) => props.entries.find((candidate) => candidate.id === id)
  createEffect(
    () => props.entries.length,
    (count) => {
      if (count === 0) props.onOpenChange(false)
    },
  )
  return (
    <Popover open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <ComposerBannerRoot density="comfortable" width="content" class="ml-auto">
        <PopoverTrigger
          data-prompt-stash-badge="true"
          aria-label={`Stashed prompts: ${props.entries.length}`}
          class="w-full cursor-pointer rounded-[inherit] text-secondary outline-none transition-colors duration-snap hover:text-primary focus-visible:ring-2 focus-visible:ring-fill-accent aria-expanded:text-primary"
        >
          <ComposerBannerRow>
            <ComposerBannerIcon>
              <Icon name="bookmark-simple" class="size-3.5" />
            </ComposerBannerIcon>
            <ComposerBannerContent>Stash</ComposerBannerContent>
            <ComposerBannerActions>
              <ComposerBannerCount class="text-secondary">{props.entries.length}</ComposerBannerCount>
            </ComposerBannerActions>
          </ComposerBannerRow>
        </PopoverTrigger>
      </ComposerBannerRoot>
      <P.PopoverContent container={document.body} side="top" align="end" sideOffset={8} collisionPadding={8} data-prompt-stash-menu="true" class={cn(menuPopupClass, "z-[130] w-80 max-w-[min(20rem,calc(100vw-2rem))]")}>
        <Listbox<string>
          aria-label="Stashed prompts"
          activation="manual"
          value={null}
          class={cn(menuViewportClass, "max-h-[min(var(--available-height),14rem)] outline-none")}
          onHighlight={(id) => (highlighted = id)}
          onValueChange={(id) => {
            const chosen = entry(id)
            if (chosen) props.onRestore(chosen)
          }}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key !== "Delete" && event.key !== "Backspace") return
            const target = entry(highlighted)
            if (!target) return
            event.preventDefault()
            props.onDelete(target)
          }}
        >
          <For each={props.entries} keyed={(item) => item.id}>
            {(item) => (
              <ListboxItem value={item().id} label={stashSnippet(item()) || "(empty)"} class={cn(menuItemClass, "group/stash-row pe-1")}>
                <Icon name="file-text" class="size-4 text-secondary" />
                <span class="min-w-0 flex-1 truncate">{stashSnippet(item()) || "(empty)"}</span>
                <span class="shrink-0 text-footnote font-normal text-muted tabular-nums">{relativeStashTime(item().createdAt)}</span>
                <Pressable
                  tabindex="-1"
                  aria-label="Delete stashed prompt"
                  class={cn(buttonClass("ghost-muted", "icon-xs"), "shrink-0 opacity-70 hover:opacity-100")}
                  onPointerDown={(event: PointerEvent) => event.stopPropagation()}
                  onClick={(event: MouseEvent) => {
                    event.stopPropagation()
                    props.onDelete(item())
                  }}
                >
                  <Icon name="x" class="size-3.5" />
                </Pressable>
              </ListboxItem>
            )}
          </For>
        </Listbox>
      </P.PopoverContent>
    </Popover>
  )
}
