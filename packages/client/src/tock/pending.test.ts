import { describe, expect, it } from "vitest";

import { dropPlaced, settleQueue, type Pending } from "./pending";

const sending = (id: string): Pending => ({ id, text: id, status: "sending" });
const queued = (id: string): Pending => ({ id, text: id, status: "queued" });
const placed = (id: string): Pending => ({ id, text: id, status: "placed" });
const send = (id: string) => ({ operationId: id, text: id });

describe("settleQueue", () => {
  it("an ack keeps a fresh send until the entries carry it, and a send still queued stays queued", () => {
    expect(settleQueue([sending("a")], [], { id: "a", fresh: true })).toEqual([placed("a")]);
    expect(settleQueue([sending("a")], [send("a")], { id: "a", fresh: true })).toEqual([queued("a")]);
  });

  it("a resend the server already had is dropped at once, since the entries already show it", () => {
    expect(settleQueue([sending("a")], [], { id: "a", fresh: false })).toEqual([]);
  });

  it("settles by id, never by position: a queued send that left the queue goes, the others stay in server order", () => {
    expect(settleQueue([queued("a"), queued("b"), sending("c")], [send("b")])).toEqual([queued("b"), sending("c")]);
  });

  it("Stop keeps queued sends: the queue in the abort reply restores them, and unacked sends survive", () => {
    expect(settleQueue([queued("a"), sending("b")], [send("a")])).toEqual([queued("a"), sending("b")]);
  });

  it("a reload restores queued sends from the server, beside the outbox", () => {
    expect(settleQueue([sending("outbox")], [send("held")])).toEqual([queued("held"), sending("outbox")]);
  });

  it("a placed send leaves when the server's authoritative queue does not hold it, since the turns carry it", () => {
    expect(settleQueue([placed("a"), queued("b")], [send("b")])).toEqual([queued("b")]);
  });
});

describe("dropPlaced", () => {
  it("a placed send leaves once the transcript moves, so its bubble is drawn from the entry and not twice", () => {
    const acked = settleQueue([sending("a")], [], { id: "a", fresh: true });
    expect(dropPlaced(acked)).toEqual([]);
  });

  it("a run that ended takes its placed send with it, and work that is really still pending stays", () => {
    expect(dropPlaced([placed("a"), queued("b"), sending("c")])).toEqual([queued("b"), sending("c")]);
  });
});
