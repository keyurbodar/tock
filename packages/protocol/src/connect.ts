import * as Schema from "effect/Schema"

/** Where a Cloudflare connect job stands (contract C5). */
export const ConnectJobState = Schema.Literals([
  "exchanging",
  "choose_account",
  "uploading",
  "enabling_route",
  "verifying_reachability",
  "done",
  "failed",
])
export type ConnectJobState = typeof ConnectJobState.Type

/** Who can fix a failed step: the user (account, permissions, a name clash), the platform, or nobody (retry later). */
export const DeployFault = Schema.Literals(["user", "platform", "transient"])
export type DeployFault = typeof DeployFault.Type

/** True when the runtime's Intl knows `zone` as an IANA time zone. */
export const isTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export const CloudflareAccount = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  subdomain: Schema.NullOr(Schema.String),
  r2Enabled: Schema.Boolean,
  existingWorker: Schema.Boolean,
})
export type CloudflareAccount = typeof CloudflareAccount.Type

/** A user's deployed backend, as the control plane hands it to the web app. */
/** `GET /api/control/health`: the deployed web build and backend release. */
export const ControlPlaneHealth = Schema.Struct({
  webBuildId: Schema.NullOr(Schema.String),
  latestServerVersion: Schema.String,
  cfOAuthClientId: Schema.String,
  cfOAuthRedirectUri: Schema.String,
})
export type ControlPlaneHealth = typeof ControlPlaneHealth.Type

/** How the browser reaches its backend: straight to its workers.dev origin, or through app.kiko.works' `/api` gateway. */
export const ApiRoute = Schema.Literals(["direct", "gateway"])
export type ApiRoute = typeof ApiRoute.Type

export const ConnectedBackend = Schema.Struct({
  backendOrigin: Schema.String,
  /** Absent from a control plane that predates the gateway, which only knew the direct route. */
  apiRoute: Schema.optionalKey(ApiRoute),
  accessKey: Schema.String,
  cfAccountId: Schema.NullOr(Schema.String),
  cfSubdomain: Schema.NullOr(Schema.String),
  workerName: Schema.NullOr(Schema.String),
  r2Enabled: Schema.Boolean,
  maxFileBytes: Schema.Number,
  deployedVersion: Schema.String,
  latestVersion: Schema.String,
  updateAvailable: Schema.Boolean,
  updatedAt: Schema.Number,
})
export type ConnectedBackend = typeof ConnectedBackend.Type

/** `GET /api/control/jobs/:id` (contract C5). `step` refines `state`, e.g. `dns_pending` while DNS propagates. */
export const ConnectJob = Schema.Struct({
  id: Schema.String,
  state: ConnectJobState,
  step: Schema.String,
  startedAt: Schema.Number,
  updatedAt: Schema.Number,
  accounts: Schema.optionalKey(Schema.Array(CloudflareAccount)),
  backend: Schema.optionalKey(ConnectedBackend),
  error: Schema.optionalKey(Schema.Struct({ fault: DeployFault, message: Schema.String })),
})
export type ConnectJob = typeof ConnectJob.Type

/** Control-plane paths for the connect job. */
export const CONTROL_API = {
  connect: () => "/api/control/cloudflare/connect",
  job: (jobId: string) => `/api/control/jobs/${encodeURIComponent(jobId)}`,
  jobAccount: (jobId: string) => `/api/control/jobs/${encodeURIComponent(jobId)}/account`,
  jobRetry: (jobId: string) => `/api/control/jobs/${encodeURIComponent(jobId)}/retry`,
  rum: () => "/api/control/rum",
  signout: () => "/api/control/signout",
} as const
