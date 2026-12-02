import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import type { PromptStashEntry } from "@tock/client/chat/promptStash"
import { stashSnippet } from "@tock/client/chat/promptStash"
import { Icon } from "~/components/ui/icon"
import { IconButton, Pressable } from "~/components/ui/button"
import { cn } from "~/lib/utils"
import {
  ComposerBannerActions,
  ComposerBannerContent,
  ComposerBannerCount,
  ComposerBannerIcon,
  ComposerBannerRoot,
  ComposerBannerRow,
} from "./composer-banner"

export function ComposerStashBadge(props: {
  count: number
  menuOpen: boolean
  pulseKey: number
  onToggleMenu: () => void
}) {
  return (
    <Show when={props.count > 0}>
      <ComposerBannerRoot density="comfortable" width="content" class="ml-auto rounded-t-xl rounded-b-none border-b-0">
        <Pressable
          data-prompt-stash-badge="true"
          aria-label={`Stashed prompts: ${props.count}. Open stash.`}
          aria-expanded={props.menuOpen ? "true" : "false"}
          class={cn(
            "w-full rounded-[inherit] transition-colors duration-200",
            props.menuOpen ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            props.pulseKey > 0 && (props.pulseKey % 2 === 0 ? "animate-stash-pulse-row-alt" : "animate-stash-pulse-row"),
          )}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => props.onToggleMenu()}
        >
          <ComposerBannerRow>
            <ComposerBannerIcon>
              <Icon name="bookmark-simple" class="size-3.5" />
            </ComposerBannerIcon>
            <ComposerBannerContent>Stash</ComposerBannerContent>
            <ComposerBannerActions>
              <ComposerBannerCount
                class={cn(
                  "text-muted-foreground",
                  props.pulseKey > 0 && "animate-stash-pulse-count",
                )}
              >
                {props.count}
              </ComposerBannerCount>
            </ComposerBannerActions>
          </ComposerBannerRow>
        </Pressable>
      </ComposerBannerRoot>
    </Show>
  )
}

export function ComposerStashMenu(props: {
  entries: readonly PromptStashEntry[]
  onRestore: (entry: PromptStashEntry) => void
  onDelete: (entry: PromptStashEntry) => void
  onClose: () => void
}) {
  const [highlightedId, setHighlightedId] = createSignal<string | null>(props.entries[0]?.id ?? null)
  let drawer: HTMLDivElement | undefined

  const activeEntry = () => props.entries.find((e) => e.id === highlightedId()) ?? props.entries[0]

  createEffect(
    () => props.entries.length,
    (count) => {
      if (count === 0) props.onClose()
    },
  )

  const onPointerDown = (event: PointerEvent) => {
    if (drawer && event.composedPath().includes(drawer)) return
    if (event.target instanceof Element && event.target.closest('[data-prompt-stash-badge="true"]')) return
    props.onClose()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return
    if (event.key === "Escape") {
      event.preventDefault()
      props.onClose()
      return
    }
    const list = props.entries
    if (list.length === 0) return
    const current = activeEntry()
    const idx = current ? list.findIndex((e) => e.id === current.id) : 0
    if (event.key === "ArrowDown") {
      event.preventDefault()
      setHighlightedId(list[(idx + 1) % list.length]!.id)
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      setHighlightedId(list[(idx - 1 + list.length) % list.length]!.id)
    } else if (event.key === "Enter" && current) {
      event.preventDefault()
      props.onRestore(current)
    }
  }

  window.addEventListener("pointerdown", onPointerDown, true)
  window.addEventListener("keydown", onKeyDown, true)
  onCleanup(() => {
    window.removeEventListener("pointerdown", onPointerDown, true)
    window.removeEventListener("keydown", onKeyDown, true)
  })

  return (
    <div
      ref={(el) => (drawer = el)}
      role="listbox"
      aria-label="Stashed prompts"
      data-prompt-stash-menu="true"
      class="mb-1.5 flex max-h-60 flex-col overflow-y-auto rounded-2xl border border-border/80 bg-popover p-1.5 shadow-lg"
    >
      <div class="flex items-center justify-between px-2 py-1 text-2xs font-medium text-muted-foreground">
        <span>Stashed prompts</span>
        <span>Enter to restore · Esc to close</span>
      </div>
      <For each={props.entries} keyed={(entry) => entry.id}>
        {(entry) => (
          <div
            role="option"
            aria-selected={activeEntry()?.id === entry().id ? "true" : "false"}
            data-highlighted={activeEntry()?.id === entry().id ? "" : undefined}
            class="group/stash-row flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-accent/60 data-[highlighted]:bg-accent"
            onPointerEnter={() => setHighlightedId(entry().id)}
          >
            <Pressable class="min-w-0 flex-1 truncate text-left" onClick={() => props.onRestore(entry())}>
              {stashSnippet(entry())}
            </Pressable>
            <IconButton label="Delete stashed prompt" size="icon-xs" variant="ghost-muted" onClick={() => props.onDelete(entry())}>
              <Icon name="x" />
            </IconButton>
          </div>
        )}
      </For>
    </div>
  )
}
