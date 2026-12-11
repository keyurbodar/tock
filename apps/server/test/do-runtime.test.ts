import { runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import type { TockDO } from "../src/do/index.js";
import { DomainEvents } from "../src/platform/DomainEvents.js";
import { connect, until } from "./support/rpc.js";

describe("the DO runtime's DomainEvents", () => {
  it("announces domain.changed to connected clients with a pi session resolved to its thread", async () => {
    const kiko = await connect("do-runtime-domain-events@test");
    await kiko.call("owner.get");
    const threadId = await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.gen(function* () {
          const threadId = yield* Threads.use((threads) => threads.thread("pi-session-7"));
          const events = yield* DomainEvents;
          yield* events.changed("files", { action: "upsert", id: "f-session", channelId: "pi-session-7" });
          yield* events.changed("files", { action: "upsert", id: "f-unknown", channelId: "no-such-session" });
          yield* events.changed("files", { action: "delete", id: "f-none", channelId: null });
          yield* events.changed("files", { action: "upsert", id: "f-absent" });
          return threadId;
        }),
      ),
    );
    const changed = () => kiko.events.flatMap((event) => (event.event === "domain.changed" && event.payload.domain === "files" ? [event.payload] : []));
    await until(() => (changed().length >= 4 ? true : undefined), "four domain.changed announcements");
    expect(changed()).toEqual([
      { domain: "files", action: "upsert", id: "f-session", channelId: threadId },
      { domain: "files", action: "upsert", id: "f-unknown", channelId: "no-such-session" },
      { domain: "files", action: "delete", id: "f-none", channelId: null },
      { domain: "files", action: "upsert", id: "f-absent" },
    ]);
    kiko.close();
  });
});
