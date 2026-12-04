import type { JSX } from "@solidjs/web"
import { cn } from "~/lib/utils"
import { ScrollArea } from "~/components/ui/scroll-area"
import { buttonClass } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerBanner.tsx (Surface, Attachment, Column, Root, Row, Icon,
 * Content, Separator, Actions, Children, Scroll, Count, Body, Dot, Dismiss), class strings verbatim. Tock ships
 * t3code's default theme only, so the `[html[data-theme-id]_&]` alternates are left out, and Solid has no `useRender`
 * render prop, so every part is the div or span t3code renders by default.
 */
export type ComposerBannerVariant = "default" | "error" | "info" | "success" | "warning"

const surfaceColors =
  "[--chat-composer-attached-surface:var(--color-composer)]"

/** t3code's tinted variants: the surface takes the tone's tint role; the outline t3code draws is dropped (no borders). */
const variantColors: Record<ComposerBannerVariant, string> = {
  default: "",
  error: "[--chat-composer-attached-surface:var(--color-danger-tint)]",
  info: "",
  success: "",
  warning: "[--chat-composer-attached-surface:var(--color-warning-tint)]",
}

/**
 * t3code:ComposerBanner.tsx:42-74 (Surface): an attached surface tucks its bottom under the card below it; a detached
 * one is a whole card of its own, for a notice that sits apart from the composer.
 */
export function ComposerBannerSurface(props: {
  variant?: ComposerBannerVariant
  detached?: boolean
  class?: string
  /** t3code passes these through to the same div: data-slot on Root, the drawer flag on the command menu. */
  slot?: string
  width?: string
  role?: "alert"
  children: JSX.Element
}) {
  const variant = () => props.variant ?? "default"
  const detached = () => props.detached ?? false
  // t3code spreads the rest of its props onto this div (the drawer flag, the stack flag); Solid passes data attributes by hand.
  const data = () => Object.fromEntries(Object.entries(props).filter(([key]) => key.startsWith("data-")))
  return (
    <div
      {...data()}
      data-composer-banner-surface={detached() ? "detached" : "attached"}
      data-variant={variant()}
      data-slot={props.slot}
      data-composer-banner-width={props.width}
      class={cn(
        surfaceColors,
        "relative isolate bg-transparent shadow-none",
        variantColors[variant()],
        detached()
          ? "[--chat-composer-attachment-overlap:0px] before:rounded-16"
          : // Bleed the mask 1px past the seam to cover Chromium's fractional-pixel backdrop loss.
            "[--chat-composer-attachment-overlap:calc(1rem+1px)] before:rounded-t-16 before:mask-t-from-transparent before:mask-t-from-4 before:mask-t-to-scrim before:mask-t-to-4",
        // Only the bottom of a banner sits on the transcript's opaque band; the rest rises over the conversation, so it is glass.
        "[--glass-fill:var(--chat-composer-attached-surface)] before:pointer-events-none before:absolute before:inset-0 before:-z-1 before:glass",
        "before:shadow-composer dark:before:shadow-composer-dark",
        props.class,
      )}
    >
      {props.children}
    </div>
  )
}

/** t3code:ComposerBanner.tsx:76-90 (Attachment). */
export function ComposerBannerAttachment(props: { class?: string; children: JSX.Element }) {
  return (
    <div
      data-slot="composer-banner-attachment"
      class={cn(
        "mx-auto -mb-[calc(1rem+1px)] w-[calc(100%-2*var(--chat-composer-drawer-inset))]",
        // Only the banner touching the composer gets the dark seam shade; stacked ones would band.
        "[&:has(+[data-slot=composer-banner-attachment])]:[--chat-composer-attached-seam:transparent]",
        "[&+[data-slot=composer-banner-attachment]_[data-composer-banner-surface=attached]]:before:rounded-none [&+[data-slot=composer-banner-attachment]_[data-composer-banner-surface=attached]]:[--composer-banner-corner-top:var(--radius-8)]",
        props.class,
      )}
    >
      {props.children}
    </div>
  )
}

