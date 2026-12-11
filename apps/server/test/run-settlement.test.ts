import type { ConversationView } from "@earendil-works/pi-durable";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";
import { Routines } from "../src/automation/Routines.js";
import { Threads } from "../src/channels/Threads.js";
import { DoInstance } from "../src/do/DoInstance.js";
import { DoState } from "../src/do/DoState.js";
import { McpIdle } from "../src/do/McpIdle.js";
import * as RunSettlement from "../src/do/RunSettlement.js";
import { SessionOps } from "../src/do/SessionOps.js";
import { StreamHub } from "../src/do/StreamHub.js";
import { DoStorage } from "../src/platform/DoStorage.js";
import { DoTasks } from "../src/platform/DoTasks.js";
import { Guards } from "../src/runtime/Guards.js";
import { Subagents } from "../src/runtime/Subagents.js";
import { doState } from "./support/hub-fakes.js";

/** RunSettlement on fakes whose transcript read fails, recording what it announces and warns. */
function settlement() {
  const warnings: string[] = [];
  const announced: string[] = [];
  const layer = RunSettlement.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(DoStorage, { sql: {} } as never),
        Layer.succeed(
          DoInstance,
          DoInstance.of({
            ctx: {} as never,
            harness: { session: () => ({ messages: () => Promise.reject(new Error("transcript unreadable")) }) } as never,
            lifecycle: { start: async () => undefined },
            owner: () => "o",
          }),
        ),
        Layer.succeed(DoState, doState(warnings)),
        Layer.succeed(StreamHub, {
          observeRuns: () => Effect.void,
          announce: (event: string) => Effect.sync(() => void announced.push(event)),
        } as never),
        Layer.succeed(Threads, {} as never),
        Layer.succeed(Guards, {} as never),
        Layer.succeed(Subagents, { getByConversationId: () => Effect.undefined } as never),
        Layer.succeed(Routines, {} as never),
        Layer.succeed(SessionOps, {} as never),
        Layer.succeed(DoTasks, { fork: <A, E>(effect: Effect.Effect<A, E>) => Effect.asVoid(effect) } as never),
        Layer.succeed(McpIdle, {} as never),
      ),
    ),
  );
  return { warnings, announced, layer };
}

const idle = { docs: { "pi.live": {} } } as unknown as ConversationView;

describe("settling a finished turn", () => {
  it("warns under the session's settle key when the transcript cannot be read, and settles nothing", async () => {
    const { warnings, announced, layer } = settlement();
    await Effect.runPromise(RunSettlement.RunSettlement.use((runs) => runs.observe("s1", idle)).pipe(Effect.provide(layer)));
    expect(announced).toEqual(["session.status"]);
    expect(warnings).toEqual(["settleTurn:s1"]);
  });
});
