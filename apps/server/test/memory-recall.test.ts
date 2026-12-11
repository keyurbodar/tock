import { env, runInDurableObject } from "cloudflare:test";
import { createModels, fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Reports } from "../src/memory/Reports.js";
import { VaultKeyMissing } from "../src/storage/Vault.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { memoryRuntime, runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), (_instance, state) => run(state));

const fact = (content: string, keywords: string, channelId: string | null = null) => ({ kind: "fact" as const, content, keywords, channelId });
const sameVector = async (texts: readonly string[]) => texts.map(() => new Float32Array([1, 0, 0]));

describe("memory recall", () => {
  it("includes a fact saved after an earlier recall of the same query", () =>
    inDO("memory-recall-fresh@test", async (state) => {
      const { runtime, memory } = memoryRuntime(state);
      runtime.runSync(memory.applyBatch({ addItems: [fact("Deploys on Cloudflare Workers", "hosting")] }));
      expect(await runtime.runPromise(memory.renderQueryRecallHybrid("hosting", 5))).toContain("Deploys on Cloudflare Workers");
      runtime.runSync(memory.applyBatch({ addItems: [fact("Hosting budget is 50 dollars a month", "hosting")] }));
      expect(await runtime.runPromise(memory.renderQueryRecallHybrid("hosting", 5))).toContain("Hosting budget is 50 dollars a month");
    }));

  it("sees memory written by another writer once its caches are invalidated", () =>
    inDO("memory-recall-invalidate@test", async (state) => {
      const reader = memoryRuntime(state);
      const writer = memoryRuntime(state);
      expect(await reader.runtime.runPromise(reader.memory.renderQueryRecallHybrid("travel", 5))).not.toContain("Flies to Lisbon");
      writer.runtime.runSync(writer.memory.applyBatch({ addItems: [fact("Flies to Lisbon in March", "travel")] }));
      reader.runtime.runSync(reader.memory.invalidateCaches());
      expect(await reader.runtime.runPromise(reader.memory.renderQueryRecallHybrid("travel", 5))).toContain("Flies to Lisbon in March");
    }));

  it("keeps another channel's facts out of a channel's recall, with global facts in", () =>
    inDO("memory-recall-channels@test", async (state) => {
      const { runtime, memory } = memoryRuntime(state, sameVector);
      await runtime.runPromise(
        memory.applyBatchWithEmbeddings({
          addItems: [fact("Sales pipeline review on Mondays", "meeting", "ch-sales"), fact("Standup at nine", "meeting")],
        }),
      );
      const hits = await runtime.runPromise(memory.searchHybrid("meeting", 10, "ch-eng"));
      expect(hits.map((item) => item.content)).toEqual(["Standup at nine"]);
    }));

  it("saves nothing when the facts cannot be embedded", () =>
    inDO("memory-embed-fails@test", async (state) => {
      const { runtime, memory } = memoryRuntime(state, async () => {
        throw new Error("embedding provider down");
      });
      const failure = await runtime.runPromise(Effect.flip(memory.applyBatchWithEmbeddings({ addItems: [fact("Prefers tea", "drink")] })));
      expect(failure).toMatchObject({ _tag: "EmbeddingFailed" });
      expect(runtime.runSync(memory.recent(10))).toEqual([]);
    }));

  it("fails consolidation when the transcript cannot be redacted or the facts cannot be embedded", () =>
    inDO("memory-consolidate-fails@test", async (state) => {
      const faux = fauxProvider();
      const models = createModels();
      models.setProvider(faux.provider);
      const reply = () => faux.setResponses([fauxAssistantMessage(JSON.stringify({ addItems: [{ kind: "fact", content: "Likes jazz", keywords: "music", scope: "global" }] }))]);

      const plain = memoryRuntime(state);
      reply();
      const noKey = await plain.runtime.runPromise(
        Effect.flip(plain.memory.consolidateWithModel(models, faux.getModel(), "sess-1", "User: I like jazz", () => Effect.fail(new VaultKeyMissing()))),
      );
      expect(noKey).toMatchObject({ _tag: "VaultKeyMissing" });

      const failingEmbedder = memoryRuntime(state, async () => {
        throw new Error("embedding provider down");
      });
      reply();
      const noEmbed = await failingEmbedder.runtime.runPromise(
        Effect.flip(failingEmbedder.memory.consolidateWithModel(models, faux.getModel(), "sess-2", "User: I like jazz")),
      );
      expect(noEmbed).toMatchObject({ _tag: "EmbeddingFailed" });
    }));
});

describe("reported items", () => {
  it("refuses to mark an item reported without a key", () =>
    inDO("reports-key@test", async (state) => {
      const failure = await runtimeFor(state).runPromise(Effect.flip(Reports.use((reports) => reports.markReported({ key: "   " }))));
      expect(failure).toMatchObject({ _tag: "ReportKeyRequired" });
    }));
});
