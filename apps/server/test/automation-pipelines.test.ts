import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Pipelines, type PipelineDraft } from "../src/automation/Pipelines.js";
import { Threads } from "../src/channels/Threads.js";
import type { PromptResult } from "../src/platform/DoSessions.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { memoryScheduler, promised, testSeed } from "./support/domain.js";

const testEnv = env as unknown as Env;

const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

/** Pipelines over `state` with two channels, Research and Writer, whose sessions answer with `reply`. */
const pipelinesIn = async (state: DurableObjectState, reply: (prompt: string, session: string) => PromptResult = (prompt) => ({ status: "done", text: `reply to ${prompt.length}` })) => {
  const prompts: Array<{ session: string; text: string }> = [];
  const notices: Array<{ title: string; body: string }> = [];
  const scheduler = memoryScheduler();
  const domain = makeDomainRuntime(
    testSeed({
      ctx: state,
      env: testEnv,
      scheduler,
      sessions: {
        prompt: async (text, session) => {
          prompts.push({ session, text });
          return reply(text, session);
        },
        notifyOwner: async (title, body, urgency = "normal") => {
          notices.push({ title, body });
          return { delivered: true, queued: false, urgency };
        },
      },
    }),
  );
  const threads = promised(domain, domain.runSync(Threads));
  await threads.bind("ch-research", "s-research");
  await threads.bind("ch-writer", "s-writer");
  await threads.update("ch-research", { title: "Research" });
  await threads.update("ch-writer", { title: "Writer" });
  return { pipelines: promised(domain, domain.runSync(Pipelines)), prompts, notices, jobs: scheduler.jobs };
};

const research = { kind: "channel", channelId: "ch-research", instructions: "Find three sources" } as const;
const write = { kind: "channel", channelId: "ch-writer", instructions: "Draft the brief" } as const;
const brief: PipelineDraft = { name: "Brief", steps: [research, write] };

describe("defining pipelines", () => {
  it("refuses a pipeline without a name, steps, a channel first, known channels, instructions or a valid cron", () =>
    inDO("pipelines-invalid@test", async (state) => {
      const { pipelines } = await pipelinesIn(state);
      const refused = (draft: PipelineDraft) => pipelines.upsert(draft).catch((error: unknown) => error);

      expect(await refused({ ...brief, name: "  " })).toMatchObject({ _tag: "PipelineInvalid", reason: "pipeline_name_required" });
      expect(await refused({ ...brief, steps: [] })).toMatchObject({ _tag: "PipelineInvalid", reason: "pipeline_steps_required" });
      expect(await refused({ ...brief, steps: [{ kind: "approval", note: "" }, write] })).toMatchObject({
        _tag: "PipelineInvalid",
        reason: "pipeline_first_step_must_be_channel",
      });
      expect(await refused({ ...brief, steps: [{ ...research, channelId: "ch-gone" }] })).toMatchObject({
        _tag: "PipelineInvalid",
        reason: "pipeline_unknown_channel",
        value: "ch-gone",
      });
      expect(await refused({ ...brief, steps: [research, { ...write, instructions: " " }] })).toMatchObject({
        _tag: "PipelineInvalid",
        reason: "pipeline_step_instructions_required",
        value: "2",
      });
      expect(await refused({ ...brief, cron: "61 * * * *" })).toMatchObject({ _tag: "PipelineInvalid", reason: "pipeline_invalid_cron", value: "61 * * * *" });
      expect(await pipelines.list()).toEqual([]);
    }));

  it("arms a cron pipeline's next run, moves the job when the cron changes, and cancels it on delete", () =>
    inDO("pipelines-cron@test", async (state) => {
      const { pipelines, jobs } = await pipelinesIn(state);
      const daily = await pipelines.upsert({ ...brief, cron: "0 9 * * *" });
      const first = jobs.get(daily.schedulerJobId!);
      expect(first).toMatchObject({ callback: "runPipeline", payload: { pipelineId: daily.id } });
      expect([new Date(first!.time).getUTCHours(), new Date(first!.time).getUTCMinutes()]).toEqual([9, 0]);
      expect(first!.time).toBeGreaterThan(Date.now());

      const moved = await pipelines.upsert({ ...brief, id: daily.id, cron: "30 10 * * *" });
      expect(jobs.has(daily.schedulerJobId!)).toBe(false);
      expect(new Date(jobs.get(moved.schedulerJobId!)!.time).getUTCHours()).toBe(10);

      await pipelines.run(daily.id, "topic");
      expect(await pipelines.listRuns(daily.id)).toHaveLength(1);
      expect(await pipelines.delete(daily.id)).toBe(true);
      expect([...jobs.values()].filter((job) => job.callback === "runPipeline")).toEqual([]);
      expect(await pipelines.listRuns(daily.id)).toEqual([]);
      expect(await pipelines.delete(daily.id)).toBe(false);
    }));

  it("re-arms a cron pipeline's following run each time it runs", () =>
    inDO("pipelines-rearm@test", async (state) => {
      const { pipelines, jobs } = await pipelinesIn(state);
      const daily = await pipelines.upsert({ ...brief, cron: "0 9 * * *" });
      await pipelines.run(daily.id, "topic");
      const rearmed = (await pipelines.get(daily.id))!.schedulerJobId;
      expect(rearmed).not.toBe(daily.schedulerJobId);
      expect(jobs.has(daily.schedulerJobId!)).toBe(false);
      expect(jobs.get(rearmed!)).toMatchObject({ callback: "runPipeline", payload: { pipelineId: daily.id } });
    }));

  it("refuses to arm a cron in a timezone it cannot read", () =>
    inDO("pipelines-bad-timezone@test", async (state) => {
      state.storage.sql.exec("UPDATE tock_settings SET timezone = ? WHERE id = 1", "Mars/Olympus_Mons");
      const { pipelines, jobs } = await pipelinesIn(state);
      expect(await pipelines.upsert({ ...brief, cron: "0 9 * * *" }).catch((error: unknown) => error)).toMatchObject({
        _tag: "ScheduleInvalid",
        reason: "invalid_timezone",
      });
      expect(jobs.size).toBe(0);
    }));
});

