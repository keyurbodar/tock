// Ported from t3code:packages/client-runtime/src/handoff.ts (declarations Tock reaches; bodies verbatim).
import type { OrchestrationV2Run } from "./contracts";

export type HandoffTimelineRun = Pick<
  OrchestrationV2Run,
  "id" | "ordinal" | "providerInstanceId" | "modelSelection"
>;
