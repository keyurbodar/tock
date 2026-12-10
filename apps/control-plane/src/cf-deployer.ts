const CF_API = "https://api.cloudflare.com/client/v4";
const CF_OAUTH_TOKEN_URL = "https://dash.cloudflare.com/oauth2/token";

export interface CloudflareAccountProbe {
  readonly id: string;
  readonly name: string;
  readonly subdomain: string | null;
  readonly r2Enabled: boolean;
  readonly existingWorker: boolean;
}

export interface CloudflareOAuthTokens {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly expiresIn?: number;
  readonly scope?: string;
}

export interface PackagedWorkerModule {
  readonly name: string;
  readonly contentType: string;
  readonly bytes: Uint8Array;
}

export interface DeployKikoBackendInput {
  readonly cfAccessToken: string;
  readonly accountId: string;
  readonly workerName?: string;
  readonly subdomain?: string;
  readonly accessKey: string;
  readonly vaultMasterKey: string;
  readonly seedAccessKey?: boolean;
  readonly ownerEmail?: string | null;
  readonly serverBundle: Uint8Array;
  readonly modules?: readonly PackagedWorkerModule[];
  readonly compatibilityDate?: string;
  readonly compatibilityFlags?: readonly string[];
  readonly serverVersion: string;
  readonly allowedOrigins: string;
  readonly timezone?: string;
  readonly preferR2?: boolean;
  readonly skipHealthPoll?: boolean;
}

export interface ClassifiedDeployError {
  readonly fault: "user" | "platform";
  readonly userMessage: string;
  readonly rawDetail: string;
}

/**
 * Separate user-actionable Cloudflare account/permission issues from platform faults
 * so users never see raw Cloudflare internal error codes like [10021].
 */
export function classifyDeployError(err: unknown): ClassifiedDeployError {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (
    lower.includes("cf_reconnect_required") ||
    lower.includes("invalid_grant") ||
    lower.includes("authorization grant") ||
    lower.includes("already been used") ||
    lower.includes("[9109]") ||
    lower.includes("[10000]")
  ) {
    return {
      fault: "user",
      userMessage: "Cloudflare authorization expired or lacks Workers permissions. Click Connect Cloudflare backend to sign in again.",
      rawDetail: raw,
    };
  }
  if (lower.includes("verify your email") || lower.includes("[10034]")) {
    return {
      fault: "user",
      userMessage: "Please verify your Cloudflare account email address in dash.cloudflare.com, then try again.",
      rawDetail: raw,
    };
  }
  if (lower.includes("subdomain") && (lower.includes("already") || lower.includes("taken") || lower.includes("[10036]"))) {
    return {
      fault: "user",
      userMessage: "Your Cloudflare workers.dev subdomain needs to be set up once in dash.cloudflare.com → Workers & Pages.",
      rawDetail: raw,
    };
  }
  if (lower.includes("limit") || lower.includes("quota") || lower.includes("[10037]") || lower.includes("[10063]")) {
    return {
      fault: "user",
      userMessage: "Your Cloudflare account reached its Workers limit. Free up a Worker slot in Cloudflare and retry.",
      rawDetail: raw,
    };
  }
  if (
    lower.includes("[10021]") ||
    lower.includes("no such module") ||
    lower.includes("not packaged") ||
    lower.includes("missing packaged")
  ) {
    return {
      fault: "platform",
      userMessage: "Yuki’s backend package failed a server check. We’ve logged this — please retry in a moment.",
      rawDetail: raw,
    };
  }
  const cleanDetail = raw.replace(/\s+/g, " ").trim().slice(0, 180);
  return {
    fault: "platform",
    userMessage: cleanDetail
      ? `Cloudflare deploy error: ${cleanDetail}`
      : "Could not deploy your Cloudflare backend right now. Please try again in a moment.",
    rawDetail: raw,
  };
}

export interface DeployKikoBackendResult {
  readonly backendOrigin: string;
  readonly accountId: string;
  readonly subdomain: string;
  readonly workerName: string;
  readonly r2Enabled: boolean;
  readonly maxFileBytes: number;
  readonly version: string;
  readonly healthy: boolean;
}

interface CfApiEnvelope<T> {
  readonly success: boolean;
  readonly result?: T;
  readonly errors?: ReadonlyArray<{ readonly code?: number; readonly message?: string }>;
}

