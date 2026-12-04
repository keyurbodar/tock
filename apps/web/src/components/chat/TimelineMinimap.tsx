import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import type { TimelineMinimapItem } from "@tock/client/timeline/timelineMinimapItems"
import {
  resolveTimelineMinimapHeightStyle,
  resolveTimelineMinimapIndexFromPointer,
  resolveTimelineMinimapMarkCount,
  resolveTimelineMinimapMarkIndex,
  resolveTimelineMinimapNavigationInteractive,
  resolveTimelineMinimapTopPercent,
  TIMELINE_MINIMAP_MIN_ITEMS,
} from "@tock/client/timeline/MessagesTimeline.logic"
import { IconButton } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { cn } from "~/lib/utils"

/**
 * t3code's timeline minimap (t3code:apps/web/src/components/chat/TimelineMinimap.tsx @f0a25747) in Solid: one strip per turn
 * in the gutter, a preview of the turn under the pointer, Previous and Next turn, keyboard (arrows, Home, End, Enter, Space)
 * and wheel forwarding to the timeline. Structure and class strings are t3code's; the chevrons are Tock's icons.
 */

// A release outside the window can skip `mouseup`, so the next button-free `mousemove` also counts.
function onMouseButtonsReleased(onRelease: () => void): () => void {
  const check = (event: MouseEvent) => {
    if (event.buttons !== 0) return
    stop()
    onRelease()
  }
  const stop = () => {
    window.removeEventListener("mouseup", check)
    window.removeEventListener("mousemove", check)
  }
  window.addEventListener("mouseup", check)
  window.addEventListener("mousemove", check)
  return stop
}

