// Ported from t3code:packages/client-runtime/src/state/turnItemPresentation.ts (declarations Tock reaches; bodies verbatim).
import { ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE, type OrchestrationV2TurnItem } from "../contracts";

const WORKSPACE_PREPARATION_INPUT = "Preparing workspace";

export function turnItemIsWorkspacePreparation(item: OrchestrationV2TurnItem): boolean {
  return (
    (item.type === "command_execution" && item.input === WORKSPACE_PREPARATION_INPUT) ||
    (item.type === "error" &&
      item.status === "cancelled" &&
      item.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE)
  );
}