function cfErrorMessage(envelope: CfApiEnvelope<unknown> | null, fallback: string): string {
  const first = envelope?.errors?.[0];
  if (first?.message) return first.code ? `[${first.code}] ${first.message}` : first.message;
  return fallback;
}

async function cfFetch<T>(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<{ readonly status: number; readonly ok: boolean; readonly data: CfApiEnvelope<T> | null }> {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  const res = await fetch(`${CF_API}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => null)) as CfApiEnvelope<T> | null;
  return { status: res.status, ok: res.ok && Boolean(data?.success), data };
}

/** Exchange a PKCE Cloudflare OAuth authorization code for an access token (public client, no secret). */
export async function exchangeCloudflarePkceCode(input: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly code: string;
  readonly codeVerifier: string;
}): Promise<CloudflareOAuthTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    code: input.code,
    code_verifier: input.codeVerifier,
  });
  const res = await fetch(CF_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  } | null;

  if (!res.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error || `Cloudflare OAuth exchange failed (${res.status})`);
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: json.expires_in,
    scope: json.scope,
  };
}

/** Refresh a stored Cloudflare OAuth refresh token silently (returns rotated tokens or throws cf_reconnect_required). */
export async function refreshCloudflareOAuthToken(input: {
  readonly clientId: string;
  readonly refreshToken: string;
}): Promise<CloudflareOAuthTokens> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: input.clientId,
    refresh_token: input.refreshToken,
  });
  const res = await fetch(CF_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  } | null;

  if (!res.ok || !json?.access_token) {
    throw new Error("cf_reconnect_required");
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? input.refreshToken,
    expiresIn: json.expires_in,
    scope: json.scope,
  };
}

/** Probe a user's Cloudflare accounts, workers.dev subdomains, R2 availability, and existing kiko worker. */
export async function probeCloudflareAccounts(
  cfAccessToken: string,
  workerName = "kiko",
): Promise<readonly CloudflareAccountProbe[]> {
  const accountsRes = await cfFetch<Array<{ id: string; name: string }>>(cfAccessToken, "/accounts?per_page=20");
  if (!accountsRes.ok || !accountsRes.data?.result) {
    throw new Error(cfErrorMessage(accountsRes.data, "Unable to list Cloudflare accounts"));
  }

  return Promise.all(
    accountsRes.data.result.map(async (acc): Promise<CloudflareAccountProbe> => {
      const [subRes, r2Res, scriptRes] = await Promise.all([
        cfFetch<{ subdomain?: string }>(cfAccessToken, `/accounts/${acc.id}/workers/subdomain`),
        cfFetch<{ buckets?: Array<{ name: string }> }>(cfAccessToken, `/accounts/${acc.id}/r2/buckets`),
        cfFetch<unknown>(cfAccessToken, `/accounts/${acc.id}/workers/scripts/${encodeURIComponent(workerName)}`),
      ]);
      return {
        id: acc.id,
        name: acc.name,
        subdomain: subRes.ok ? (subRes.data?.result?.subdomain ?? null) : null,
        r2Enabled: r2Res.ok,
        existingWorker: scriptRes.status === 200,
      };
    }),
  );
}

/** Register a workers.dev subdomain on a brand-new Cloudflare account that does not have one yet. */
export async function ensureWorkersSubdomain(
  cfAccessToken: string,
  accountId: string,
  requestedSubdomain?: string,
): Promise<string> {
  const existing = await cfFetch<{ subdomain?: string }>(cfAccessToken, `/accounts/${accountId}/workers/subdomain`);
  if (existing.ok && existing.data?.result?.subdomain) {
    return existing.data.result.subdomain;
  }

  const sanitized = (requestedSubdomain ?? `kiko-${accountId.slice(0, 8)}`)
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

  const put = await cfFetch<{ subdomain?: string }>(cfAccessToken, `/accounts/${accountId}/workers/subdomain`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ subdomain: sanitized }),
  });
  if (!put.ok || !put.data?.result?.subdomain) {
    throw new Error(cfErrorMessage(put.data, "Failed to register workers.dev subdomain"));
  }
  return put.data.result.subdomain;
}

/** Probe R2 availability and idempotently create the kiko-files bucket if R2 is enabled on the user's account. */
async function ensureR2BucketIfAvailable(
  cfAccessToken: string,
  accountId: string,
  bucketName = "kiko-files",
): Promise<boolean> {
  const list = await cfFetch<{ buckets?: Array<{ name: string }> }>(
    cfAccessToken,
    `/accounts/${accountId}/r2/buckets`,
  );
  if (!list.ok) return false;
  const buckets = list.data?.result?.buckets ?? [];
  if (buckets.some((b) => b.name === bucketName)) return true;

  const create = await cfFetch<unknown>(cfAccessToken, `/accounts/${accountId}/r2/buckets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: bucketName }),
  });
  // 409 means already exists (race or eventual consistency) — treat as enabled.
  return create.ok || create.status === 409;
}

