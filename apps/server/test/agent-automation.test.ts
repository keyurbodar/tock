import { runInDurableObject } from "cloudflare:test";
import { newChatId } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import { Webhooks } from "../src/automation/Webhooks.js";
import type { TockDO } from "../src/do/index.js";
import { scriptedAgent, toolOutcomes, type ToolOutcome } from "./support/agent.js";
import { connect, until } from "./support/rpc.js";

const field = <T>(outcome: ToolOutcome | undefined, key: string) => (outcome!.value as Record<string, T>)[key]!;

describe("the automation tools", () => {
  it("schedule, list and cancel a follow-up for the chat that asked", async () => {
    const kiko = await connect(
      "agent-followups@test",
      scriptedAgent({
        "remind me": [
          () => ({ name: "schedule_followup", args: { delaySeconds: 3600, note: "Check flight prices" } }),
          () => ({ name: "schedule_followup", args: { action: "list" } }),
          (done) => ({ name: "schedule_followup", args: { action: "cancel", scheduleId: field<string>(done[0], "scheduleId") } }),
          (done) => ({ name: "schedule_followup", args: { action: "cancel", scheduleId: field<string>(done[0], "scheduleId") } }),
          () => ({ name: "schedule_followup", args: { action: "list" } }),
          () => ({ name: "schedule_followup", args: { runAt: "whenever", note: "Never" } }),
        ],
      }),
    );
    const main = newChatId();
    await kiko.call("chat.send", { sessionId: main, text: "remind me" });
    const [scheduled, listed, cancelled, again, emptied, invalid] = toolOutcomes(await kiko.reply(main, "done: remind me"));
    const scheduleId = field<string>(scheduled, "scheduleId");
    expect(scheduleId).toMatch(/\S/);
    expect(field<unknown[]>(listed, "followups")).toEqual([expect.objectContaining({ id: scheduleId, note: "Check flight prices" })]);
    expect(cancelled!.value).toEqual({ cancelled: true, scheduleId });
    expect(again!.value).toEqual({ cancelled: false, scheduleId });
    expect(field<unknown[]>(emptied, "followups")).toEqual([]);
    expect(invalid).toMatchObject({ isError: true, value: expect.stringContaining("whenever") });
    kiko.close();
  }, 60_000);

  it("manage a webhook and read its delivery errors", async () => {
    const kiko = await connect(
      "agent-webhooks@test",
      scriptedAgent({
        "add the github hook": [
          () => ({ name: "webhook", args: { action: "upsert", id: "github", name: "GitHub pushes", enabled: true } }),
          () => ({ name: "webhook", args: { action: "list" } }),
        ],
        "check the github hook": [
          () => ({ name: "webhook", args: { action: "errors", id: "github" } }),
          () => ({ name: "webhook", args: { action: "delete", id: "github" } }),
          () => ({ name: "webhook", args: { action: "delete", id: "github" } }),
          () => ({ name: "webhook", args: { action: "list" } }),
        ],
      }),
    );
    const main = newChatId();
    await kiko.call("chat.send", { sessionId: main, text: "add the github hook" });
    const [upserted, listed] = toolOutcomes(await kiko.reply(main, "done: add the github hook"));
    expect(upserted!.value).toMatchObject({ id: "github", name: "GitHub pushes", enabled: true });
    expect(field<unknown[]>(listed, "webhooks")).toEqual([expect.objectContaining({ id: "github", name: "GitHub pushes" })]);

    await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(Webhooks.use((webhooks) => webhooks.recordError({ hookId: "github", deliveryId: "delivery-1", error: "filter threw: bad payload" }))),
    );
    await kiko.call("chat.send", { sessionId: main, text: "check the github hook" });
    const [errors, deleted, deletedAgain, emptied] = toolOutcomes(await kiko.reply(main, "done: check the github hook")).slice(2);
    expect(field<unknown[]>(errors, "errors")).toEqual([expect.objectContaining({ hookId: "github", deliveryId: "delivery-1", error: "filter threw: bad payload" })]);
    expect(deleted!.value).toEqual({ deleted: true, id: "github" });
    expect(deletedAgain!.value).toEqual({ deleted: false, id: "github" });
    expect(field<unknown[]>(emptied, "webhooks")).toEqual([]);
    kiko.close();
  }, 60_000);

  it("run a pipeline to its approval step, resume it, and refuse what cannot run", async () => {
    let pipelineId = "";
    let runId = "";
    const kiko = await connect(
      "agent-pipelines@test",
      scriptedAgent({
        "run the review": [
          () => ({ name: "pipeline", args: { action: "list" } }),
          () => ({ name: "pipeline", args: { action: "run", pipelineId, input: "Lisbon in May" } }),
        ],
        "approve the review": [
          () => ({ name: "pipeline", args: { action: "resume", runId, approved: true, note: "Looks good" } }),
          () => ({ name: "pipeline", args: { action: "resume", runId, approved: true } }),
          () => ({ name: "pipeline", args: { action: "run", pipelineId: "pipeline_missing" } }),
          () => ({ name: "pipeline", args: { action: "resume", runId: "run_missing", approved: false } }),
        ],
      }),
    );
    const research = newChatId();
    await kiko.call("chat.send", { sessionId: research, text: "research channel" });
    await kiko.reply(research, "done: research channel");
    const saved = (await kiko.call("pipeline.upsert", {
      pipeline: { name: "Trip review", steps: [{ kind: "channel", channelId: research, instructions: "Draft the itinerary" }, { kind: "approval", note: "Approve the itinerary" }] },
    })) as { id: string };
    pipelineId = saved.id;

    const main = newChatId();
    await kiko.call("chat.send", { sessionId: main, text: "run the review" });
    const [listed, started] = toolOutcomes(await kiko.reply(main, "done: run the review"));
    expect(field<unknown[]>(listed, "pipelines")).toEqual([expect.objectContaining({ id: pipelineId, name: "Trip review" })]);
    expect(started!.value).toMatchObject({ pipelineId, inputText: "Lisbon in May" });
    runId = field<string>(started, "id");
    await until(async () => {
      const runs = (await kiko.call("pipeline.runs", { pipelineId })) as readonly { id: string; status: string }[];
      return runs.find((run) => run.id === runId && run.status === "waiting_approval");
    }, "the run to pause for approval");

    await kiko.call("chat.send", { sessionId: main, text: "approve the review" });
    const [resumed, resumedAgain, missingPipeline, missingRun] = toolOutcomes(await kiko.reply(main, "done: approve the review")).slice(2);
    expect(resumed!.value).toMatchObject({ id: runId, pipelineId, status: "done" });
    expect(resumedAgain).toMatchObject({ isError: true, value: expect.stringContaining("pipeline_run_not_waiting_approval:done") });
    expect(missingPipeline).toMatchObject({ isError: true, value: expect.stringContaining("pipeline_missing") });
    expect(missingRun).toMatchObject({ isError: true, value: expect.stringContaining("run_missing") });
    kiko.close();
  }, 60_000);

  it("say why an email could not be sent or answered", async () => {
    const kiko = await connect(
      "agent-email@test",
      scriptedAgent({
        "email ada": [
          () => ({ name: "send_email", args: { to: "ada@example.test", subject: "Lisbon", body: "Flights are booked." } }),
          () => ({ name: "send_email", args: { replyToLatest: true, body: "Thanks!" } }),
        ],
      }),
    );
    const main = newChatId();
    await kiko.call("chat.send", { sessionId: main, text: "email ada" });
    const [sent, replied] = toolOutcomes(await kiko.reply(main, "done: email ada"));
    expect(sent).toMatchObject({ isError: true, value: { ok: false, error: "email_sending_not_configured" } });
    expect(replied).toMatchObject({ isError: true, value: { ok: false, error: "no_inbound_email_to_reply" } });
    kiko.close();
  }, 60_000);
});
