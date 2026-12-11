import { env as testEnv, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { requestedModel, SessionOps } from "../src/do/SessionOps.js";
import type { WorkerEnv } from "../src/worker-env.js";

const env = testEnv as unknown as WorkerEnv;

const failure = <A, E>(exit: Exit.Exit<A, E>): E => {
  if (Exit.isSuccess(exit)) throw new Error("expected a failure");
  const found = exit.cause.reasons.find((reason) => reason._tag === "Fail");
  if (!found || found._tag !== "Fail") throw new Error(`expected a typed failure, got ${String(exit.cause)}`);
  return found.error;
};

const exitOf = <A, E>(name: string, use: (ops: SessionOps["Service"]) => Effect.Effect<A, E>) => {
  const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName(name));
  return runInDurableObject(stub, (instance: TockDO) => instance.domain.runPromise(Effect.exit(SessionOps.use(use))));
};

describe("SessionOps failures are typed", () => {
  it("refuses a model spec it cannot parse, for a session and for the owner's settings", async () => {
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName("ops-configure-spec@test"));
    const named = await runInDurableObject(stub, (instance: TockDO) => instance.domain.runPromise(Effect.exit(requestedModel("no-provider"))));
    expect(failure(named)).toMatchObject({
      _tag: "InvalidModelSpec",
      message: "invalid_model_spec",
    });
    expect(failure(await exitOf("ops-settings-spec@test", (ops) => ops.updateSettings({ backgroundModel: "no-provider" })))).toMatchObject({
      _tag: "InvalidModelSpec",
      message: "invalid_model_spec",
    });
  });

  it("refuses a setting the store does not allow", async () => {
    expect(failure(await exitOf("ops-settings-invalid@test", (ops) => ops.updateSettings({ timezone: "Mars/Olympus" })))).toMatchObject({
      _tag: "InvalidSetting",
      field: "timezone",
    });
  });

  it("fails with pi's error for a session pi does not have", async () => {
    expect(failure(await exitOf("ops-configure-missing@test", (ops) => ops.configure("424242", { thinkingLevel: "low" })))).toMatchObject({
      _tag: "PiError",
    });
  });

  it("refuses a backup that is not one", async () => {
    expect(failure(await exitOf("ops-backup@test", (ops) => ops.importBackup(new TextEncoder().encode("not a zip"))))).toMatchObject({
      _tag: "InvalidBackup",
    });
  });
});
