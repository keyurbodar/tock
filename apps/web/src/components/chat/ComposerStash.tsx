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

function relativeStashTime(createdAt: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(createdAt)) / 1000))
  if (Number.isNaN(diffSec) || diffSec < 60) return "just now"
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

export function ComposerStashBadge(props: {
  count: number
  menuOpen: boolean
  pulseKey: number
  onToggleMenu: () => void
}) {
  return (
    <Show when={props.count > 0}>
      <ComposerBannerRoot density="comfortable" width="content" class="ml-auto">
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
    } else if (event.key === "Enter" && !event.shiftKey) {
      if (current) {
        event.preventDefault()
        props.onRestore(current)
      }
    }
  }

  window.addEventListener("pointerdown", onPointerDown, true)
  window.addEventListener("keydown", onKeyDown, true)
  onCleanup(() => {
    window.removeEventListener("pointerdown", onPointerDown, true)
    window.removeEventListener("keydown", onKeyDown, true)
  })

  return (
    <div ref={drawer} data-prompt-stash-menu="true" class="w-full">
      <ComposerBannerRoot density="comfortable" width="fill">
        <Pressable
          data-prompt-stash-badge="true"
          aria-label={`Stashed prompts: ${props.entries.length}. Close stash.`}
          aria-expanded="true"
          class="w-full rounded-[inherit] text-muted-foreground transition-colors hover:text-foreground"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => props.onClose()}
        >
          <ComposerBannerRow>
            <ComposerBannerIcon>
              <Icon name="bookmark-simple" class="size-3.5" />
            </ComposerBannerIcon>
            <ComposerBannerContent>Stash</ComposerBannerContent>
            <ComposerBannerActions>
              <ComposerBannerCount class="text-muted-foreground">{props.entries.length}</ComposerBannerCount>
              <Icon name="caret-down" class="size-3.5 text-muted-foreground" />
            </ComposerBannerActions>
          </ComposerBannerRow>
        </Pressable>
        <div role="listbox" aria-label="Stashed prompts" class="flex max-h-56 flex-col gap-0.5 overflow-y-auto [scrollbar-width:thin] px-1.5 pb-1.5">
          <For each={props.entries} keyed={(entry) => entry.id}>
            {(entry) => {
              const isHighlighted = () => activeEntry()?.id === entry().id
              return (
                <div
                  role="option"
                  aria-selected={isHighlighted() ? "true" : "false"}
                  class={cn(
                    "group/stash-row flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors",
                    isHighlighted() ? "bg-accent text-foreground" : "text-foreground/85 hover:bg-accent/70",
                  )}
                  onPointerEnter={() => setHighlightedId(entry().id)}
                >
                  <Icon name="file-text" class="size-3.5 shrink-0 text-muted-foreground" />
                  <Pressable
                    class="min-w-0 flex-1 truncate text-left"
                    onClick={() => props.onRestore(entry())}
                  >
                    {stashSnippet(entry()) || "(empty)"}
                  </Pressable>
                  <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {relativeStashTime(entry().createdAt)}
                  </span>
                  <IconButton
                    size="icon-xs"
                    variant="ghost-muted"
                    label="Delete stashed prompt"
                    class="shrink-0 opacity-70 hover:opacity-100"
                    onClick={(event: MouseEvent) => {
                      event.stopPropagation()
                      props.onDelete(entry())
                    }}
                  >
                    <Icon name="x" class="size-3.5" />
                  </IconButton>
                </div>
              )
            }}
          </For>
        </div>
      </ComposerBannerRoot>
    </div>
  )
}
