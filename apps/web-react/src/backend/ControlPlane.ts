import { CONTROL_API, ConnectedBackend, ConnectJob } from "@kiko/protocol"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientError from "effect/http/HttpClientError"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import type { StoredBackend } from "./BackendConfig"

/** `GET /api/control/health`: the deployed web build and backend release. */
export const ControlPlaneHealth = Schema.Struct({
  webBuildId: Schema.NullOr(Schema.String),
  latestServerVersion: Schema.String,
  cfOAuthClientId: Schema.String,
  cfOAuthRedirectUri: Schema.String,
})
export type ControlPlaneHealth = typeof ControlPlaneHealth.Type

/** `GET /api/control/backend`: the signed-in user's backend, if one is connected. */
const BackendResponse = Schema.Union([
  Schema.Struct({ connected: Schema.Literal(false) }),
  Schema.Struct({ connected: Schema.Literal(true), backend: ConnectedBackend }),
])

export class ControlPlaneError extends Schema.TaggedError<ControlPlaneError>()("ControlPlaneError", {
  operation: Schema.String,
  status: Schema.optionalKey(Schema.Number),
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const TIMEOUT = "15 seconds"

export class ControlPlane extends Context.Service<
  ControlPlane,
  {
    readonly health: Effect.Effect<ControlPlaneHealth, ControlPlaneError>
    /** The backend connected to the user the token belongs to, stamped with that user's id. */
    readonly backend: (token: string, clerkUserId: string) => Effect.Effect<Option.Option<StoredBackend>, ControlPlaneError>
    /** A connect job's state (C5). */
    readonly job: (token: string, jobId: string) => Effect.Effect<ConnectJob, ControlPlaneError>
    readonly chooseAccount: (token: string, jobId: string, accountId: string) => Effect.Effect<void, ControlPlaneError>
    /** Resumes a failed job from its failed step, without a new OAuth sign-in. */
    readonly retryJob: (token: string, jobId: string) => Effect.Effect<void, ControlPlaneError>
  }
>()("@kiko/web-react/backend/ControlPlane") {}

export const layer = Layer.effect(
  ControlPlane,
  Effect.gen(function* () {
    const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk)
    const failed = (operation: string) => (cause: unknown) => {
      const status = HttpClientError.isHttpClientError(cause) ? cause.response?.status : undefined
      return new ControlPlaneError({ operation, ...(status === undefined ? {} : { status }), cause })
    }

    const health = http.get("/api/control/health").pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(ControlPlaneHealth)),
      Effect.timeout(TIMEOUT),
      Effect.mapError(failed("health")),
      Effect.withSpan("ControlPlane.health"),
    )

    const backend = Effect.fn("ControlPlane.backend")(function* (token: string, clerkUserId: string) {
      const response = yield* http
        .execute(HttpClientRequest.get("/api/control/backend").pipe(HttpClientRequest.bearerToken(token)))
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(BackendResponse)), Effect.timeout(TIMEOUT), Effect.mapError(failed("backend")))
      return response.connected
        ? Option.some({ ...response.backend, backendOrigin: response.backend.backendOrigin.replace(/\/+$/, ""), clerkUserId })
        : Option.none()
    })

    const job = Effect.fn("ControlPlane.job")(function* (token: string, jobId: string) {
      return yield* http
        .execute(HttpClientRequest.get(CONTROL_API.job(jobId)).pipe(HttpClientRequest.bearerToken(token)))
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(ConnectJob)), Effect.timeout(TIMEOUT), Effect.mapError(failed("job")))
    })

    const post = (operation: string, url: string, token: string, body: unknown) =>
      http
        .execute(HttpClientRequest.post(url).pipe(HttpClientRequest.bearerToken(token), HttpClientRequest.bodyJsonUnsafe(body)))
        .pipe(Effect.timeout(TIMEOUT), Effect.asVoid, Effect.mapError(failed(operation)))

    const chooseAccount = Effect.fn("ControlPlane.chooseAccount")(function* (token: string, jobId: string, accountId: string) {
      yield* post("chooseAccount", CONTROL_API.jobAccount(jobId), token, { accountId })
    })

    const retryJob = Effect.fn("ControlPlane.retryJob")(function* (token: string, jobId: string) {
      yield* post("retryJob", CONTROL_API.jobRetry(jobId), token, {})
    })

    return ControlPlane.of({ health, backend, job, chooseAccount, retryJob })
  }),
)
