import type { JSX } from "@solidjs/web"
import { Show } from "solid-js"
import * as S from "@ui-sdk/solid/scroll-area"
import { cn } from "~/lib/utils"

/**
 * Scroll areas, t3code's (t3code:apps/web/src/components/ui/scroll-area.tsx @f0a25747): native scrolling in a viewport
 * with an optional edge fade (a mask sized by how far content overflows each edge), and 6px overlay thumbs that show
 * while you hover or scroll. ui-sdk ScrollArea measures the overflow and drives the thumbs.
 */
// ui-sdk registers the overflow variables on the root as non-inherited; the viewport takes them with inherit, as its docs say.
const fade =
  "[--scroll-area-overflow-y-start:inherit] [--scroll-area-overflow-y-end:inherit] [--scroll-area-overflow-x-start:inherit] [--scroll-area-overflow-x-end:inherit] mask-t-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-start)))] mask-b-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-y-end)))] mask-l-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-start)))] mask-r-from-[calc(100%-min(var(--fade-size),var(--scroll-area-overflow-x-end)))] focus-visible:mask-none [--fade-size:1.5rem]"
const hidden = "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"

/** t3code:apps/web/src/components/ui/scroll-area.tsx:5-20 @f0a25747; a virtualizer owns its scroller, so it sets the mask itself. */
export function getVirtualizedScrollFadeClassName({ top, bottom }: { top: boolean; bottom: boolean }) {
  if (!top && !bottom) return undefined

  return cn(
    "virtualized-scroll-fade [--fade-size:1.5rem]",
    top &&
      bottom &&
      "[--virtualized-scroll-fade-mask:linear-gradient(to_bottom,transparent,black_var(--fade-size),black_calc(100%-var(--fade-size)),transparent)]",
    top &&
      !bottom &&
      "[--virtualized-scroll-fade-mask:linear-gradient(to_bottom,transparent,black_var(--fade-size))]",
    !top &&
      bottom &&
      "[--virtualized-scroll-fade-mask:linear-gradient(to_bottom,black_calc(100%-var(--fade-size)),transparent)]",
  )
}

export function ScrollArea(
  own: {
    class?: string
    style?: JSX.CSSProperties
    viewportClass?: string
    viewportRef?: (el: HTMLDivElement) => void
    /** Attributes and handlers for the scrolling element itself (data hooks, inert, scroll and pointer listeners). */
    viewportProps?: JSX.HTMLAttributes<HTMLDivElement> & { [data: `data-${string}`]: string | undefined }
    scrollFade?: boolean
    scrollFadePadding?: boolean
    hideScrollbars?: boolean
    verticalScrollbarClass?: string
    chainVerticalScroll?: boolean
    children: JSX.Element
  },
) {
  return (
    <S.ScrollArea style={own.style} class={"relative size-full min-h-0 overflow-hidden rounded-[inherit]" + (own.class ? " " + own.class : "")}>
      <S.ScrollAreaViewport
        {...(own.viewportProps as object)}
        ref={own.viewportRef}
        data-slot="scroll-area-viewport"
        data-no-scrollbar=""
        class={
          "h-full max-h-[inherit] overflow-auto overscroll-contain rounded-[inherit] outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus focus-visible:ring-offset-1 focus-visible:ring-offset-surface data-has-overflow-x:overscroll-x-contain " +
          hidden +
          (own.chainVerticalScroll ? " overscroll-y-auto" : "") +
          (own.scrollFade ? " " + fade + (own.scrollFadePadding === false ? " has-focus-visible:mask-none" : " scroll-p-[var(--fade-size)]") : "") +
          (own.viewportClass ? " " + own.viewportClass : "")
        }
      >
        {own.children}
      </S.ScrollAreaViewport>
      <Show when={!own.hideScrollbars}>
        <ScrollBar orientation="vertical" class={own.verticalScrollbarClass} />
        <ScrollBar orientation="horizontal" />
      </Show>
    </S.ScrollArea>
  )
}

export function ScrollBar(props: { orientation: "vertical" | "horizontal"; class?: string }) {
  return (
    <S.ScrollAreaScrollbar
      orientation={props.orientation}
      data-slot="scroll-area-scrollbar"
      class={cn("flex opacity-0 transition-opacity delay-(--speed-feedback) data-[orientation=horizontal]:mx-1 data-[orientation=horizontal]:mb-px data-[orientation=horizontal]:h-1.5 data-[orientation=vertical]:my-1 data-[orientation=vertical]:mr-px data-[orientation=vertical]:w-1.5 data-[orientation=horizontal]:flex-col data-hovering:opacity-100 data-scrolling:opacity-100 data-hovering:delay-(--speed-instant) data-scrolling:delay-(--speed-instant) data-hovering:duration-(--speed-feedback) data-scrolling:duration-(--speed-feedback) in-data-following:opacity-0 in-data-following:transition-none", props.class)}
    >
      <S.ScrollAreaThumb data-slot="scroll-area-thumb" class="relative flex-1 rounded-rounded bg-[var(--app-scrollbar-thumb,var(--color-scrollbarBg))] transition-colors hover:bg-[var(--app-scrollbar-thumb-hover,var(--color-scrollbarBgHover))]" />
    </S.ScrollAreaScrollbar>
  )
}
