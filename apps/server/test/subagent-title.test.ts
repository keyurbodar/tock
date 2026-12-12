import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { kikoToolsDeps, type KikoContext } from "../src/do/context.js";
import type { TockDO } from "../src/do/index.js";
import { Plugins } from "../src/mcp/Plugins.js";
import { Subagents } from "../src/runtime/Subagents.js";
import { createCoreTools } from "../src/runtime/tools/core.js";
import type { KikoToolsDeps } from "../src/runtime/tools/helpers.js";
import { Settings } from "../src/storage/Settings.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { domainOf, skillsWith } from "./support/domain.js";

const testEnv = env as unknown as Env;

const spawnedTitle = (name: string, task: string) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (instance, state) => {
    const domain = domainOf(instance);
    const subagents = domain.runSync(Subagents);
    const tools = createCoreTools({
      ...kikoToolsDeps((instance as unknown as { kikoCtx: KikoContext }).kikoCtx),
      domain,
      skills: skillsWith(state).view,
      subagents,
      plugins: domain.runSync(Plugins),
      settings: domain.runSync(Settings),
      getChannelForSession: () => Effect.undefined,
    } as unknown as KikoToolsDeps);
    const prompts: string[] = [];
    await tools.find((t) => t.name === "spawn_subagent")!.execute(
      { task } as never,
      {
        taskId: `sub-${name}`,
        conversationId: "root",
        readSignal: async () => undefined,
        commit: async () => 601,
        conversation: async () => ({
          submit: async (payload: { content: string }) => {
            prompts.push(payload.content);
            return {};
          },
        }),
      } as never,
      { abortSignal: new AbortController().signal } as never,
    );
    const record = domain.runSync(subagents.getByTaskId(`sub-${name}`));
    domain.runSync(subagents.release(`sub-${name}`, { status: "completed", summary: "done" }));
    return { record: record?.title, prompt: prompts[0] ?? "" };
  });
};

describe("spawn_subagent without a title", () => {
  it("names the subagent after the task's first sentence, without markdown", async () => {
    const titled = await spawnedTitle("subagent-title-sentence", "## **Audit** `auth.ts` for token leaks. Then report back.\nMore detail here.");
    expect(titled.record).toBe("Audit auth.ts for token leaks");
    expect(titled.prompt).toContain("[Subagent worker: Audit auth.ts for token leaks]");
  });

  it("keeps a long first sentence to six words", async () => {
    const titled = await spawnedTitle("subagent-title-words", "Compare every pricing page across our three competitor websites carefully");
    expect(titled.record).toBe("Compare every pricing page across our");
  });

  it("falls back to a plain name when the task has no words", async () => {
    const titled = await spawnedTitle("subagent-title-empty", "\n  ***  \n");
    expect(titled.record).toBe("Subagent");
  });
});
