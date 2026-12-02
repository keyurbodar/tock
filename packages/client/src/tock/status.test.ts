import { describe, expect, it } from "vitest";

import type { Pending } from "./pending";
import { chatStatus, isWorking } from "./status";

const pending = (status: Pending["status"]): Pending => ({ id: status, text: status, status });

describe("isWorking", () => {
  it("counts a live run, a queued send and a placed send as work", () => {
    expect(isWorking({ run: {}, pending: [] }, true)).toBe(true);
    expect(isWorking({ pending: [pending("queued")] }, true)).toBe(true);
    expect(isWorking({ pending: [pending("placed")] }, true)).toBe(true);
  });

  it("keeps an offline outbox send from claiming the chat is working, and says idle once the run and the sends are gone", () => {
    expect(isWorking({ pending: [pending("sending")] }, false)).toBe(false);
    expect(isWorking({ pending: [pending("sending")] }, true)).toBe(true);
    expect(isWorking({ pending: [] }, true)).toBe(false);
    expect(isWorking(undefined, true)).toBe(false);
  });
});

describe("chatStatus", () => {
  it("answers idle the moment the run ends, without any list refresh", () => {
    expect(chatStatus({ needs: null, asks: false, working: false, error: null })).toBe("idle");
  });

  it("puts a question first, then work, then a failure", () => {
    expect(chatStatus({ needs: "Which branch?", asks: false, working: true, error: "boom" })).toBe("needs");
    expect(chatStatus({ needs: null, asks: true, working: true, error: null })).toBe("needs");
    expect(chatStatus({ needs: null, asks: false, working: true, error: "boom" })).toBe("working");
    expect(chatStatus({ needs: null, asks: false, working: false, error: "boom" })).toBe("failed");
  });
});
