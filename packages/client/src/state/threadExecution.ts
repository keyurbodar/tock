// Ported from t3code:packages/client-runtime/src/state/threadExecution.ts (declarations Tock reaches; bodies verbatim).
import { threadRuntimeIsActive, type ThreadStructureRuntime } from "./models";

export function threadRuntimeHasInterruptibleRun(
  runtime: ThreadStructureRuntime | null | undefined,
): boolean {
  return (
    threadRuntimeIsActive(runtime) &&
    runtime?.activeRunId !== null &&
    runtime?.activeRunId !== undefined
  );
}
