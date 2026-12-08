import type { PendingSecretRequest } from "./types"

export interface InteractiveCardsProps {
  readonly sessionId: string
  readonly pendingSecrets?: readonly PendingSecretRequest[]
  readonly onContentChange?: () => void
  readonly className?: string
}

/**
 * Compatibility no-op shell: pending questions and approvals now dock directly on `Composer`
 * via `ComposerPendingUserInputPanel` / `ApprovalDock`, and `secret_request` items render inline
 * in `Timeline` via `SecretRequestCard` (eliminating the duplicate `live: null` second projection).
 */
export function InteractiveCards(_props: InteractiveCardsProps) {
  return null
}
