import { Button } from "~/components/ui/button"
import type { ComposerBannerStackItem } from "./ComposerBannerStack"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerHeldSendBanner.tsx: shown while a send waits for pasted or
 * dropped images to finish compressing. t3code counts its preparing composer images; Tock holds a send for any
 * attachment still converting, uploading or being read, so the noun follows what is pending.
 */
export const HELD_COMPOSER_SEND_BANNER_ID = "held-composer-send"

export function heldComposerSendBannerItem(input: { readonly count: number; readonly onCancel: () => void }): ComposerBannerStackItem {
  const label =
    input.count > 1 ? `Sending once ${input.count} attachments are ready` : input.count === 1 ? "Sending once the attachment is ready" : "Sending message"
  return {
    id: HELD_COMPOSER_SEND_BANNER_ID,
    variant: "info",
    // t3code's Spinner at size xs; Tock has no Spinner primitive, so the ring it already spun stands in.
    icon: <span class="inline-block size-3 shrink-0 rounded-full border-[1.5px] border-current border-e-transparent text-info motion-safe:animate-spin" />,
    title: <span aria-live="polite">{label}</span>,
    description: "Edit or press Esc to cancel",
    actions: (
      <Button size="xs" variant="ghost" onPointerDown={(event) => event.preventDefault()} onClick={input.onCancel}>
        Cancel
      </Button>
    ),
  }
}
