// Ported from t3code:packages/client-runtime/src/worktreeSetup.ts (declarations Tock reaches; bodies verbatim).
import type { WorktreeSetupSnapshot } from "./contracts";

export function worktreeSetupAgentStarted(snapshot: WorktreeSetupSnapshot): boolean {
  return snapshot.stages.some((stage) => stage.id === "agent" && stage.status === "done");
}
