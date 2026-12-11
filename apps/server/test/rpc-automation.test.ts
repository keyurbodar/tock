import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Push } from "../src/automation/Push.js";
import { Routines } from "../src/automation/Routines.js";
import type { TockDO } from "../src/do/index.js";
import { connect, until, type Kiko } from "./support/rpc.js";

const marker = async (kiko: Kiko, chat: string) => {
  await kiko.call("notes.read", { chat });
  return kiko.until(
    () => kiko.events.find((event) => event.event === "notes.sync" && (event.payload as { read?: { chat?: string } }).read?.chat === chat),
    `the ${chat} marker`,
  );
};

type Run = { id: string; status: string; steps: Array<{ kind: string; status: string; output?: string }> };

describe("pipeline RPCs", () => {
  it("runs a channel step through a real turn, waits for approval, and finishes once approved", async () => {
    const kiko = await connect("rpc-pipelines@test", [fauxAssistantMessage(fauxText("Notes drafted."))]);
    const thread = (await kiko.call("session.create", { title: "Release" })) as { id: string };
    const steps = [
      { kind: "channel" as const, channelId: thread.id, instructions: "Draft the release notes" },
      { kind: "approval" as const, note: "Ship it?" },
    ];
    const pipeline = (await kiko.call("pipeline.upsert", { pipeline: { name: "Release", steps } })) as { id: string };
    expect(await kiko.call("pipeline.list")).toEqual([expect.objectContaining({ id: pipeline.id, name: "Release", steps, enabled: true })]);

    const run = (await kiko.call("pipeline.run", { pipelineId: pipeline.id, input: "v2.1" })) as Run;
    expect(run).toMatchObject({ status: "waiting_approval", steps: [{ kind: "channel", status: "done", output: "Notes drafted." }, { kind: "approval", status: "waiting_approval" }] });
    expect(await kiko.call("pipeline.runs", { pipelineId: pipeline.id })).toEqual([expect.objectContaining({ id: run.id, status: "waiting_approval" })]);

    expect(await kiko.call("pipeline.resume", { runId: run.id, approved: true })).toMatchObject({ id: run.id, status: "done" });
    expect(await kiko.fails("pipeline.resume", { runId: run.id, approved: true })).toEqual({
      code: "request_failed",
      message: "pipeline_run_not_waiting_approval:done",
    });
    expect(await kiko.call("pipeline.runs", { pipelineId: pipeline.id })).toEqual([expect.objectContaining({ id: run.id, status: "done" })]);

    expect(await kiko.call("pipeline.delete", { pipelineId: pipeline.id })).toEqual({ deleted: true });
    expect(await kiko.call("pipeline.delete", { pipelineId: pipeline.id })).toEqual({ deleted: false });
    expect(await kiko.call("pipeline.list")).toEqual([]);
    kiko.close();
  });

  it("refuses a pipeline that does not start in a known chat, and a run of one that does not exist", async () => {
    const kiko = await connect("rpc-pipelines-refused@test");
    expect(await kiko.fails("pipeline.upsert", { pipeline: { name: "Gate", steps: [{ kind: "approval", note: "?" }] } })).toEqual({
      code: "request_failed",
      message: "pipeline_first_step_must_be_channel",
    });
    expect(await kiko.fails("pipeline.upsert", { pipeline: { name: "Lost", steps: [{ kind: "channel", channelId: "nope", instructions: "x" }] } })).toEqual({
      code: "request_failed",
      message: "pipeline_unknown_channel:nope",
    });
    expect(await kiko.fails("pipeline.run", { pipelineId: "nope" })).toEqual({ code: "request_failed", message: "pipeline_not_found_or_disabled:nope" });
    expect(await kiko.call("pipeline.list")).toEqual([]);
    kiko.close();
  });
});

describe("queued notification RPCs", () => {
  it("lists the notifications waiting for a device and empties the queue on flush", async () => {
    const kiko = await connect("rpc-notifications@test");
    await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.gen(function* () {
          const push = yield* Push;
          yield* push.enqueue("Build failed", "main is red", "urgent");
          yield* push.enqueue("Invoice paid", "INV-7", "normal");
        }),
      ),
    );
    const queued = (await kiko.call("notifications.list")) as Array<{ title: string }>;
    expect(queued.map((item) => item.title).sort()).toEqual(["Build failed", "Invoice paid"]);
    const flushed = (await kiko.call("notifications.flush")) as { flushed: number; items: Array<{ title: string }> };
    expect(flushed.flushed).toBe(2);
    expect(flushed.items.map((item) => item.title).sort()).toEqual(["Build failed", "Invoice paid"]);
    expect(await kiko.call("notifications.list")).toEqual([]);
    kiko.close();
  });
});

