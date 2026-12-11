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

const ConnectedBackend = Schema.Struct({
  backendOrigin: Schema.String,
  accessKey: Schema.String,
  cfAccountId: Schema.NullOr(Schema.String),
  cfSubdomain: Schema.NullOr(Schema.String),
  workerName: Schema.NullOr(Schema.String),
  r2Enabled: Schema.Boolean,
  maxFileBytes: Schema.Number,
  deployedVersion: Schema.NullOr(Schema.String),
  latestVersion: Schema.NullOr(Schema.String),
  updateAvailable: Schema.Boolean,
})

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

    return ControlPlane.of({ health, backend })
  }),
)
