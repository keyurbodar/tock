import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type { Threads } from "../channels/Threads.js";
import {
  pipelineStepPrompt,
  type PipelineRunRecord,
  type PipelineStore,
} from "./pipelines.js";
import type { NotificationUrgency, NotifyResult } from "../types.js";

type PipelineStepRunRecord = PipelineRunRecord["steps"][number];

export interface PipelineRunnerDeps {
  readonly domain: DomainRuntime;
  readonly pipelines: PipelineStore;
  readonly threads: Threads["Service"];
  readonly notifyOwner: (
    title: string,
    body: string,
    urgency?: NotificationUrgency,
    sessionId?: string,
  ) => Promise<NotifyResult>;
  readonly chatPrompt: (
    text: string,
    sessionId: string,
  ) => Promise<{ status: string; text?: string; reason?: string }>;
}

function failStep(
  pipelines: PipelineStore,
  run: PipelineRunRecord,
  steps: PipelineStepRunRecord[],
  index: number,
  error: string,
): PipelineRunRecord {
  const now = Date.now();
  steps[index] = { ...steps[index]!, status: "failed", error, endedAt: now };
  const failed: PipelineRunRecord = {
    ...run,
    status: "failed",
    currentStep: index,
    steps,
    endedAt: now,
    error,
  };
  pipelines.saveRun(failed);
  return failed;
}

export async function executePipeline(
  deps: PipelineRunnerDeps,
  pipelineId: string,
  inputText: string,
): Promise<PipelineRunRecord> {
  const pipeline = deps.pipelines.get(pipelineId);
  if (!pipeline || !pipeline.enabled) {
    throw new Error(`pipeline_not_found_or_disabled:${pipelineId}`);
  }
  const run = deps.pipelines.createRun(pipeline, inputText);
  // Cron jobs are armed as one-shot next occurrences in the owner timezone;
  // re-arm the following occurrence for the next cycle.
  try {
    await deps.pipelines.rescheduleCron?.(pipelineId);
  } catch (err) {
    console.warn(`executePipeline rescheduleCron(${pipelineId}) failed:`, err);
  }
  return advancePipelineRun(deps, run.id);
}

export async function resumePipeline(
  deps: PipelineRunnerDeps,
  runId: string,
  approved = true,
  note?: string,
): Promise<PipelineRunRecord> {
  const existing = deps.pipelines.getRun(runId);
  if (!existing) {
    throw new Error(`pipeline_run_not_found:${runId}`);
  }
  if (existing.status !== "waiting_approval") {
    throw new Error(`pipeline_run_not_waiting_approval:${existing.status}`);
  }
  const steps = [...existing.steps];
  const idx = existing.currentStep;
  const now = Date.now();
  if (!approved) {
    const reason = note?.trim() || "denied_by_owner";
    steps[idx] = { ...steps[idx]!, status: "skipped", error: reason, endedAt: now };
    const cancelled: PipelineRunRecord = {
      ...existing,
      status: "cancelled",
      steps,
      endedAt: now,
      error: reason,
    };
    deps.pipelines.saveRun(cancelled);
    return cancelled;
  }

  steps[idx] = {
    ...steps[idx]!,
    status: "done",
    output: note?.trim() || "approved",
    endedAt: now,
  };
  const resumed: PipelineRunRecord = {
    ...existing,
    status: "running",
    currentStep: idx + 1,
    steps,
  };
  deps.pipelines.saveRun(resumed);
  return advancePipelineRun(deps, runId);
}

