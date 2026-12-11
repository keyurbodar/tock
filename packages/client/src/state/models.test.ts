import { describe, expect, it } from "vitest";
import { ProviderInstanceId, RunId } from "../contracts";
import { threadRuntimeIsActive, type ThreadStructureRuntime } from "./models";

const RUN = RunId.make("run-1");

describe("threadRuntimeIsActive", () => {
  it("is active only while a run prepares, queues, starts, runs or waits", () => {
    const runtime = (status: ThreadStructureRuntime["status"]): ThreadStructureRuntime => ({
      status,
      activeRunId: RUN,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: null,
      lastError: null,
    });
    for (const status of ["preparing", "queued", "starting", "running", "waiting"] as const) {
      expect(threadRuntimeIsActive(runtime(status))).toBe(true);
    }
    for (const status of ["idle", "completed", "failed", "interrupted", "cancelled"] as const) {
      expect(threadRuntimeIsActive(runtime(status))).toBe(false);
    }
    expect(threadRuntimeIsActive(null)).toBe(false);
    expect(threadRuntimeIsActive(undefined)).toBe(false);
  });
});
