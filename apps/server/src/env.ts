export interface SendEmailBinding {
  send(message: unknown): Promise<void>;
}

/**
 * Pure runtime environment bindings (zero local imports so no domain module ever forms a cycle with `do.ts`).
 * Worker-edge files that call typed RPC methods on `env.TOCK_DO` use `WorkerEnv` from `./worker-env.js`.
 */
export interface ServerEnv {
  TOCK_DO: DurableObjectNamespace;
  SEND_EMAIL?: SendEmailBinding;
  FILES?: R2Bucket;
  EMBEDDING_MODEL?: string;
  EMBEDDING_URL?: string;
  VAULT_MASTER_KEY: string;
  TOCK_ACCESS_KEY?: string;
  ASSETS?: Fetcher;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  DEV_ALLOW_ANON?: string;
  /** Default chat model as provider/id; unset means opencode-go/deepseek-v4.1-flash (tock/demo only under DEV_ALLOW_ANON). */
  TOCK_MODEL?: string;
  BACKGROUND_MODEL?: string;
  /** Seeded on boot into the vault as llm:opencode-go when that credential is absent. */
  OPENCODE_API_KEY?: string;
  DEFAULT_TIMEZONE?: string;
  AI_GATEWAY_URL?: string;
  EMAIL_DOMAIN?: string;
  EMAIL_OWNER?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  WEBHOOK_EDGE_SECRET?: string;
  WEBHOOK_SECRETS_JSON?: string;
  /** Optional R2 S3 credentials JSON minted by Alchemy for direct browser presigned uploads/downloads. */
  FILES_S3?: string;
  /** Optional GitHub PAT for higher rate limits on GitHub API catalog/plugin/skill fetches. */
  GITHUB_TOKEN?: string;
  /** Read-only server-side Composio toolkit catalog discovery only; never exposed to clients or used for user auth. */
  COMPOSIO_API_KEY?: string;
}

export type Env = ServerEnv;
