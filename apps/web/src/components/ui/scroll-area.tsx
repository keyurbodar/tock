import type { JSX } from "@solidjs/web"
import { omit, Show } from "solid-js"
import * as S from "@ui-sdk/solid/scroll-area"
import { cn } from "~/lib/utils"

/**
 * Scroll areas, t3code's (t3code:apps/web/src/components/ui/scroll-area.tsx @f0a25747): native scrolling in a viewport
 * with an optional edge fade (a mask sized by how far content overflows each edge), and overlay scrollbars drawn as the
 * native ones are (index.css): an 8px track around a 4px pill in the scrollbar tokens. ui-sdk ScrollArea measures the
 * overflow, drives the thumbs and says when each scrollbar shows (data-visible, by `type`).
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

type DataAttributes = { [data: `data-${string}`]: string | undefined }

export function ScrollArea(
  own: {
    class?: string
    style?: JSX.CSSProperties
    /** When the scrollbars show: whenever the content overflows (the default), always, while hovered or scrolling, or only while scrolling. */
    type?: "auto" | "always" | "hover" | "scroll"
    rootRef?: (el: HTMLDivElement) => void
    /** Attributes and handlers for the root, which holds the viewport and the scrollbars: state the scrollbars style against (data-following), or listeners that must hear a thumb drag. */
    rootProps?: JSX.HTMLAttributes<HTMLDivElement> & DataAttributes
    viewportClass?: string
    viewportRef?: (el: HTMLDivElement) => void
    /** Attributes and handlers for the scrolling element itself (data hooks, inert, scroll and pointer listeners). */
    viewportProps?: JSX.HTMLAttributes<HTMLDivElement> & DataAttributes
    scrollFade?: boolean
    scrollFadePadding?: boolean
    hideScrollbars?: boolean
    verticalScrollbarClass?: string
    chainVerticalScroll?: boolean
    /** One element. It fills the viewport's height at the least, so its own min-h-full resolves. */
    children: JSX.Element
  },
) {
  return (
    <S.ScrollArea
      {...(omit(own.rootProps ?? {}, "class", "style") as object)}
      ref={own.rootRef}
      type={own.type ?? "auto"}
      style={own.style}
      class={cn("relative size-full min-h-0 overflow-hidden rounded-[inherit]", own.class)}
    >
      <S.ScrollAreaViewport
        {...(own.viewportProps as object)}
        ref={own.viewportRef}
        data-slot="scroll-area-viewport"
        data-no-scrollbar=""
        class={
          "h-full max-h-[inherit] overflow-auto overscroll-contain rounded-[inherit] outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface data-overflow-x:overscroll-x-contain " +
          hidden +
          (own.chainVerticalScroll ? " overscroll-y-auto" : "") +
          (own.scrollFade ? " " + fade + (own.scrollFadePadding === false ? " has-focus-visible:mask-none" : " scroll-p-[var(--fade-size)]") : "") +
          (own.viewportClass ? " " + own.viewportClass : "")
        }
      >
        <S.ScrollAreaContent class="grid min-h-full grid-cols-[minmax(0,1fr)]">{own.children}</S.ScrollAreaContent>
      </S.ScrollAreaViewport>
      <Show when={!own.hideScrollbars}>
        <ScrollBar orientation="vertical" class={own.verticalScrollbarClass} />
        <ScrollBar orientation="horizontal" />
        <S.ScrollAreaCorner />
      </Show>
    </S.ScrollArea>
  )
}

function ScrollBar(props: { orientation: "vertical" | "horizontal"; class?: string }) {
  return (
    <S.ScrollAreaScrollbar
      orientation={props.orientation}
      data-slot="scroll-area-scrollbar"
      class={cn(
        "z-1 opacity-0 transition-opacity duration-snap data-visible:opacity-100 data-[orientation=vertical]:my-1 data-[orientation=vertical]:w-(--scrollbar-size) data-[orientation=vertical]:px-0.5 data-[orientation=horizontal]:mx-1 data-[orientation=horizontal]:h-(--scrollbar-size) data-[orientation=horizontal]:py-0.5 in-data-following:opacity-0 in-data-following:transition-none [[data-following]~&]:opacity-0 [[data-following]~&]:transition-none",
        props.class,
      )}
    >
      <S.ScrollAreaThumb
        data-slot="scroll-area-thumb"
        class="rounded-full bg-[var(--cds-scrollbar-thumb)] transition-colors duration-fast in-data-hovering:bg-[var(--cds-scrollbar-thumb-hover)] hover:bg-[var(--cds-scrollbar-thumb-active)] data-dragging:bg-[var(--cds-scrollbar-thumb-active)] data-[orientation=vertical]:w-full data-[orientation=horizontal]:h-full"
      />
    </S.ScrollAreaScrollbar>
  )
}
