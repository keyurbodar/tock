import { env, runInDurableObject } from "cloudflare:test";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Workspace } from "../src/files/Workspace.js";
import { spillToolResult } from "../src/runtime/spillover.js";
import { createWebFetchExtension } from "../src/runtime/tools/webfetch.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as WorkerEnv;
const inDo = (body: (domain: ReturnType<typeof runtimeFor>) => Promise<void>) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`spill-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) => body(runtimeFor(state)));
};

describe("spillToolResult", () => {
  it("previews long strings in a spilled JSON result clipped, not whole", async () => {
    await inDo(async (domain) => {
      const workspace = domain.runSync(Workspace);
      const note = "n".repeat(5_000);
      const raw = JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ id: i, note })));
      const outcome = await domain.runPromise(spillToolResult(workspace, raw));
      expect(outcome.spilled).toBe(true);
      const preview = outcome.spilled ? (outcome.envelope.preview as Array<{ id: number; note: string }>) : [];
      expect(preview[0]!.id).toBe(0);
      expect(preview[0]!.note.length).toBeLessThan(note.length);
      expect(preview[0]!.note).toMatch(/\.\.\.\[\+\d+ chars\]$/);
    });
  });

  it("fails when the workspace has no room for another file", async () => {
    await inDo(async (domain) => {
      const workspace = domain.runSync(Workspace);
      for (let i = 0; i < 500; i++) await domain.runPromise(workspace.write(`/workspace/full/${i}.txt`, "x"));
      const exit = await domain.runPromiseExit(spillToolResult(workspace, "y".repeat(20_000)));
      expect(Exit.isFailure(exit) && exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error).toMatchObject({
        _tag: "WorkspaceLimit",
        reason: "file_count",
      });
    });
  });
});

describe("web_fetch", () => {
  it("returns an HTML page's title and readable text without its scripts and styles", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        "<html><head><title>Lisbon &amp; Porto</title><style>p{color:red}</style></head><body><script>steal()</script><p>Trams run every 8 minutes.</p></body></html>",
        { headers: { "content-type": "text/html; charset=utf-8" } },
      )) as typeof fetch;
    try {
      const tool = createWebFetchExtension().tools![0]!;
      const result = (await tool.execute({ url: "https://example.com/guide" } as never, {} as never, { abortSignal: new AbortController().signal } as never)) as {
        details: { ok: boolean; output: { title?: string; content: string } };
      };
      expect(result.details.ok).toBe(true);
      expect(result.details.output.title).toBe("Lisbon & Porto");
      expect(result.details.output.content).toContain("Trams run every 8 minutes.");
      expect(result.details.output.content).not.toContain("steal()");
      expect(result.details.output.content).not.toContain("color:red");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
