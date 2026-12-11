export interface ControlPlaneEnv {
  readonly ASSETS: Fetcher;
  readonly AUTH_DB: D1Database;
  readonly CONNECT_JOBS: DurableObjectNamespace<import("./ConnectJob.js").ConnectJob>;
  readonly CLERK_JWKS_URL: string;
  readonly CLERK_ISSUER: string;
  readonly CF_OAUTH_CLIENT_ID: string;
  readonly CF_OAUTH_REDIRECT_URI: string;
  readonly KIKO_SERVER_VERSION: string;
  readonly CONTROL_PLANE_MASTER_KEY?: string;
  /** Workers Analytics Engine dataset for real-user monitoring (plan P4.4). */
  readonly RUM?: AnalyticsEngineDataset;
}

export const backendOriginFor = (workerName: string, subdomain: string): string =>
  `https://${workerName}.${subdomain}.workers.dev`;
