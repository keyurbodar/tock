import type { JSX } from "@solidjs/web"
import { Button, IconButton } from "~/components/ui/button"
import { cn } from "~/lib/utils"

/**
 * Ported from t3code:apps/web/src/components/files/fileSurfaceChrome.tsx (the subheader, its actions, and the loading,
 * failure and notice bands). t3code's diff-surface CSS variables and its Toggle-based pressed action are left out:
 * Tock has no diff surface here, and the pressed action is the same Button with aria-pressed on it.
 */
export const FILE_SURFACE_SUBHEADER_CLASS =
  "flex h-10 min-h-10 shrink-0 items-center gap-2 border-b border-border/60 bg-background px-3 in-data-[preview-panel-mode=inline]:mb-3 in-data-[preview-panel-mode=inline]:h-7 in-data-[preview-panel-mode=inline]:min-h-7 in-data-[preview-panel-mode=inline]:border-b-transparent"

/** t3code's FileSurfaceAction: a ghost icon-sm button whose tooltip names it; a pressed action toggles. */
export function FileSurfaceAction(props: { label: string; pressed?: boolean; disabled?: boolean; onPress: () => void; children: JSX.Element }) {
  return (
    <IconButton
      type="button"
      class="shrink-0"
      label={props.label}
      disabled={props.disabled ?? false}
      aria-pressed={props.pressed === undefined ? undefined : props.pressed ? "true" : "false"}
      onClick={props.onPress}
      variant={props.pressed === undefined ? "ghost" : "ghost-muted"}
      size="icon-sm"
    >
      {props.children}
    </IconButton>
  )
}

export function FileSurfaceLoading(props: { class?: string }) {
  return (
    <div class={cn("flex min-h-0 flex-1 items-center justify-center p-6 text-xs text-muted-foreground", props.class)} role="status" aria-label="Loading file">
      Loading…
    </div>
  )
}

export function FileSurfaceFailure(props: { message: string; onRetry: () => void }) {
  return (
    <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
      <span class="grid size-10 place-items-center rounded-lg bg-muted text-muted-foreground">
        <svg aria-hidden="true" class="size-4" viewBox="0 0 256 256" fill="currentColor">
          <path d="M128 24a104 104 0 1 0 104 104A104.11 104.11 0 0 0 128 24Zm0 192a88 88 0 1 1 88-88 88.1 88.1 0 0 1-88 88Zm-8-48a8 8 0 1 1 8 8 8 8 0 0 1-8-8Zm16-24a8 8 0 0 1-16 0v-48a8 8 0 0 1 16 0Z" />
        </svg>
      </span>
      <p class="text-sm">{props.message}</p>
      <Button size="xs" variant="ghost" onClick={props.onRetry}>
        Try again
      </Button>
    </div>
  )
}

export function FileSurfaceNotice(props: { children: JSX.Element }) {
  return (
    <p class="border-b border-border/60 bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground" role="status">
      {props.children}
    </p>
  )
}
