import * as Schema from "effect/Schema"

/** Boot milestones the web app marks with `performance.mark` (plan P4.4). */
const RumMark = Schema.Literals(["html", "shell-painted", "ws-open", "first-snapshot", "interactive"])
export type RumMark = typeof RumMark.Type

/** Connection failures the web app retries on its own schedule. */
export const TransientConnectionReason = Schema.Literals([
  "network",
  "timeout",
  "backend_starting",
  "socket_closed",
  "session_pending",
])
export type TransientConnectionReason = typeof TransientConnectionReason.Type

/** Connection failures that wait for something to change: sign-in, the stored backend, an update, or the user's Retry. */
export const BlockedConnectionReason = Schema.Literals([
  "signed_out",
  "no_backend",
  "foreign_backend",
  "unauthorized",
  "unsupported_version",
  "app_outdated",
  "not_a_backend",
])
export type BlockedConnectionReason = typeof BlockedConnectionReason.Type

/**
 * Reasons only builds from before the `/api` gateway report (they dialed the backend's own origin). The control plane
 * still accepts them, so those builds' beacons, the ones that show the rollout, are not refused whole.
 */
const RetiredConnectionReason = Schema.Literals(["dns_pending", "cors_blocked"])

/** Why a backend connection was not usable, as a beacon reports it (contracts C1–C3). */
const ConnectionFailureReason = Schema.Union([TransientConnectionReason, BlockedConnectionReason, RetiredConnectionReason])
export type ConnectionFailureReason = typeof ConnectionFailureReason.Type

const RumEvent = Schema.Union([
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