export function TimelineMinimap(props: {
  hasPersistentGutter: boolean
  hitStrip: { left: number; width: number }
  currentIndex: number | null
  atEnd: boolean
  items: ReadonlyArray<TimelineMinimapItem>
  stripMap: Map<string, HTMLSpanElement>
  onStripsReady?: () => void
  preview: (item: TimelineMinimapItem | null) => TimelineMinimapItem | null
  onWheel: (event: WheelEvent) => void
  onSelect: (item: TimelineMinimapItem) => void
}) {
  const [activeIndex, setActiveIndex] = createSignal<number | null>(null)
  const [railHeight, setRailHeight] = createSignal(0)
  const [passThrough, setPassThrough] = createSignal(false)
  let pressedOnStrip = false
  let wheelTarget: HTMLDivElement | undefined
  let rail: HTMLDivElement | undefined
  onSettled(() => {
    const target = wheelTarget
    const node = rail
    if (!target || !node) return
    const wheel = (event: WheelEvent) => props.onWheel(event)
    target.addEventListener("wheel", wheel, { passive: false })
    setRailHeight(node.getBoundingClientRect().height)
    const observer = new ResizeObserver(([entry]) => entry && setRailHeight(entry.contentRect.height))
    observer.observe(node)
    return () => {
      target.removeEventListener("wheel", wheel)
      observer.disconnect()
    }
  })
  const resolvedActiveIndex = () => {
    const index = activeIndex()
    return index !== null && index < props.items.length ? index : null
  }
  const activeItem = createMemo(() => {
    const index = resolvedActiveIndex()
    return props.preview(index === null ? null : (props.items[index] ?? null))
  })
  const navigationInteractive = () => resolveTimelineMinimapNavigationInteractive(props.hitStrip.width) && !passThrough()
  const activeTopPercent = () => {
    const index = resolvedActiveIndex()
    return index === null ? 0 : resolveTimelineMinimapTopPercent(index, props.items.length)
  }
  const resolvedCurrentIndex = () => (props.currentIndex !== null && props.currentIndex >= 0 && props.currentIndex < props.items.length ? props.currentIndex : null)
  const previousItem = () => {
    const index = resolvedCurrentIndex()
    return index === null ? null : (props.items[index - 1] ?? null)
  }
  const nextItem = () => {
    const index = resolvedCurrentIndex()
    return index === null || props.atEnd ? null : (props.items[index + 1] ?? null)
  }
  // A rail too short for every item groups neighbours onto one strip; the pointer and keyboard still resolve single items.
  const markCount = () => resolveTimelineMinimapMarkCount(props.items.length, railHeight())
  const marks = createMemo(() => {
    const count = markCount()
    const grouped: TimelineMinimapItem[][] = Array.from({ length: count }, () => [])
    for (const [index, item] of props.items.entries()) grouped[resolveTimelineMinimapMarkIndex(index, props.items.length, count)]?.push(item)
    return grouped
  })
  const activeMarkIndex = () => {
    const index = resolvedActiveIndex()
    return index === null ? null : resolveTimelineMinimapMarkIndex(index, props.items.length, markCount())
  }
  const indexFromPointer = (event: MouseEvent & { currentTarget: HTMLElement }) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return resolveTimelineMinimapIndexFromPointer({ itemCount: props.items.length, railTop: rect.top, railHeight: rect.height, pointerY: event.clientY })
  }
  const moveActiveIndex = (delta: number) => setActiveIndex((current) => Math.max(0, Math.min(props.items.length - 1, (current ?? 0) + delta)))
  let stopRelease: (() => void) | undefined
  onCleanup(() => stopRelease?.())
  return (
    <Show when={props.items.length >= TIMELINE_MINIMAP_MIN_ITEMS}>
      <div
        class={cn(
          "group/minimap pointer-events-none absolute bottom-0 left-0 top-[calc(-1*var(--chat-header-height,0px))] z-40 w-18",
          props.hasPersistentGutter ? "opacity-100" : "hidden opacity-0 transition-opacity duration-(--speed-instant) ease-out-quint hover:opacity-100 hover:duration-(--speed-feedback) focus-within:opacity-100 focus-within:duration-(--speed-feedback) [@media(pointer:fine)]:block",
        )}
        data-testid="timeline-minimap"
        data-persistent-gutter={props.hasPersistentGutter ? "true" : "false"}
        ref={(el: HTMLDivElement) => (wheelTarget = el)}
      >
        <div class="relative h-full w-full select-none">
          <div
            class={cn("absolute top-1/2 -translate-y-1/2", props.hitStrip.width > 0 && !passThrough() ? "pointer-events-auto" : "pointer-events-none")}
            ref={(el: HTMLDivElement) => (rail = el)}
            onMouseDown={() => {
              if (pressedOnStrip) return
              pressedOnStrip = true
              stopRelease = onMouseButtonsReleased(() => (pressedOnStrip = false))
            }}
            onMouseMove={(event) => {
              if (event.buttons === 0 || pressedOnStrip || passThrough()) return
              setPassThrough(true)
              stopRelease = onMouseButtonsReleased(() => setPassThrough(false))
            }}
            style={{ height: resolveTimelineMinimapHeightStyle(props.items.length), left: props.hitStrip.left + "px", width: props.hitStrip.width + "px" }}
          >
            <TimelineMinimapNavigationButton direction="previous" disabled={previousItem() === null} interactive={navigationInteractive()} onClick={() => previousItem() && props.onSelect(previousItem()!)} />
            <button
              aria-label={`Jump to message: ${activeItem()?.userText ?? "User message"}`}
              class="absolute inset-y-0 left-0 w-full cursor-pointer bg-transparent before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
              onBlur={() => setActiveIndex(null)}
              onClick={(event) => {
                const index = indexFromPointer(event)
                const selected = index === null ? null : (props.items[index] ?? null)
                if (selected) props.onSelect(selected)
                event.currentTarget.blur()
              }}
              onFocus={() => setActiveIndex((current) => current ?? resolvedCurrentIndex() ?? 0)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault()
                  moveActiveIndex(1)
                } else if (event.key === "ArrowUp") {
                  event.preventDefault()
                  moveActiveIndex(-1)
                } else if (event.key === "Home") {
                  event.preventDefault()
                  setActiveIndex(0)
                } else if (event.key === "End") {
                  event.preventDefault()
                  setActiveIndex(props.items.length - 1)
                } else if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault()
                  const active = activeItem()
                  if (active) props.onSelect(active)
                }
              }}
              onMouseLeave={() => setActiveIndex(null)}
              onMouseMove={(event) => {
                if (event.buttons !== 0 && !pressedOnStrip) return
                setActiveIndex(indexFromPointer(event))
              }}
              onMouseDown={(event) => event.preventDefault()}
              type="button"
            >
              <For each={marks()} keyed={false}>
                {(markItems, index) => {
                  let strip: HTMLSpanElement | undefined
                  const syncStrip = (node: HTMLSpanElement | undefined, items: ReadonlyArray<TimelineMinimapItem>) => {
                    if (!node) return
                    for (const item of items) props.stripMap.set(item.id, node)
                    props.onStripsReady?.()
                  }
                  createEffect(markItems, (items) => {
                    syncStrip(strip, items)
                    return () => {
                      const node = strip
                      if (!node) return
                      for (const item of items) if (props.stripMap.get(item.id) === node) props.stripMap.delete(item.id)
                    }
                  })
                  const distance = () => {
                    const active = activeMarkIndex()
                    return active === null ? null : Math.abs(index - active)
                  }
                  return (
                    // Compositor-friendly on purpose: in-view state and the hover fisheye animate constantly, so the strip
                    // animates only transform and opacity.
                    <span
                      aria-hidden="true"
                      class={cn(
                        "pointer-events-none absolute left-0 h-0.5 w-6 origin-left -translate-y-1/2 rounded-rounded transition-transform duration-(--speed-feedback) after:absolute after:inset-0 after:rounded-rounded after:bg-fg-muted after:opacity-0 data-[in-view=true]:after:opacity-100",
                        distance() === 0 ? "bg-fg-faint" : "bg-wash-strong",
                        distance() === 0 ? "scale-x-100" : distance() === 1 ? "scale-x-[0.667]" : distance() === 2 ? "scale-x-[0.417]" : "scale-x-[0.333]",
                      )}
                      data-in-view="false"
                      data-minimap-strip=""
                      ref={(node: HTMLSpanElement) => {
                        strip = node
                        syncStrip(node, markItems())
                      }}
                      style={{ top: `${resolveTimelineMinimapTopPercent(index, markCount())}%` }}
                    />
                  )
                }}
              </For>
              <Show when={activeItem()}>
                {(active) => (
                  // Display-only: it overlaps the message column, and the strip keeps tracking beneath it.
                  <span class="pointer-events-none absolute left-8 w-80 -translate-y-1/2" style={{ top: `${activeTopPercent()}%` }}>
                    <span class="block rounded-12 bg-surface-raised p-3 text-left text-fg shadow-high">
                      <span class="block max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium leading-5">{active().userText ?? "User message"}</span>
                      <Show when={active().assistantText}>
                        {(text) => (
                          <span class="mt-1 max-h-[3.75rem] overflow-hidden text-fg-muted text-sm leading-5" style={{ display: "-webkit-box", "-webkit-box-orient": "vertical", "-webkit-line-clamp": "3" }}>
                            {text()}
                          </span>
                        )}
                      </Show>
                    </span>
                  </span>
                )}
              </Show>
            </button>
            <TimelineMinimapNavigationButton direction="next" disabled={nextItem() === null} interactive={navigationInteractive()} onClick={() => nextItem() && props.onSelect(nextItem()!)} />
          </div>
        </div>
      </div>
    </Show>
  )
}

function TimelineMinimapNavigationButton(props: { direction: "previous" | "next"; disabled: boolean; interactive: boolean; onClick: () => void }) {
  const previous = () => props.direction === "previous"
  return (
    <span
      class={cn(
        "absolute left-1 z-10 inline-flex -translate-x-1/2 opacity-0 transition-opacity duration-(--speed-instant) ease-out-quint hover:opacity-100 hover:duration-(--speed-feedback) focus-within:opacity-100 focus-within:duration-(--speed-feedback)",
        props.interactive ? "pointer-events-auto" : "pointer-events-none",
        previous() ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
      )}
    >
      <IconButton label={previous() ? "Previous turn" : "Next turn"} side={previous() ? "top" : "bottom"} disabled={props.disabled} onClick={() => props.onClick()} size="icon-micro" variant="ghost-muted">
        <Icon name={previous() ? "caret-up" : "caret-down"} class="size-4 text-fg-soft" />
      </IconButton>
    </span>
  )
}