describe("running pipelines", () => {
  it("hands each channel its instructions and the previous channel's reply, and finishes done", () =>
    inDO("pipelines-run@test", async (state) => {
      const { pipelines, prompts } = await pipelinesIn(state, (_text, session) => ({ status: "done", text: session === "s-research" ? "Sources: A, B, C" : "The brief" }));
      const defined = await pipelines.upsert(brief);

      const run = await pipelines.run(defined.id, "Topic: tidal power");

      expect(prompts.map((p) => p.session)).toEqual(["s-research", "s-writer"]);
      expect(prompts[0]!.text).toContain('[Pipeline "Brief", step 1 of 2]');
      expect(prompts[0]!.text).toContain("Find three sources\n\n## Input from the user\nTopic: tidal power");
      expect(prompts[0]!.text).toContain("passed on to Writer");
      expect(prompts[1]!.text).toContain("Draft the brief\n\n## Input from Research\nSources: A, B, C");
      expect(run).toMatchObject({ status: "done", currentStep: 2, error: null });
      expect(run.steps.map((s) => [s.status, s.output])).toEqual([
        ["done", "Sources: A, B, C"],
        ["done", "The brief"],
      ]);
      expect(await pipelines.getRun(run.id)).toEqual(run);
    }));

  it("fails the run at a step whose channel cannot answer, and runs nothing after it", () =>
    inDO("pipelines-step-failed@test", async (state) => {
      const { pipelines, prompts } = await pipelinesIn(state, () => ({ status: "error", reason: "model_unavailable" }));
      const defined = await pipelines.upsert(brief);

      const run = await pipelines.run(defined.id, "topic");

      expect(run).toMatchObject({ status: "failed", currentStep: 0, error: "model_unavailable" });
      expect(run.steps.map((s) => s.status)).toEqual(["failed", "pending"]);
      expect(prompts).toHaveLength(1);
      expect(await pipelines.getRun(run.id)).toMatchObject({ status: "failed", error: "model_unavailable" });
    }));

  it("refuses to run a pipeline that is missing or disabled", () =>
    inDO("pipelines-run-missing@test", async (state) => {
      const { pipelines, prompts } = await pipelinesIn(state);
      const paused = await pipelines.upsert({ ...brief, enabled: false });
      for (const id of ["pl_ghost", paused.id]) {
        expect(await pipelines.run(id, "topic").catch((error: unknown) => error)).toMatchObject({ _tag: "PipelineNotFound", target: "pipeline", id });
      }
      expect(prompts).toEqual([]);
    }));

  it("pauses at an approval step and tells the owner, then continues when approved", () =>
    inDO("pipelines-approve@test", async (state) => {
      const { pipelines, prompts, notices } = await pipelinesIn(state);
      const defined = await pipelines.upsert({ ...brief, steps: [research, { kind: "approval", note: "Check the sources" }, write] });

      const paused = await pipelines.run(defined.id, "topic");
      expect(paused).toMatchObject({ status: "waiting_approval", currentStep: 1 });
      expect(notices).toEqual([{ title: 'Pipeline "Brief" paused for approval', body: "Check the sources" }]);
      expect(prompts).toHaveLength(1);

      const done = await pipelines.resume(paused.id, true, "Looks good");
      expect(done).toMatchObject({ status: "done", currentStep: 3 });
      expect(done.steps.map((s) => s.status)).toEqual(["done", "done", "done"]);
      expect(prompts[1]!.text).toContain("## Input from Research");
      expect(await pipelines.resume(paused.id).catch((error: unknown) => error)).toMatchObject({ _tag: "PipelineRunNotWaiting", status: "done" });
    }));

  it("cancels a paused run the owner denies, with their reason", () =>
    inDO("pipelines-deny@test", async (state) => {
      const { pipelines, prompts } = await pipelinesIn(state);
      const defined = await pipelines.upsert({ ...brief, steps: [research, { kind: "approval", note: "" }, write] });
      const paused = await pipelines.run(defined.id, "topic");

      const cancelled = await pipelines.resume(paused.id, false, "Wrong sources");
      expect(cancelled).toMatchObject({ status: "cancelled", error: "Wrong sources" });
      expect(cancelled.steps[1]).toMatchObject({ status: "skipped", error: "Wrong sources" });
      expect(prompts).toHaveLength(1);
      expect(await pipelines.resume("pr_ghost").catch((error: unknown) => error)).toMatchObject({ _tag: "PipelineNotFound", target: "run", id: "pr_ghost" });
    }));
});
