import { Show } from "solid-js"
import { getThreadErrorBannerMessage } from "@tock/client/chat/ThreadErrorBanner"
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert"
import { IconButton } from "~/components/ui/button"
import { ExpandableText } from "~/components/ui/expandable-text"
import { Icon } from "~/components/ui/icon"

/**
 * t3code:apps/web/src/components/chat/ThreadErrorBanner.tsx. Tock has no ChatGPT plan, so the usage-limit variants
 * (copy admin request, usage button) are not ported; every error is the error variant.
 */
export function ThreadErrorBanner(props: { error: string | null; onDismiss?: () => void }) {
  return (
    <Show when={props.error}>
      {(error) => (
        <div class="pointer-events-auto mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] pt-3 transition-[opacity,translate] duration-(--speed-feedback) ease-out-quint starting:-translate-y-1 starting:opacity-0">
          <Alert variant="error" surface="glass" controlAlignment="first-line">
            <Icon class="size-3" name="warning-circle" />
            <AlertDescription>
              <ExpandableText text={error()} collapsedText={getThreadErrorBannerMessage(error())} />
            </AlertDescription>
            <Show when={props.onDismiss}>
              <AlertAction>
                <IconButton label="Dismiss error" variant="ghost" size="icon-xs" tip={false} onClick={() => props.onDismiss?.()}>
                  <Icon class="size-3" name="x" />
                </IconButton>
              </AlertAction>
            </Show>
          </Alert>
        </div>
      )}
    </Show>
  )
}