/** t3code:ComposerBanner.tsx:92-102 (Dock). */
export function ComposerBannerDock(props: { class?: string; children: JSX.Element }) {
  return (
    <ComposerBannerAttachment class={cn("flex items-end gap-1 not-has-data-[composer-banner-surface=attached]:hidden", props.class)}>
      {props.children}
    </ComposerBannerAttachment>
  )
}

/** t3code:ComposerBanner.tsx:104-115 (Column). */
export function ComposerBannerColumn(props: { class?: string; children: JSX.Element }) {
  return (
    <div
      class={cn(
        "flex min-w-0 flex-1 flex-col empty:hidden",
        "[&>[data-slot=composer-banner-attachment]]:w-full [&>[data-slot=composer-banner-attachment]:last-child]:mb-0",
        props.class,
      )}
    >
      {props.children}
    </div>
  )
}

/** t3code:ComposerBanner.tsx:117-152 (Root). */
export function ComposerBannerRoot(props: {
  variant?: ComposerBannerVariant
  detached?: boolean
  density?: "default" | "comfortable" | "spacious"
  width?: "fill" | "content"
  role?: "alert"
  class?: string
  children: JSX.Element
  [data: `data-${string}`]: string | undefined
}) {
  const density = () => props.density ?? "default"
  const width = () => props.width ?? "fill"
  return (
    <ComposerBannerSurface
      variant={props.variant}
      detached={props.detached}
      role={props.role}
      slot="composer-banner"
      width={width()}
      class={cn(
        "min-w-0 px-1 py-(--composer-banner-padding-block) transition-[opacity,translate] duration-(--speed-stream) ease-out-quint starting:translate-y-1 starting:opacity-0 after:block after:h-(--chat-composer-attachment-overlap) text-xs/4 [--composer-banner-corner-top:var(--radius-12)] [--composer-banner-icon-column:--spacing(7)] [--composer-banner-padding-block:--spacing(1)] sm:[--composer-banner-icon-column:--spacing(6)]",
        density() === "comfortable" && "[--composer-banner-padding-block:--spacing(1.25)]",
        density() === "spacious" && "px-3 [--composer-banner-padding-block:--spacing(3)]",
        width() === "content" ? "w-fit max-w-full flex-none" : "@container",
        // A corner button nests inside the banner's radius only when the padding
        // is tight; spacious padding already leaves the default radius concentric.
        // Joined cards have a square top, and only detached cards round the bottom.
        density() !== "spacious" &&
          "[&>[data-composer-banner-row]:first-child>[data-slot=composer-banner-actions]>[data-slot=button]:last-child]:rounded-se-(--composer-banner-corner-top) [&>[data-composer-banner-row]:first-child>[data-slot=composer-banner-actions]>:last-child>[data-slot=button]:last-of-type]:rounded-se-(--composer-banner-corner-top) [&>:first-child>[data-composer-banner-row]:first-child>[data-slot=composer-banner-actions]>[data-slot=button]:last-child]:rounded-se-(--composer-banner-corner-top) data-[composer-banner-surface=detached]:[&>[data-composer-banner-row]:only-child>[data-slot=composer-banner-actions]>[data-slot=button]:last-child]:rounded-ee-12 data-[composer-banner-surface=detached]:[&>[data-composer-banner-row]:only-child>[data-slot=composer-banner-actions]>:last-child>[data-slot=button]:last-of-type]:rounded-ee-12",
        props.class,
      )}
    >
      {props.children}
    </ComposerBannerSurface>
  )
}

