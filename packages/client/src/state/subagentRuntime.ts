// Ported from t3code:packages/client-runtime/src/state/subagentRuntime.ts (declarations Tock reaches; bodies verbatim).
import type { OrchestrationV2TurnItem } from "../contracts";
import { isOrchestrationV2WorkActive } from "../contracts";
import { mFallback, msg } from "../i18n";
import type { MFunctionType } from "../i18n";

export function isLiveSubagentTurnItem(item: OrchestrationV2TurnItem): boolean {
  return item.type === "subagent" && isOrchestrationV2WorkActive(item.status);
}

export function waitingOnSubagentsLabel(count: number, resolve: MFunctionType = mFallback): string {
  return resolve(
    msg("{count, plural, =1 {Waiting on a subagent} other {Waiting on {count} subagents}}", {
      count,
    }),
  );
}