describe("routine RPCs", () => {
  it("keeps the built-in heartbeat and morning brief in step with the owner's settings", async () => {
    const kiko = await connect("rpc-proactive@test");
    const off = (await kiko.call("proactive.sync")) as { heartbeat: { id: string; enabled: boolean }; morningBrief: { id: string; enabled: boolean } };
    expect(off).toMatchObject({ heartbeat: { id: "builtin:heartbeat", enabled: false }, morningBrief: { id: "builtin:morning_brief", enabled: false } });
    await kiko.call("settings.update", { patch: { proactiveHeartbeat: true } });
    expect(await kiko.call("proactive.sync")).toMatchObject({ heartbeat: { id: "builtin:heartbeat", enabled: true } });
    kiko.close();
  });

  it("refuses a schedule it cannot parse", async () => {
    const kiko = await connect("rpc-routine-invalid@test");
    const routine = { name: "Bad", schedule: "not cron", scheduleType: "cron" as const, prompt: "p", checkScript: null, quietIfUnchanged: false, enabled: true };
    expect(await kiko.fails("routine.upsert", { routine })).toEqual({ code: "request_failed", message: "invalid_cron:not cron" });
    expect((await kiko.call("routine.list")).map((held) => held.name)).not.toContain("Bad");
    kiko.close();
  });

  it("stops a run that is waiting on the owner, records it as skipped and refreshes the schedules", async () => {
    const asks = fauxAssistantMessage([fauxToolCall("ask_owner", { kind: "question", question: "Which city?" })], { stopReason: "toolUse" });
    const kiko = await connect("rpc-routine-stop@test", [asks]);
    await until(async () => {
      await kiko.call("notes.read", { all: true });
      return kiko.events.find((event) => event.event === "notes.sync");
    }, "the app event subscription");
    const routine = (await kiko.call("routine.upsert", {
      routine: { name: "Weather", schedule: "0 7 * * *", scheduleType: "cron", prompt: "What is the weather?", checkScript: null, quietIfUnchanged: false, enabled: true },
    })) as { id: string };
    await kiko.call("routine.runNow", { routineId: routine.id });
    const running = await until(async () => {
      const runs = (await kiko.call("routine.runs", { routineId: routine.id })) as Array<{ id: string; status: string }>;
      return runs.find((run) => run.status === "running");
    }, "a running run");
    const mark = await marker(kiko, "before-stop");

    expect(await kiko.call("routine.stopRun", { routineId: routine.id })).toEqual({ stopped: true, routineId: routine.id, runId: running.id });
    expect(await kiko.call("routine.runs", { routineId: routine.id })).toEqual([expect.objectContaining({ id: running.id, status: "skipped", summary: "Stopped by user" })]);
    await kiko.until(
      () => kiko.events.find((event) => event.seq > mark.seq && event.event === "domain.changed" && event.payload.domain === "schedules" && event.payload.action === "refresh" && event.payload.id === routine.id),
      "a schedules refresh after the stop",
    );
    expect(await kiko.call("routine.stopRun", { routineId: routine.id })).toEqual({ stopped: false, routineId: routine.id });
    kiko.close();
  });

  it("stops a run that has not woken a chat yet, and refreshes the schedules", async () => {
    const kiko = await connect("rpc-routine-stop-early@test");
    await until(async () => {
      await kiko.call("notes.read", { all: true });
      return kiko.events.find((event) => event.event === "notes.sync");
    }, "the app event subscription");
    const routine = (await kiko.call("routine.upsert", {
      routine: { name: "Digest", schedule: "0 7 * * *", scheduleType: "cron", prompt: "Digest", checkScript: null, quietIfUnchanged: false, enabled: true },
    })) as { id: string };
    const runId = await runInDurableObject(kiko.stub, (instance: TockDO) => instance.domain.runPromise(Routines.use((routines) => routines.startRun(routine.id))));
    const mark = await marker(kiko, "before-stop");

    expect(await kiko.call("routine.stopRun", { routineId: routine.id, runId })).toEqual({ stopped: true, routineId: routine.id, runId });
    expect(await kiko.call("routine.runs", { routineId: routine.id })).toEqual([expect.objectContaining({ id: runId, status: "skipped" })]);
    await kiko.until(
      () => kiko.events.find((event) => event.seq > mark.seq && event.event === "domain.changed" && event.payload.domain === "schedules" && event.payload.action === "refresh" && event.payload.id === routine.id),
      "a schedules refresh after the stop",
    );
    kiko.close();
  });
});