/** t3code:ComposerBanner.tsx:154-180 (Row) class strings; a row rendered as a button (t3code's render prop) takes them too. */
export const composerBannerRowClass = (layout: "inline" | "wrap-actions" | "approval" = "inline", extra?: string) =>
  cn(
    "group/banner-row grid min-h-(--composer-banner-icon-column) w-full min-w-0 grid-cols-[var(--composer-banner-icon-column)_minmax(0,1fr)_auto] items-center gap-x-1 text-start",
    "not-has-[>[data-slot=composer-banner-actions]]:grid-cols-[var(--composer-banner-icon-column)_minmax(0,1fr)]",
    "[&:is(button)]:cursor-pointer [&:is(button)]:rounded-12 [&:is(button)]:hover:bg-wash [&:is(button)]:focus-visible:outline-2 [&:is(button)]:focus-visible:-outline-offset-2 [&:is(button)]:focus-visible:outline-focus",
    layout === "wrap-actions" &&
      "flex flex-wrap *:data-[slot=composer-banner-content]:max-w-[calc(100%-var(--composer-banner-icon-column)-var(--spacing))] *:data-[slot=composer-banner-content]:grow",
    layout === "approval" && "items-start gap-x-2 gap-y-3",
    extra,
  )

export function ComposerBannerRow(props: { layout?: "inline" | "wrap-actions" | "approval"; class?: string; children: JSX.Element }) {
  const layout = () => props.layout ?? "inline"
  return (
    <div
      data-composer-banner-row="true"
      data-composer-banner-layout={layout()}
      class={composerBannerRowClass(layout(), props.class)}
    >
      {props.children}
    </div>
  )
}

/** t3code:ComposerBanner.tsx:182-195 (Icon). */
export function ComposerBannerIcon(props: { class?: string; children: JSX.Element }) {
  return (
    <span
      aria-hidden="true"
      data-slot="composer-banner-icon"
      class={cn(
        "col-start-1 row-start-1 flex w-(--composer-banner-icon-column) min-w-0 flex-none items-center justify-center text-fg-muted [&>svg]:size-3",
        "group-data-[composer-banner-layout=approval]/banner-row:pt-0.5 group-data-[composer-banner-layout=approval]/banner-row:text-warning group-data-[composer-banner-layout=approval]/banner-row:[&>svg]:size-4",
        props.class,
      )}
    >
      {props.children}
    </span>
  )
}

/** t3code:ComposerBanner.tsx:197-211 (Content). */
export function ComposerBannerContent(props: { class?: string; children: JSX.Element }) {
  return (
    <span
      data-slot="composer-banner-content"
      class={cn(
        "col-start-2 row-start-1 flex min-w-0 items-center gap-1 *:data-[slot=composer-banner-separator]:mx-0",
        "@max-[560px]:group-data-[composer-banner-layout=approval]/banner-row:col-end-4",
        "group-not-has-[>[data-slot=composer-banner-icon]]/banner-row:col-[1/3] group-not-has-[>[data-slot=composer-banner-icon]]/banner-row:ps-2 sm:group-not-has-[>[data-slot=composer-banner-icon]]/banner-row:ps-1.5",
        "group-not-has-[>[data-slot=composer-banner-icon],>[data-slot=composer-banner-actions]]/banner-row:pe-2 sm:group-not-has-[>[data-slot=composer-banner-icon],>[data-slot=composer-banner-actions]]/banner-row:pe-1.5",
        props.class,
      )}
    >
      {props.children}
    </span>
  )
}

/** t3code:ComposerBanner.tsx:225-238 (Actions). */
export function ComposerBannerActions(props: { class?: string; children: JSX.Element }) {
  return (
    <span
      data-slot="composer-banner-actions"
      class={cn(
        "col-start-3 row-start-1 flex flex-wrap items-center justify-end gap-1",
        "group-data-[composer-banner-layout=approval]/banner-row:self-center group-data-[composer-banner-layout=approval]/banner-row:gap-1.5 @max-[560px]:group-data-[composer-banner-layout=approval]/banner-row:col-start-2 @max-[560px]:group-data-[composer-banner-layout=approval]/banner-row:col-end-4 @max-[560px]:group-data-[composer-banner-layout=approval]/banner-row:row-start-2",
        "group-data-[composer-banner-layout=wrap-actions]/banner-row:ms-auto",
        props.class,
      )}
    >
      {props.children}
    </span>
  )
}