export async function advancePipelineRun(
  deps: PipelineRunnerDeps,
  runId: string,
): Promise<PipelineRunRecord> {
  let run = deps.pipelines.getRun(runId);
  if (!run) throw new Error(`pipeline_run_not_found:${runId}`);
  if (run.status !== "running") return run;
  const pipeline = deps.pipelines.get(run.pipelineId);
  const steps = [...run.steps];
  // Execute from the step definitions snapshotted into the run at creation;
  // fall back to the live pipeline only for legacy runs without a snapshot.
  type SnapshotStep =
    | { readonly kind: "channel"; readonly channelId: string; readonly instructions: string }
    | { readonly kind: "approval"; readonly note: string };
  const snapshotDefs: SnapshotStep[] = steps.map((s, i) => {
    const live = pipeline?.steps[i];
    if (s.kind === "approval") {
      return { kind: "approval", note: s.note ?? (live?.kind === "approval" ? live.note : "") };
    }
    return {
      kind: "channel",
      channelId: s.channelId ?? (live?.kind === "channel" ? live.channelId : ""),
      instructions: s.instructions ?? (live?.kind === "channel" ? live.instructions : ""),
    };
  });
  if (snapshotDefs.length === 0 && pipeline) {
    for (const live of pipeline.steps) snapshotDefs.push(live);
  }
  if (snapshotDefs.length === 0) {
    const failed: PipelineRunRecord = {
      ...run,
      status: "failed",
      endedAt: Date.now(),
      error: `pipeline_not_found:${run.pipelineId}`,
    };
    deps.pipelines.saveRun(failed);
    return failed;
  }
  const pipelineName = pipeline?.name ?? run.pipelineId;

  let currentInput = run.inputText;
  let fromLabel = "the user";
  for (let prev = run.currentStep - 1; prev >= 0; prev--) {
    const prevRun = steps[prev];
    const prevDef = snapshotDefs[prev];
    if (prevRun?.kind === "channel" && prevRun.output !== undefined) {
      currentInput = prevRun.output;
      if (prevDef?.kind === "channel") {
        fromLabel = deps.domain.runSync(deps.threads.meta(prevDef.channelId))?.title ?? prevDef.channelId;
      }
      break;
    }
  }

  for (let i = run.currentStep; i < snapshotDefs.length; i++) {
    const step = snapshotDefs[i]!;
    const nextStep = snapshotDefs[i + 1];
    const nextLabel =
      nextStep?.kind === "channel"
        ? (deps.domain.runSync(deps.threads.meta(nextStep.channelId))?.title ?? nextStep.channelId)
        : "the user";

    if (step.kind === "approval") {
      steps[i] = { ...steps[i]!, status: "waiting_approval", startedAt: Date.now() };
      run = { ...run, status: "waiting_approval", currentStep: i, steps };
      deps.pipelines.saveRun(run);
      await deps.notifyOwner(
        `Pipeline "${pipelineName}" paused for approval`,
        step.note || `Step ${i + 1} requires approval.`,
        "normal",
      );
      return run;
    }

    const targetSession = deps.domain.runSync(deps.threads.session(step.channelId));
    if (!targetSession) {
      return failStep(deps.pipelines, run, steps, i, `unknown_channel:${step.channelId}`);
    }

    steps[i] = { ...steps[i]!, status: "running", startedAt: Date.now() };
    run = { ...run, currentStep: i, steps };
    deps.pipelines.saveRun(run);

    const prompt = pipelineStepPrompt({
      pipeline: pipelineName,
      step: i,
      steps: snapshotDefs.length,
      instructions: step.instructions,
      from: fromLabel,
      input: currentInput,
      next: nextLabel,
    });
    try {
      const res = await deps.chatPrompt(prompt, targetSession);
      if (res.status !== "done") {
        return failStep(deps.pipelines, run, steps, i, res.reason ?? res.status);
      }
      currentInput = res.text ?? "";
      fromLabel = deps.domain.runSync(deps.threads.meta(step.channelId))?.title ?? step.channelId;
      steps[i] = { ...steps[i]!, status: "done", output: currentInput.slice(0, 4000), endedAt: Date.now() };
      run = { ...run, currentStep: i + 1, steps };
      deps.pipelines.saveRun(run);
    } catch (err) {
      return failStep(deps.pipelines, run, steps, i, err instanceof Error ? err.message : String(err));
    }
  }

  run = { ...run, status: "done", currentStep: snapshotDefs.length, endedAt: Date.now() };
  deps.pipelines.saveRun(run);
  return run;
}
