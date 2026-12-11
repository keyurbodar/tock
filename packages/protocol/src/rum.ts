import * as Schema from "effect/Schema"

/** Boot milestones the web app marks with `performance.mark` (plan P4.4). */
export const RumMark = Schema.Literals(["html", "shell-painted", "ws-open", "first-snapshot", "interactive"])
export type RumMark = typeof RumMark.Type

/** Why a backend connection is not usable (contract C1–C3 failures and the web app's connection model). */
export const ConnectionFailureReason = Schema.Literals([
  "network",
  "timeout",
  "backend_starting",
  "dns_pending",
  "signed_out",
  "no_backend",
  "foreign_backend",
  "unauthorized",
  "cors_blocked",
  "unsupported_version",
])
export type ConnectionFailureReason = typeof ConnectionFailureReason.Type

export const RumEvent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("mark"), name: RumMark, ms: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 600_000 })) }),
  Schema.Struct({ kind: Schema.Literal("connection_failure"), reason: ConnectionFailureReason, count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000 })) }),
])
export type RumEvent = typeof RumEvent.Type

/** `POST /api/control/rum`: one page load's marks and failure counts, sent with `navigator.sendBeacon`. */
export const RumBatch = Schema.Struct({
  buildId: Schema.String.check(Schema.isMaxLength(64)),
  events: Schema.Array(RumEvent).check(Schema.isMaxLength(50)),
})
export type RumBatch = typeof RumBatch.Type
