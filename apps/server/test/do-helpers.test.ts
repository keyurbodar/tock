import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { isMissingPiSessionError, pi, PiError } from "../src/do/DoInstance.js";
import { promised } from "../src/do/handlers/failure.js";
import { inputText, publicEntries } from "../src/do/stream-diff.js";

const failure = <A, E>(exit: Exit.Exit<A, E>): E => {
  if (Exit.isSuccess(exit)) throw new Error("expected a failure");
  const found = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  if (!found || found._tag !== "Fail") throw new Error("expected a typed failure, not a defect");
  return found.error;
};

describe("pi harness calls", () => {
  it("answers with what the promise resolves to", async () => {
    expect(await Effect.runPromise(pi(() => Promise.resolve(42)))).toBe(42);
  });

  it("fails with a PiError that keeps the rejection's message and code", async () => {
    const coded = Object.assign(new Error("Unknown pi session 7"), { code: "not_found" });
    const error = failure(await Effect.runPromiseExit(pi(() => Promise.reject(coded))));
    expect(error).toBeInstanceOf(PiError);
    expect(error).toMatchObject({ _tag: "PiError", message: "Unknown pi session 7", code: "not_found" });
    const plain = failure(await Effect.runPromiseExit(pi(() => Promise.reject("boom"))));
    expect(plain).toMatchObject({ _tag: "PiError", message: "boom" });
    expect(plain.code).toBeUndefined();
  });

  it("knows a conversation that pi no longer has", () => {
    for (const message of ["Unknown pi session 3", "Invalid pi session x", "Unknown conversation 9", "session not found"]) {
      expect(isMissingPiSessionError(new Error(message))).toBe(true);
    }
    expect(isMissingPiSessionError(new PiError({ message: "Unknown conversation 2" }))).toBe(true);
    expect(isMissingPiSessionError("Unknown pi session 4")).toBe(true);
    expect(isMissingPiSessionError(new Error("rate limited"))).toBe(false);
    expect(isMissingPiSessionError(undefined)).toBe(false);
  });
});

describe("promise work in a handler", () => {
  it("answers with the resolved value", async () => {
    expect(await Effect.runPromise(promised(() => Promise.resolve("ok")))).toBe("ok");
  });

  it("fails with an RpcFailure carrying the rejection's code, or request_failed", async () => {
    const coded = failure(await Effect.runPromiseExit(promised(() => Promise.reject(Object.assign(new Error("nope"), { code: "denied" })))));
    expect(coded).toMatchObject({ _tag: "RpcFailure", code: "denied", message: "nope" });
    const plain = failure(await Effect.runPromiseExit(promised(() => Promise.reject(new Error("broke")))));
    expect(plain).toMatchObject({ _tag: "RpcFailure", code: "request_failed", message: "broke" });
  });
});

describe("stream diffing", () => {
  it("drops pi's system entries and gives every entry a string id", () => {
    const entries = publicEntries([
      { id: 1, kind: "pi.user", model: [] },
      { id: 2, kind: "pi.system", model: [] },
      { id: "3", kind: "pi.assistant", model: [] },
    ] as never);
    expect(entries.map((entry) => entry.id)).toEqual(["1", "3"]);
    expect(entries.map((entry) => entry.kind)).toEqual(["pi.user", "pi.assistant"]);
  });

  it("reads the text of string or block content", () => {
    expect(inputText("hello")).toBe("hello");
    expect(inputText([{ type: "text", text: "a" }, { type: "image", data: "x" }, { type: "text", text: "b" }])).toBe("ab");
    expect(inputText(42)).toBe("");
  });
});