/** t3code:ComposerBanner.tsx:265-275 (Count). */
export function ComposerBannerCount(props: { class?: string; children: JSX.Element }) {
  return (
    <span class={cn("inline-flex min-w-(--composer-banner-icon-column,1em) flex-none justify-center font-medium text-fg-muted tabular-nums", props.class)}>
      {props.children}
    </span>
  )
}

/**
 * t3code's NoticeCard (ComposerBannerStack.tsx:168-227) on ComposerBanner.Root (density comfortable), Row
 * (wrap-actions), Icon, Content and Actions. Tock's banners carry a short title and an optional description.
 */
export function ComposerNotice(props: { variant?: ComposerBannerVariant; icon: JSX.Element; title: JSX.Element; description?: JSX.Element; actions?: JSX.Element; class?: string }) {
  const variant = () => props.variant ?? "default"
  return (
    <ComposerBannerRoot variant={variant()} density="comfortable" class={props.class} role={variant() === "error" || variant() === "warning" ? "alert" : undefined} data-chat-composer-collapsed-controls="true">
      <ComposerBannerRow layout="wrap-actions">
        <ComposerBannerIcon class="h-(--composer-banner-icon-column) self-start">{props.icon}</ComposerBannerIcon>
        <ComposerBannerContent class="items-baseline whitespace-nowrap">
          <span class="min-w-0 truncate font-medium leading-7 sm:leading-6">{props.title}</span>
          {props.description ? <span class="w-0 min-w-0 grow truncate text-fg-muted @max-[400px]:sr-only">{props.description}</span> : null}
        </ComposerBannerContent>
        {props.actions ? <ComposerBannerActions class="min-w-14 sm:min-w-12">{props.actions}</ComposerBannerActions> : null}
      </ComposerBannerRow>
    </ComposerBannerRoot>
  )
}

/** t3code:ComposerBanner.tsx:213-223 (Separator). */
export function ComposerBannerSeparator() {
  return (
    <span aria-hidden="true" data-slot="composer-banner-separator" class="mx-1 inline-block flex-none text-fg-faint">
      ·
    </span>
  )
}

/** t3code:ComposerBanner.tsx:251-263 (Scroll): capped at min(24rem, 40dvh), with room for the bar once it overflows. */
export function ComposerBannerScroll(props: { class?: string; children: JSX.Element }) {
  return (
    <ScrollArea class={cn("h-auto max-h-[min(24rem,40dvh)]", props.class)}>
      <div class="[[data-has-overflow-y]>&]:pe-2">{props.children}</div>
    </ScrollArea>
  )
}

/** t3code:ComposerBanner.tsx:277-279 (Body). */
export function ComposerBannerBody(props: { class?: string; children: JSX.Element }) {
  return <div class={cn("min-w-0 ps-8 sm:ps-7", props.class)}>{props.children}</div>
}

/** t3code:ComposerBanner.tsx:287-299 (ToggleIcon): a ghost icon-button look, never focusable. */
export function ComposerBannerToggleIcon(props: { expanded: boolean }) {
  return (
    <span aria-hidden="true" tabindex={-1} class={buttonClass("ghost", "icon-xs", "pointer-events-none")}>
      <Icon name="caret-down" class={cn("size-3.5 transition-[rotate] duration-(--speed-feedback) ease-out-quint", !props.expanded && "rotate-180")} />
    </span>
  )
}

/**
 * t3code:ComposerBanner.tsx:301-307 (Dismiss), as its pending question renders it: a span with the button role, since it
 * sits inside the row's collapsible trigger and a button can't hold a button.
 */
export function ComposerBannerDismiss(props: { label: string; disabled?: boolean; onDismiss: () => void }) {
  const run = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!props.disabled) props.onDismiss()
  }
  return (
    <span
      role="button"
      tabindex={0}
      aria-label={props.label}
      title={props.label}
      aria-disabled={props.disabled ? "true" : undefined}
      data-pending-user-input-dismiss=""
      class={buttonClass("ghost", "icon-xs")}
      onClick={run}
      onKeyDown={(event) => (event.key === "Enter" || event.key === " ") && run(event)}
    >
      <Icon name="x" class="size-3.5" />
    </span>
  )
}
