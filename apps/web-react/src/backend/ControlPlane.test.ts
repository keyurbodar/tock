// @vitest-environment happy-dom
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import { describe, expect, it } from "vitest"
import { ControlPlane, ControlPlaneError, layer } from "./ControlPlane"

interface Seen {
  readonly method: string
  readonly url: string
  readonly authorization: string | undefined
  readonly body: unknown
}

/** A control plane on the other end of `HttpClient`: `answer` maps each request to a Response. */
const server = (answer: (request: Seen) => Response | "network") => {
  const seen: Seen[] = []
  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const body = request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : undefined
      const entry = { method: request.method, url: url.pathname, authorization: request.headers.authorization, body }
      seen.push(entry)
      const response = answer(entry)
      if (response === "network")
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, description: "offline" }),
        })
      return HttpClientResponse.fromWeb(request, response)
    }),
  )
  return { seen, layer: layer.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client))) }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const run = <A, E>(fake: ReturnType<typeof server>, program: Effect.Effect<A, E, ControlPlane>) =>
  Effect.runPromiseExit(program.pipe(Effect.provide(fake.layer)))

const failure = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error : undefined

const connected = {
  backendOrigin: "https://kiko.user.workers.dev//",
  accessKey: "key-1",
  cfAccountId: "acct",
  cfSubdomain: "user",
  workerName: "yuki",
  r2Enabled: true,
  maxFileBytes: 1024,
  deployedVersion: "0.3.0",
  latestVersion: "0.4.0",
  updateAvailable: true,
  updatedAt: 1,
}

const job = { id: "job 1", state: "uploading", step: "upload", startedAt: 1, updatedAt: 2 }

describe("ControlPlane.health", () => {
  it("reads the deployed build and release", async () => {
    const health = { webBuildId: "build-2", latestServerVersion: "0.4.0", cfOAuthClientId: "client", cfOAuthRedirectUri: "https://x/cb" }
    const fake = server(() => json(health))
    const exit = await run(fake, Effect.flatMap(ControlPlane, (control) => control.health))
    expect(exit).toEqual(Exit.succeed(health))
    expect(fake.seen.map((r) => `${r.method} ${r.url}`)).toEqual(["GET /api/control/health"])
  })

  it("fails as a control-plane error with the status when refused or malformed", async () => {
    const refused = await run(server(() => json({}, 502)), Effect.flatMap(ControlPlane, (control) => control.health))
    expect(failure(refused)).toMatchObject({ _tag: "ControlPlaneError", operation: "health", status: 502 })
    const malformed = await run(server(() => json({ webBuildId: 3 })), Effect.flatMap(ControlPlane, (control) => control.health))
    expect(failure(malformed)).toMatchObject({ _tag: "ControlPlaneError", operation: "health" })
    expect(failure(malformed)).not.toHaveProperty("status")
    const offline = await run(server(() => "network"), Effect.flatMap(ControlPlane, (control) => control.health))
    expect(failure(offline)).toBeInstanceOf(ControlPlaneError)
  })
})

describe("ControlPlane.backend", () => {
  it("asks with the user's token and stamps the answer with that user, trimming the origin", async () => {
    const fake = server(() => json({ connected: true, backend: connected }))
    const exit = await run(fake, Effect.flatMap(ControlPlane, (control) => control.backend("jwt-1", "user_1")))
    expect(exit).toEqual(
      Exit.succeed(
        Option.some({
          backendOrigin: "https://kiko.user.workers.dev",
          accessKey: "key-1",
          clerkUserId: "user_1",
          cfAccountId: "acct",
          cfSubdomain: "user",
          workerName: "yuki",
          r2Enabled: true,
          maxFileBytes: 1024,
          deployedVersion: "0.3.0",
          latestVersion: "0.4.0",
          updateAvailable: true,
          updatedAt: 1,
        }),
      ),
    )
    expect(fake.seen).toEqual([{ method: "GET", url: "/api/control/backend", authorization: "Bearer jwt-1", body: undefined }])
  })

  it("answers none when no backend is connected", async () => {
    const exit = await run(server(() => json({ connected: false })), Effect.flatMap(ControlPlane, (control) => control.backend("jwt", "u")))
    expect(exit).toEqual(Exit.succeed(Option.none()))
  })

  it("fails with the status when refused", async () => {
    const exit = await run(server(() => json({}, 401)), Effect.flatMap(ControlPlane, (control) => control.backend("jwt", "u")))
    expect(failure(exit)).toMatchObject({ _tag: "ControlPlaneError", operation: "backend", status: 401 })
  })
})

describe("ControlPlane connect jobs", () => {
  it("reads a job with the user's token", async () => {
    const fake = server(() => json(job))
    const exit = await run(fake, Effect.flatMap(ControlPlane, (control) => control.job("jwt", "job 1")))
    expect(exit).toEqual(Exit.succeed(job))
    expect(fake.seen).toEqual([{ method: "GET", url: "/api/control/jobs/job%201", authorization: "Bearer jwt", body: undefined }])
    const gone = await run(server(() => json({}, 404)), Effect.flatMap(ControlPlane, (control) => control.job("jwt", "job 1")))
    expect(failure(gone)).toMatchObject({ operation: "job", status: 404 })
  })

  it("posts the chosen account and a retry", async () => {
    const fake = server(() => new Response(null, { status: 204 }))
    const exit = await run(
      fake,
      Effect.gen(function* () {
        const control = yield* ControlPlane
        yield* control.chooseAccount("jwt", "job 1", "acct-2")
        yield* control.retryJob("jwt", "job 1")
      }),
    )
    expect(exit).toEqual(Exit.void)
    expect(fake.seen).toEqual([
      { method: "POST", url: "/api/control/jobs/job%201/account", authorization: "Bearer jwt", body: { accountId: "acct-2" } },
      { method: "POST", url: "/api/control/jobs/job%201/retry", authorization: "Bearer jwt", body: {} },
    ])
  })

  it("fails a refused post with its operation and status", async () => {
    const refused = server(() => json({ error: "conflict" }, 409))
    const choose = await run(refused, Effect.flatMap(ControlPlane, (control) => control.chooseAccount("jwt", "j", "a")))
    const retry = await run(refused, Effect.flatMap(ControlPlane, (control) => control.retryJob("jwt", "j")))
    expect(failure(choose)).toMatchObject({ operation: "chooseAccount", status: 409 })
    expect(failure(retry)).toMatchObject({ operation: "retryJob", status: 409 })
  })
})
