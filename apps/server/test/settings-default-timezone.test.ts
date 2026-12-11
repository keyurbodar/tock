import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { Settings } from "../src/storage/Settings.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { testSeed } from "./support/domain.js";

const testEnv = env as unknown as WorkerEnv;

const firstBootTimezone = (name: string, configured: string) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), async (_instance, state) => {
    await state.storage.deleteAll();
    const domain = makeDomainRuntime(testSeed({ ctx: state, env: { ...testEnv, DEFAULT_TIMEZONE: configured } }));
    return (await domain.runPromise(Settings.use((settings) => settings.get()))).timezone;
  });

describe("the owner's default timezone", () => {
  it("starts from the deployment's configured timezone, and from UTC when that zone does not exist", async () => {
    expect(await firstBootTimezone("default-timezone-valid@test", " Asia/Kolkata ")).toBe("Asia/Kolkata");
    expect(await firstBootTimezone("default-timezone-invalid@test", "Mars/Olympus_Mons")).toBe("UTC");
  });
});
