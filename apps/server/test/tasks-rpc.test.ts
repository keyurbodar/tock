import { runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Deliverables } from "../src/storage/Deliverables.js";
import { Tasks } from "../src/storage/Tasks.js";
import { connect } from "./support/rpc.js";

type Listed = { readonly tasks: readonly { readonly title: string }[] };
type Decided = { readonly completedAt: number | null };
type DeliverableRows = { readonly deliverables: readonly unknown[] };

describe("tasks and deliverables over RPC", () => {
  it("lists tasks by channel and status, records the owner's decision, and deletes a task once", async () => {
    const kiko = await connect("tasks-rpc@test");
    const [flights, visa] = await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.flatMap(Tasks, (tasks) =>
          Effect.all([tasks.propose({ title: "Book Lisbon flights", channelId: "c1" }), tasks.propose({ title: "Renew visa", status: "to_do" })]),
        ),
      ),
    );
    const titles = (listed: unknown) => (listed as Listed).tasks.map((task) => task.title).sort();
    expect(titles(await kiko.call("task.list", { status: "all" }))).toEqual(["Book Lisbon flights", "Renew visa"]);
    expect(titles(await kiko.call("task.list", { channelId: "c1", status: "all" }))).toEqual(["Book Lisbon flights"]);

    const before = Date.now();
    const decided = (await kiko.call("task.decide", { taskId: flights.id, status: "completed" })) as Decided;
    expect(decided).toMatchObject({ id: flights.id, title: "Book Lisbon flights", status: "completed" });
    expect(decided.completedAt).toBeGreaterThanOrEqual(before);
    expect(titles(await kiko.call("task.list", { status: "completed" }))).toEqual(["Book Lisbon flights"]);
    expect(await kiko.fails("task.decide", { taskId: "task_missing", status: "completed" })).toEqual({ code: "request_failed", message: "task_not_found:task_missing" });

    expect(await kiko.call("task.delete", { taskId: visa.id })).toEqual({ deleted: true });
    expect(titles(await kiko.call("task.list", { status: "all" }))).toEqual(["Book Lisbon flights"]);
    expect(await kiko.call("task.delete", { taskId: visa.id })).toEqual({ deleted: false });
    kiko.close();
  }, 30_000);

  it("lists a task's deliverables and deletes one once", async () => {
    const kiko = await connect("deliverables-rpc@test");
    const published = await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.gen(function* () {
          const task = yield* (yield* Tasks).propose({ title: "Plan the trip", channelId: "c1" });
          const deliverables = yield* Deliverables;
          const itinerary = yield* deliverables.publish({ taskId: task.id, channelId: "c1", kind: "workspace", refId: "/workspace/itinerary.md", title: "Itinerary" });
          yield* deliverables.publish({ channelId: "c2", kind: "file", refId: "file_1", title: "Unrelated" });
          return { taskId: task.id, itinerary };
        }),
      ),
    );
    const listed = (await kiko.call("deliverable.list", { taskId: published.taskId })) as DeliverableRows;
    expect(listed.deliverables).toEqual([expect.objectContaining({ id: published.itinerary.id, title: "Itinerary", kind: "workspace", refId: "/workspace/itinerary.md" })]);

    expect(await kiko.call("deliverable.delete", { deliverableId: published.itinerary.id })).toEqual({ deleted: true });
    expect(await kiko.call("deliverable.list", { taskId: published.taskId })).toEqual({ deliverables: [] });
    expect(await kiko.call("deliverable.delete", { deliverableId: published.itinerary.id })).toEqual({ deleted: false });
    kiko.close();
  }, 30_000);
});
