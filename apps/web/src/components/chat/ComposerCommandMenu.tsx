import { createEffect, createSignal, For, Show } from "solid-js"
import { cn } from "~/lib/utils"
import { Icon } from "~/components/ui/icon"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip"
import { ComposerBannerSurface } from "./composer-banner"
import { SuggestList, SuggestOption } from "~/components/ui/suggest"
import { LeadOnly, type View } from "~/chat/mention"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerCommandMenu.tsx: the drawer the composer's @, # and / menus
 * open (Surface with the drawer flag), its rows (icon, label, description, the highlighted row scrolled into view, a
 * description tooltip only when it is cut off) and its empty state. t3code's items come from its draft store, file
 * search and provider skills; Tock's own suggestions fill the same fields, and `mention` is the kind Tock has that
 * t3code does not (a helper, an app; a channel is t3code's thread).
 */
export type ComposerCommandKind = "path" | "thread" | "slash-command" | "mention"

export interface ComposerCommandItem {
  readonly id: string
  readonly kind: ComposerCommandKind
  readonly label: string
  readonly description: string
  /** The heading this row sits under, when Tock's suggestions group (helpers, files, apps). */
  readonly group?: string
  /** A path row's file name, drawn with Pierre's icon (t3code's PierreEntryIcon). */
  readonly path?: string
  /** A mention's chip lead (Tock's own kinds: a helper, an app). */
  readonly view?: View
  readonly run: () => void
}

/** t3code:ComposerCommandMenu.tsx:329-332 (composerSuggestionOptionId). */
export function composerSuggestionOptionId(listId: string, itemId: string): string {
  // JSON escapes lone UTF-16 surrogates before URI encoding without losing identity.
  return `${listId}-${encodeURIComponent(JSON.stringify(itemId))}`
}

export type ComposerTriggerKind = "path" | "thread" | "slash-command" | "skill" | null

export function ComposerCommandMenu(props: {
  readonly listId: string
  readonly items: ReadonlyArray<ComposerCommandItem>
  readonly triggerKind: ComposerTriggerKind
  readonly label: string
  readonly activeItemId: string | null
  readonly onHighlightedItemChange: (itemId: string | null) => void
  readonly onSelect: (item: ComposerCommandItem) => void
}) {
  let lastScrollTop: number | null = null
  const [descriptionDismissed, setDescriptionDismissed] = createSignal(false)

  return (
    <ComposerBannerSurface
      class="flex min-h-0 w-full flex-col overflow-hidden pb-(--chat-composer-attachment-overlap)"
      data-composer-command-drawer="true"
    >
      <Show
        when={props.items.length > 0}
        fallback={
          <div class="px-5 pt-3.5 pb-7">
            <p class="text-secondary text-caption">
              {props.triggerKind === "skill" || props.triggerKind === "slash-command"
                ? "No matching command."
                : props.triggerKind === "path"
                  ? "No matching files or folders."
                  : "No matching command."}
            </p>
          </div>
        }
      >
        <SuggestList
          ref={(el) => (el.id = props.listId)}
          label={props.label}
          kind={props.triggerKind === "slash-command" || props.triggerKind === "skill" ? "command" : "mention"}
          class="min-h-0 scroll-pb-6 overflow-x-hidden overflow-y-auto overscroll-y-contain [scrollbar-gutter:stable] px-2 py-2"
          onScroll={(event) => {
            // Keeping the highlighted row in view must not close the tooltip it just opened.
            if (event.currentTarget.scrollTop === lastScrollTop) return
            setDescriptionDismissed(true)
          }}
        >
          <For each={props.items}>
            {(item, index) => (
              <>
                <Show when={item.group !== undefined && item.group !== props.items[index() - 1]?.group}>
                  <div role="group" aria-label={item.group} data-slot="command-group-label" class="px-2 py-1.5 font-medium text-secondary text-caption">
                    {item.group}
                  </div>
                </Show>
                <ComposerCommandMenuItem
                  item={item}
                  listId={props.listId}
                  isActive={props.activeItemId === item.id}
                  descriptionDismissed={descriptionDismissed()}
                  onScrolled={(top) => (lastScrollTop = top)}
                  onHighlight={props.onHighlightedItemChange}
                  onSelect={props.onSelect}
                />
              </>
            )}
          </For>
        </SuggestList>
      </Show>
    </ComposerBannerSurface>
  )
}

/** t3code:ComposerCommandMenu.tsx:215-327 (ComposerCommandMenuItem). */
function ComposerCommandMenuItem(props: {
  item: ComposerCommandItem
  listId: string
  isActive: boolean
  descriptionDismissed: boolean
  onScrolled: (scrollTop: number | null) => void
  onHighlight: (itemId: string | null) => void
  onSelect: (item: ComposerCommandItem) => void
}) {
  let optionEl!: HTMLDivElement
  let descriptionEl!: HTMLSpanElement
  const [truncated, setTruncated] = createSignal(false)

  createEffect(
    () => props.isActive,
    (isActive) => {
      if (!isActive) return
      optionEl.scrollIntoView({ block: "nearest" })
      props.onScrolled(optionEl.closest<HTMLElement>("[role=listbox]")?.scrollTop ?? null)
    },
  )
  // t3code:ComposerCommandMenu.tsx:232-240: measures the rendered description so only cut-off text gets a tooltip.
  createEffect(
    () => props.isActive,
    (isActive) => {
      if (!isActive) return
      queueMicrotask(() => setTruncated(descriptionEl.scrollWidth > descriptionEl.clientWidth))
    },
  )

  return (
    <SuggestOption
      ref={(el) => (optionEl = el)}
      id={composerSuggestionOptionId(props.listId, props.item.id)}
      data-composer-item-id={props.item.id}
      active={props.isActive}
      onHover={() => {
        if (!props.isActive) props.onHighlight(props.item.id)
      }}
      onPick={() => props.onSelect(props.item)}
      class={cn(
        "flex min-h-8 cursor-default select-none items-center gap-2 rounded-lg px-2 py-1.5 text-base outline-none sm:min-h-7 sm:text-body [&_svg:not([class*='text-'])]:text-secondary",
        "data-highlighted:bg-fill-ghost-hover data-highlighted:text-primary",
      )}
    >
      <Show when={!props.item.view && props.item.path}>{(path) => <PierreEntryIcon pathValue={path()} kind="file" />}</Show>
      <Show when={props.item.view}>
        {(view) => (
          <span class="flex size-4 shrink-0 items-center justify-center text-secondary">
            <LeadOnly view={view()} />
          </span>
        )}
      </Show>
      <Show when={!props.item.view && props.item.kind === "thread"}>
        <Icon aria-hidden="true" class="size-4 shrink-0 text-secondary" name="hash" />
      </Show>
      <Show when={!props.item.view && props.item.kind === "slash-command"}>
        <Icon aria-hidden="true" class="size-4 shrink-0 text-secondary" name="command" />
      </Show>
      <span class="flex min-w-0 flex-1 items-center gap-2">
        <span class="min-w-0 max-w-[45%] shrink-0 truncate font-sans text-caption font-medium">{props.item.label}</span>
        <Tooltip open={props.isActive && truncated() && !props.descriptionDismissed}>
          <TooltipTrigger
            render={(trigger) => <span {...trigger} tabindex="-1" ref={(el) => (descriptionEl = el)} class="min-w-0 flex-1 truncate text-left text-secondary text-caption" />}
          >
            {props.item.description}
          </TooltipTrigger>
          <TooltipPopup>{props.item.description}</TooltipPopup>
        </Tooltip>
      </span>
    </SuggestOption>
  )
}
