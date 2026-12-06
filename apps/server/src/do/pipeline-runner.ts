import type { ThreadIds } from "../channels/threads.js";
import {
  pipelineStepPrompt,
  type PipelineRunRecord,
  type PipelineStore,
} from "../scheduling/pipelines.js";
import type { NotificationUrgency, NotifyResult } from "../types.js";

type PipelineStepRunRecord = PipelineRunRecord["steps"][number];

export interface PipelineRunnerDeps {
  readonly pipelines: PipelineStore;
  readonly threads: ThreadIds;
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
  if (!pipeline) {
    const failed: PipelineRunRecord = {
      ...run,
      status: "failed",
      endedAt: Date.now(),
      error: `pipeline_not_found:${run.pipelineId}`,
    };
    deps.pipelines.saveRun(failed);
    return failed;
  }

  const steps = [...run.steps];
  let currentInput = run.inputText;
  let fromLabel = "the user";
  for (let prev = run.currentStep - 1; prev >= 0; prev--) {
    const prevRun = steps[prev];
    const prevDef = pipeline.steps[prev];
    if (prevRun?.kind === "channel" && prevRun.output !== undefined) {
      currentInput = prevRun.output;
      if (prevDef?.kind === "channel") {
        fromLabel = deps.threads.meta(prevDef.channelId)?.title ?? prevDef.channelId;
      }
      break;
    }
  }

  for (let i = run.currentStep; i < pipeline.steps.length; i++) {
    const step = pipeline.steps[i]!;
    const nextStep = pipeline.steps[i + 1];
    const nextLabel =
      nextStep?.kind === "channel"
        ? (deps.threads.meta(nextStep.channelId)?.title ?? nextStep.channelId)
        : "the user";

    if (step.kind === "approval") {
      steps[i] = { ...steps[i]!, status: "waiting_approval", startedAt: Date.now() };
      run = { ...run, status: "waiting_approval", currentStep: i, steps };
      deps.pipelines.saveRun(run);
      await deps.notifyOwner(
        `Pipeline "${pipeline.name}" paused for approval`,
        step.note || `Step ${i + 1} requires approval.`,
        "normal",
      );
      return run;
    }

    const targetSession = deps.threads.session(step.channelId);
    if (!targetSession) {
      return failStep(deps.pipelines, run, steps, i, `unknown_channel:${step.channelId}`);
    }

    steps[i] = { ...steps[i]!, status: "running", startedAt: Date.now() };
    run = { ...run, currentStep: i, steps };
    deps.pipelines.saveRun(run);

    const prompt = pipelineStepPrompt({
      pipeline: pipeline.name,
      step: i,
      steps: pipeline.steps.length,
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
      fromLabel = deps.threads.meta(step.channelId)?.title ?? step.channelId;
      steps[i] = { ...steps[i]!, status: "done", output: currentInput.slice(0, 4000), endedAt: Date.now() };
      run = { ...run, currentStep: i + 1, steps };
      deps.pipelines.saveRun(run);
    } catch (err) {
      return failStep(deps.pipelines, run, steps, i, err instanceof Error ? err.message : String(err));
    }
  }

  run = { ...run, status: "done", currentStep: pipeline.steps.length, endedAt: Date.now() };
  deps.pipelines.saveRun(run);
  return run;
}
