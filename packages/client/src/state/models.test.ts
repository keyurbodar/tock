import { describe, expect, it } from "vitest";
import * as DateTime from "effect/DateTime";
import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2ThreadShell,
} from "../contracts";
import { presentThreadShell, resolveThreadWorkingStartedAt, threadRuntimeIsActive, type ThreadStructureRuntime } from "./models";

const CREATED = "2026-01-01T00:00:00.000Z";
const UPDATED = "2026-01-02T03:04:05.000Z";
const RUN = RunId.make("run-1");
const environmentId = EnvironmentId.make("env");

function shell(fields: Partial<OrchestrationV2ThreadShell> = {}): OrchestrationV2ThreadShell {
  const id = ThreadId.make("thread");
  const providerInstanceId = ProviderInstanceId.make("codex");
  return {
    id,
    projectId: ProjectId.make("project"),
    title: "Thread",
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: DateTime.makeUnsafe(CREATED),
    updatedAt: DateTime.makeUnsafe(UPDATED),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...fields,
  };
}

describe("presentThreadShell", () => {
  it("presents the thread's times as ISO strings, and absent times as null", () => {
    const presented = presentThreadShell(environmentId, shell({ archivedAt: DateTime.makeUnsafe("2026-02-01T00:00:00.000Z") }));
    expect(presented.createdAt).toBe(CREATED);
    expect(presented.updatedAt).toBe(UPDATED);
    expect(presented.archivedAt).toBe("2026-02-01T00:00:00.000Z");
    expect(presented.deletedAt).toBeNull();
    expect(presented.latestUserMessageAt).toBeNull();
  });

  it("has no run or runtime before the thread's first run", () => {
    const presented = presentThreadShell(environmentId, shell());
    expect(presented.latestRun).toBeNull();
    expect(presented.runtime).toBeNull();
  });

  it("presents a running run with its runtime", () => {
    const presented = presentThreadShell(
      environmentId,
      shell({
        latestRunId: RUN,
        activeRunId: RUN,
        status: "running",
        activityRunStartedAt: DateTime.makeUnsafe("2026-01-02T03:00:00.000Z"),
        lastError: "Rate limited",
      }),
    );
    expect(presented.latestRun).toMatchObject({ runId: RUN, status: "running", completedAt: null });
    expect(presented.runtime).toMatchObject({
      status: "running",
      activeRunId: RUN,
      activityStartedAt: "2026-01-02T03:00:00.000Z",
      providerInstanceId: "codex",
      lastError: "Rate limited",
      updatedAt: UPDATED,
    });
  });

  it("counts a run that ended without a completion time as completed at the last update", () => {
    for (const status of ["completed", "interrupted", "failed", "cancelled", "rolled_back"] as const) {
      expect(presentThreadShell(environmentId, shell({ latestRunId: RUN, status })).latestRun?.completedAt).toBe(UPDATED);
    }
    expect(presentThreadShell(environmentId, shell({ latestRunId: RUN, status: "idle" })).latestRun).toMatchObject({ status: "completed", completedAt: UPDATED });
    expect(presentThreadShell(environmentId, shell({ latestRunId: RUN, status: "waiting" })).latestRun?.completedAt).toBeNull();
  });

  it("parks the runtime at idle while the agent waits on background work, unless the thread failed", () => {
    const pendingBackgroundTasks = [{ kind: "subagent" as const, taskId: "t1" }];
    expect(presentThreadShell(environmentId, shell({ status: "running", pendingBackgroundTasks })).runtime?.status).toBe("idle");
    expect(presentThreadShell(environmentId, shell({ latestRunId: RUN, status: "failed", pendingBackgroundTasks })).runtime?.status).toBe("failed");
    expect(presentThreadShell(environmentId, shell({ status: "running", pendingBackgroundTasks: [{ kind: "command", taskId: "dev" }] })).runtime).toBeNull();
  });
});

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

describe("resolveThreadWorkingStartedAt", () => {
  const run = { runId: RUN, startedAt: "2026-01-02T01:00:00.000Z", requestedAt: "2026-01-02T00:59:00.000Z", completedAt: null };

  it("counts from the runtime's activity start when it reports one", () => {
    expect(resolveThreadWorkingStartedAt({ latestRun: run, runtime: { activeRunId: RUN, activityStartedAt: "2026-01-02T02:00:00.000Z" } })).toBe(
      "2026-01-02T02:00:00.000Z",
    );
    expect(resolveThreadWorkingStartedAt({ latestRun: run, runtime: { activeRunId: RUN, activityStartedAt: null } })).toBeNull();
    expect(resolveThreadWorkingStartedAt({ latestRun: run, runtime: { activeRunId: RUN, activityStartedAt: "not a time" } })).toBeNull();
  });

  it("otherwise counts from the active, unfinished run's start, or its request", () => {
    expect(resolveThreadWorkingStartedAt({ latestRun: run, runtime: { activeRunId: RUN } })).toBe("2026-01-02T01:00:00.000Z");
    expect(resolveThreadWorkingStartedAt({ latestRun: { ...run, startedAt: null }, runtime: { activeRunId: RUN } })).toBe("2026-01-02T00:59:00.000Z");
    expect(resolveThreadWorkingStartedAt({ latestRun: { ...run, startedAt: null, requestedAt: null }, runtime: { activeRunId: RUN } })).toBeNull();
  });

  it("does not count for a finished run, another run, or no run", () => {
    expect(resolveThreadWorkingStartedAt({ latestRun: { ...run, completedAt: "2026-01-02T01:30:00.000Z" }, runtime: { activeRunId: RUN } })).toBeNull();
    expect(resolveThreadWorkingStartedAt({ latestRun: run, runtime: { activeRunId: RunId.make("run-2") } })).toBeNull();
    expect(resolveThreadWorkingStartedAt({ latestRun: null, runtime: null })).toBeNull();
  });
});
