import { createSignal, For, Show } from "solid-js"
import type { ProviderApprovalDecision, ProviderApprovalOption } from "@tock/client/contracts/index"
import type { ThreadPendingApproval } from "@tock/client/state/threadRequests"
import { ComposerBannerActions, ComposerBannerAttachment, ComposerBannerContent, ComposerBannerIcon, ComposerBannerRoot, ComposerBannerRow } from "~/components/chat/composer-banner"
import { Button } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { answerAsk } from "../../state/app"

/** t3code's DEFAULT_APPROVAL_OPTIONS' primary pair, for an approval that carries no options of its own. */
const DEFAULT_OPTIONS: ReadonlyArray<ProviderApprovalOption> = [
  { decision: "decline", label: "Decline" },
  { decision: "accept", label: "Approve" },
]

/** Tock's ask_owner reads "Approve" or "Deny"; the decision becomes that answer only here, where it is sent. */
const ANSWER: Partial<Record<ProviderApprovalDecision, string>> = { accept: "Approve", decline: "Deny" }

/**
 * t3code's ComposerPendingApprovalActions (apps/web/src/components/chat/ComposerPendingApprovalActions.tsx @66526def),
 * composer presentation: Decline (outline) and Approve (default) as xs buttons. Tock's approvals offer only the primary
 * pair, so t3code's "More approval options" menu has nothing to hold.
 */
function ComposerPendingApprovalActions(props: {
  requestId: string
  isResponding: boolean
  canRespond: boolean
  options: ReadonlyArray<ProviderApprovalOption> | undefined
  onRespondToApproval: (requestId: string, decision: ProviderApprovalDecision) => void
}) {
  const primaryOptions = () => (props.options ?? DEFAULT_OPTIONS).filter((option) => option.decision === "decline" || option.decision === "accept")
  return (
    <For each={primaryOptions()} keyed={(option) => `${option.decision}:${option.label}`}>
      {(option) => (
        <Button
          size="xs"
          variant={option().decision === "accept" ? "default" : "outline"}
          disabled={props.isResponding || !props.canRespond}
          aria-description={option().warning}
          onClick={() => {
            if (!props.isResponding && props.canRespond) props.onRespondToApproval(props.requestId, option().decision)
          }}
        >
          <Show when={option().warning}>
            <Icon name="warning" class="size-3 shrink-0" />
          </Show>
          <span class="max-w-40 truncate">{option().label}</span>
        </Button>
      )}
    </For>
  )
}

/**
 * The waiting approval docked above the composer: t3code's ComposerBanner row in its approval layout (shield, the
 * request and its reason, then the actions), with ComposerPendingApprovalActions answering it.
 */
export function ApprovalDock(props: { sessionId: string; approval: ThreadPendingApproval }) {
  const [isResponding, setResponding] = createSignal(false)
  const respond = (_requestId: string, decision: ProviderApprovalDecision) => {
    const answer = ANSWER[decision]
    if (!answer) return
    setResponding(true)
    void answerAsk(props.sessionId, answer).finally(() => setResponding(false))
  }
  return (
    <ComposerBannerAttachment>
      <ComposerBannerRoot variant="warning" density="comfortable" data-chat-composer-top-drawer="true">
        <ComposerBannerRow layout="approval">
          <ComposerBannerIcon>
            <Icon name="shield" />
          </ComposerBannerIcon>
          <ComposerBannerContent class="flex-col items-start gap-0.5 py-0.5">
            <span class="min-w-0 font-medium text-primary select-text wrap-anywhere">{props.approval.detail || "Permission request"}</span>
            <Show when={props.approval.reason}>
              <span class="min-w-0 text-secondary select-text wrap-anywhere">{props.approval.reason}</span>
            </Show>
            <Show when={props.approval.responseCapability !== "live"}>
              <span class="min-w-0 text-caption text-secondary">Waiting for a live connection to respond.</span>
            </Show>
          </ComposerBannerContent>
          <ComposerBannerActions>
            <ComposerPendingApprovalActions
              requestId={props.approval.requestId}
              isResponding={isResponding()}
              canRespond={props.approval.responseCapability === "live"}
              options={props.approval.options}
              onRespondToApproval={respond}
            />
          </ComposerBannerActions>
        </ComposerBannerRow>
      </ComposerBannerRoot>
    </ComposerBannerAttachment>
  )
}
