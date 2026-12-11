import { env, runInDurableObject } from "cloudflare:test"
import * as Exit from "effect/Exit"
import { describe, expect, it } from "vitest"
import type { TockDO } from "../src/do/index.js"
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js"
import { Settings } from "../src/storage/Settings.js"
import type { WorkerEnv } from "../src/worker-env.js"
import { testSeed } from "./support/domain.js"

const testEnv = env as unknown as WorkerEnv

describe("Settings clock times", () => {
  it("keeps a valid time trimmed, clears an empty one, and refuses one that is not a clock time", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`settings-clock-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>
    await runInDurableObject(stub, async (_instance, state) => {
      const domain = makeDomainRuntime(testSeed({ ctx: state, env: testEnv }))
      const settings = domain.runSync(Settings)
      expect(await domain.runPromise(settings.update({ quietHoursStart: " 22:30 ", morningBriefTime: "07:05" }))).toMatchObject({ quietHoursStart: "22:30", morningBriefTime: "07:05" })
      const refused = await domain.runPromiseExit(settings.update({ quietHoursEnd: "25:99" }))
      expect(Exit.isFailure(refused) ? refused.cause.reasons.find((reason) => reason._tag === "Fail")?.error : undefined).toMatchObject({ _tag: "InvalidSetting", field: "time", value: "25:99" })
      expect(await domain.runPromise(settings.update({ morningBriefTime: "" }))).toMatchObject({ quietHoursStart: "22:30", morningBriefTime: null })
    })
  })
})
