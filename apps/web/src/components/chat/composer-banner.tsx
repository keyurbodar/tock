import type { JSX } from "@solidjs/web"
import { Button } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"

/**
 * t3code:apps/web/src/components/chat/ComposerBanner.tsx: the parts Tock's banners use (Attachment, Root on its
 * Surface, Row, Icon, Content, Actions), class strings verbatim. An attached surface tucks its bottom under the composer.
 */
export type ComposerBannerVariant = "default" | "error" | "info" | "success" | "warning"

const surfaceColors =
  "[--chat-composer-attached-surface:var(--chat-composer-glass-surface,var(--card))] dark:[--chat-composer-attached-surface:var(--chat-composer-glass-surface,var(--surface-raised))]"

const neutralOutline =
  "[--chat-composer-attached-outline:var(--chat-composer-outline,color-mix(in_srgb,var(--contrast-foreground)_8%,transparent))] dark:[--chat-composer-attached-outline:var(--chat-composer-outline,color-mix(in_srgb,var(--color-white)_5%,transparent))]"

const variantColors: Record<ComposerBannerVariant, string> = {
  default: neutralOutline,
  error: "[--chat-composer-attached-outline:color-mix(in_srgb,var(--error)_32%,transparent)] [--chat-composer-attached-tint:color-mix(in_srgb,var(--error)_8%,transparent)]",
  info: neutralOutline,
  success: neutralOutline,
  warning: "[--chat-composer-attached-outline:color-mix(in_srgb,var(--warning)_28%,transparent)] [--chat-composer-attached-tint:color-mix(in_srgb,var(--warning)_8%,transparent)]",
}

const surface = (variant: ComposerBannerVariant) =>
  [
    surfaceColors,
    "relative isolate border-0 bg-transparent shadow-none [--chat-composer-attached-tint:transparent]",
    variantColors[variant],
    "[--chat-composer-attachment-overlap:calc(1rem+1px)] before:rounded-t-2xl before:mask-t-from-transparent before:mask-t-from-4 before:mask-t-to-black before:mask-t-to-4",
    "before:pointer-events-none before:absolute before:inset-0 before:-z-1 before:border before:border-(--chat-composer-attached-outline)",
    "before:bg-(--chat-composer-attached-surface)/(--glass-opacity) before:bg-linear-to-b before:from-(--chat-composer-attached-tint) before:to-(--chat-composer-attached-tint) before:backdrop-blur-(--glass-blur) before:backdrop-saturate-(--glass-saturation)",
    "before:shadow-composer dark:before:shadow-composer-dark",
    "dark:supports-[(backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px))]:before:bg-composer-seam-above",
    "not-supports-[((backdrop-filter:blur(1px))_or_(-webkit-backdrop-filter:blur(1px)))]:before:bg-(--chat-composer-attached-surface)",
  ].join(" ")

export function ComposerBannerAttachment(props: { class?: string; children: JSX.Element }) {
  return (
    <div
      data-slot="composer-banner-attachment"
      class={"mx-auto -mb-[calc(1rem+1px)] w-[calc(100%-2*var(--chat-composer-drawer-inset))]" + (props.class ? " " + props.class : "")}
    >
      {props.children}
    </div>
  )
}

/**
 * t3code's NoticeCard (ComposerBannerStack.tsx) on ComposerBanner.Root (density comfortable), Row (wrap-actions), Icon,
 * Content and Actions. Tock ships t3code's default theme only and one attached banner, so the alternate-theme and
 * stacked-banner selectors are left out. The title and description are plain text here; t3code's details popover for truncated text is
 * not ported.
 */
export function ComposerNotice(props: { variant?: ComposerBannerVariant; icon: JSX.Element; title: string; description?: JSX.Element; actions?: JSX.Element }) {
  const variant = () => props.variant ?? "default"
  return (
    <div
      data-composer-banner-surface="attached"
      data-variant={variant()}
      data-slot="composer-banner"
      data-composer-banner-width="fill"
      data-chat-composer-collapsed-controls="true"
      role={variant() === "error" || variant() === "warning" ? "alert" : undefined}
      class={
        surface(variant()) +
        " min-w-0 px-1 py-(--composer-banner-padding-block) after:block after:h-(--chat-composer-attachment-overlap) text-xs/4 [--composer-banner-corner-top:var(--radius-xl)] [--composer-banner-icon-column:--spacing(7)] [--composer-banner-padding-block:--spacing(1)] sm:[--composer-banner-icon-column:--spacing(6)] [--composer-banner-padding-block:--spacing(1.25)] @container [&>[data-composer-banner-row]:first-child>[data-slot=composer-banner-actions]>[data-slot=button]:last-child]:rounded-se-(--composer-banner-corner-top)"
      }
    >
      <div
        data-composer-banner-row="true"
        data-composer-banner-layout="wrap-actions"
        class="group/banner-row grid min-h-(--composer-banner-icon-column) w-full min-w-0 grid-cols-[var(--composer-banner-icon-column)_minmax(0,1fr)_auto] items-center gap-x-1 text-start not-has-[>[data-slot=composer-banner-actions]]:grid-cols-[var(--composer-banner-icon-column)_minmax(0,1fr)] flex flex-wrap *:data-[slot=composer-banner-content]:max-w-[calc(100%-var(--composer-banner-icon-column)-var(--spacing))] *:data-[slot=composer-banner-content]:grow"
      >
        <span aria-hidden="true" data-slot="composer-banner-icon" class="col-start-1 row-start-1 flex w-(--composer-banner-icon-column) min-w-0 flex-none items-center justify-center text-muted-foreground [&>svg]:size-3 h-(--composer-banner-icon-column) self-start">
          {props.icon}
        </span>
        <span data-slot="composer-banner-content" class="col-start-2 row-start-1 flex min-w-0 items-center gap-1 *:data-[slot=composer-banner-separator]:mx-0 items-baseline whitespace-nowrap">
          <span class="min-w-0 truncate font-medium leading-7 sm:leading-6">{props.title}</span>
          {props.description ? <span class="w-0 min-w-0 grow truncate text-muted-foreground @max-[400px]:sr-only">{props.description}</span> : null}
        </span>
        {props.actions ? (
          <span data-slot="composer-banner-actions" class="col-start-3 row-start-1 flex flex-wrap items-center justify-end gap-1 group-data-[composer-banner-layout=wrap-actions]/banner-row:ms-auto min-w-14 sm:min-w-12">
            {props.actions}
          </span>
        ) : null}
      </div>
    </div>
  )
}

/** t3code's ComposerBanner.Dismiss: a ghost icon-xs button with an X at size-3.5. */
export function ComposerBannerDismiss(props: { label: string; onClick: () => void }) {
  return (
    <Button size="icon-xs" variant="ghost" aria-label={props.label} onMouseDown={(event: MouseEvent) => event.preventDefault()} onClick={() => props.onClick()}>
      <Icon class="size-3.5" name="x" />
    </Button>
  )
}

/** t3code:ComposerBannerStack.tsx FADE_IN: how a stacked banner appears. */
export const COMPOSER_BANNER_FADE_IN = "transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none"