async function pollBackendHealth(origin: string, timeoutMs = 15_000): Promise<{
  readonly healthy: boolean;
  readonly r2?: boolean;
  readonly maxFileBytes?: number;
}> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${origin}/api/v1/health`, {
        signal: AbortSignal.timeout(4_000),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          capabilities?: { r2?: boolean; maxFileBytes?: number };
        } | null;
        if (json?.ok) {
          return {
            healthy: true,
            r2: json.capabilities?.r2,
            maxFileBytes: json.capabilities?.maxFileBytes,
          };
        }
      }
    } catch {
      // DNS / edge propagation still in progress
    }
    await new Promise((r) => setTimeout(r, 1_200));
  }
  return { healthy: false };
}

/**
 * Idempotently deploy or upgrade the headless Kiko backend Worker inside the user's own Cloudflare account.
 * Automatically handles:
 *   - Missing workers.dev subdomain (provisions one if needed)
 *   - R2 enabled vs non-R2 SQLite fallback
 *   - Fresh DO SQLite migration vs upgrade (never crashes with "class already exists")
 *   - Enabling workers.dev route + health-check verification
 */
export async function deployUserKikoWorker(input: DeployKikoBackendInput): Promise<DeployKikoBackendResult> {
  const workerName = (input.workerName ?? "kiko")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "") || "kiko";

  // Run subdomain, R2 bucket, and existing-script probe in parallel (1 RTT instead of 3 serial RTTs).
  const [subdomain, r2Enabled, existingCheck] = await Promise.all([
    ensureWorkersSubdomain(input.cfAccessToken, input.accountId, input.subdomain),
    input.preferR2 === false ? Promise.resolve(false) : ensureR2BucketIfAvailable(input.cfAccessToken, input.accountId),
    cfFetch<unknown>(
      input.cfAccessToken,
      `/accounts/${input.accountId}/workers/scripts/${encodeURIComponent(workerName)}`,
    ),
  ]);
  const isFreshDeploy = existingCheck.status === 404;

  const buildUploadForm = (freshMode: boolean): FormData => {
    const bindings: Array<Record<string, unknown>> = [
      { type: "durable_object_namespace", name: "TOCK_DO", class_name: "TockDO" },
      { type: "plain_text", name: "ALLOWED_ORIGINS", text: input.allowedOrigins },
      { type: "plain_text", name: "KIKO_SERVER_VERSION", text: input.serverVersion },
      { type: "plain_text", name: "DEFAULT_TIMEZONE", text: input.timezone ?? "UTC" },
    ];
    // CRITICAL: Only seed VAULT_MASTER_KEY on fresh deploy.
    // On upgrades, keep_bindings preserves existing secrets so user Vault keys are NEVER invalidated!
    // On reconnect when D1 has no record yet (seedAccessKey=true), seed KIKO_ACCESS_KEY so the client can auth.
    if (freshMode) {
      bindings.push(
        { type: "secret_text", name: "KIKO_ACCESS_KEY", text: input.accessKey },
        { type: "secret_text", name: "VAULT_MASTER_KEY", text: input.vaultMasterKey },
      );
    } else if (input.seedAccessKey) {
      bindings.push({ type: "secret_text", name: "KIKO_ACCESS_KEY", text: input.accessKey });
    }
    if (input.ownerEmail) {
      bindings.push({ type: "plain_text", name: "EMAIL_OWNER", text: input.ownerEmail });
    }
    if (r2Enabled) {
      bindings.push({ type: "r2_bucket", name: "FILES", bucket_name: "kiko-files" });
    }

    const metadata: Record<string, unknown> = {
      main_module: "index.mjs",
      compatibility_date: input.compatibilityDate ?? "2026-09-01",
      compatibility_flags: input.compatibilityFlags ?? ["nodejs_compat", "durable_object_io_tasks_prevent_eviction"],
      bindings,
      observability: { enabled: true },
    };
    if (freshMode) {
      metadata.migrations = {
        new_tag: "v1",
        new_sqlite_classes: ["TockDO"],
      };
    } else {
      // Preserve all existing user secrets (VAULT_MASTER_KEY, KIKO_ACCESS_KEY, custom provider secrets)
      // and optional bindings (e.g. SEND_EMAIL, AI_GATEWAY_URL) across zero-downtime upgrades.
      metadata.keep_bindings = ["secret_text", "send_email"];
    }

    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    const bundleCopy = new Uint8Array(new ArrayBuffer(input.serverBundle.byteLength));
    bundleCopy.set(input.serverBundle);
    form.append(
      "index.mjs",
      new Blob([bundleCopy], { type: "application/javascript+module" }),
      "index.mjs",
    );
    for (const mod of input.modules ?? []) {
      const modCopy = new Uint8Array(new ArrayBuffer(mod.bytes.byteLength));
      modCopy.set(mod.bytes);
      form.append(mod.name, new Blob([modCopy], { type: mod.contentType }), mod.name);
    }
    return form;
  };

  const scriptPath = `/accounts/${input.accountId}/workers/scripts/${encodeURIComponent(workerName)}`;
  let upload = await cfFetch<unknown>(input.cfAccessToken, scriptPath, {
    method: "PUT",
    body: buildUploadForm(isFreshDeploy),
  });

  // Recovery for dirty/legacy pre-existing Workers on the user's account:
  //   - [10061]: existing plain Worker has no TockDO migration yet → retry with v1 SQLite migration.
  //   - [10064]: existing legacy Worker exports a different DO class (e.g. OwnerDO from an older repo)
  //              → delete the incompatible legacy Worker and cleanly fresh-deploy Kiko v1 (TockDO).
  if (!upload.ok && !isFreshDeploy) {
    const firstErr = cfErrorMessage(upload.data, "");
    const isUnmigratedTockDo =
      firstErr.includes("[10061]") && /class\s+['"]TockDO['"]/i.test(firstErr);
    const isLegacyDoConflict =
      firstErr.includes("[10064]") && !/class\s+['"]TockDO['"]/i.test(firstErr);

    if (isUnmigratedTockDo) {
      upload = await cfFetch<unknown>(input.cfAccessToken, scriptPath, {
        method: "PUT",
        body: buildUploadForm(true),
      });
    } else if (isLegacyDoConflict) {
      await cfFetch<unknown>(input.cfAccessToken, scriptPath, { method: "DELETE" });
      upload = await cfFetch<unknown>(input.cfAccessToken, scriptPath, {
        method: "PUT",
        body: buildUploadForm(true),
      });
    }
  }

  if (!upload.ok) {
    throw new Error(cfErrorMessage(upload.data, "Failed to upload Kiko backend Worker to your Cloudflare account"));
  }

  // Ensure the workers.dev route is enabled so the browser can reach it directly.
  await cfFetch<unknown>(
    input.cfAccessToken,
    `/accounts/${input.accountId}/workers/scripts/${encodeURIComponent(workerName)}/subdomain`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    },
  );

  const backendOrigin = `https://${workerName}.${subdomain}.workers.dev`;
  const health = input.skipHealthPoll
    ? { healthy: true, r2: r2Enabled, maxFileBytes: r2Enabled ? 100 * 1024 * 1024 : 4 * 1024 * 1024 }
    : await pollBackendHealth(backendOrigin);

  return {
    backendOrigin,
    accountId: input.accountId,
    subdomain,
    workerName,
    r2Enabled: health.r2 ?? r2Enabled,
    maxFileBytes: health.maxFileBytes ?? (r2Enabled ? 100 * 1024 * 1024 : 4 * 1024 * 1024),
    version: input.serverVersion,
    healthy: health.healthy,
  };
}
