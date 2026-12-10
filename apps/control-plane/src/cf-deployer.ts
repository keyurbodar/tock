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
  /** Caller abort signal, composed with per-call timeouts via AbortSignal.any. */
  readonly signal?: AbortSignal;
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
  const errorName = err instanceof Error ? err.name : "";

  // Timeouts/aborts are transient platform-side failures: never leak the raw
  // DOMException text, just invite a retry.
  if (
    errorName === "TimeoutError" ||
    errorName === "AbortError" ||
    lower.includes("timeouterror") ||
    lower.includes("the operation was aborted") ||
    lower.includes("request timed out")
  ) {
    return {
      fault: "platform",
      userMessage: "Cloudflare took too long to respond. Please try again in a moment.",
      rawDetail: raw || errorName,
    };
  }

  // Broken-package errors ([10021] / missing WASM modules) are platform
  // faults. Check BEFORE quota/limit matching so e.g. a "module size limit"
  // package error is never misreported as the user's account being full.
  if (
    lower.includes("[10021]") ||
    lower.includes("no such module") ||
    lower.includes("missing module") ||
    lower.includes("not packaged") ||
    lower.includes("missing packaged")
  ) {
    return {
      fault: "platform",
      userMessage: "Yuki’s backend package failed a server check. We’ve logged this — please retry in a moment.",
      rawDetail: raw,
    };
  }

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
  // [10034] (unverified account email) matches by code alone.
  if (lower.includes("[10034]") || lower.includes("verify your email")) {
    return {
      fault: "user",
      userMessage: "Please verify your Cloudflare account email address in dash.cloudflare.com, then try again.",
      rawDetail: raw,
    };
  }
  // [10036] (workers.dev subdomain already taken / account issue) by code alone.
  if (lower.includes("[10036]")) {
    return {
      fault: "user",
      userMessage: "Your Cloudflare workers.dev subdomain needs to be set up once in dash.cloudflare.com → Workers & Pages.",
      rawDetail: raw,
    };
  }
  if (lower.includes("subdomain") && (lower.includes("already") || lower.includes("taken"))) {
    return {
      fault: "user",
      userMessage: "Your Cloudflare workers.dev subdomain needs to be set up once in dash.cloudflare.com → Workers & Pages.",
      rawDetail: raw,
    };
  }
  // Quota: precise codes/phrases only — a bare "limit" substring misfires on
  // unrelated errors (e.g. size limits, rate limits).
  if (
    lower.includes("[10037]") ||
    lower.includes("[10063]") ||
    lower.includes("quota exceeded") ||
    lower.includes("workers limit") ||
    lower.includes("worker limit")
  ) {
    return {
      fault: "user",
      userMessage: "Your Cloudflare account reached its Workers limit. Free up a Worker slot in Cloudflare and retry.",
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
  readonly result_info?: {
    readonly page?: number;
    readonly per_page?: number;
    readonly total_pages?: number;
    readonly total_count?: number;
  };
}

const PROBE_TIMEOUT_MS = 15_000;
const SCRIPT_PUT_TIMEOUT_MS = 120_000;

interface CfFetchInit extends RequestInit {
  /** Per-call timeout in ms (default 15s for probes; 120s for script PUTs). */
  readonly timeoutMs?: number;
}

type CfFetchResult<T> = { readonly status: number; readonly ok: boolean; readonly data: CfApiEnvelope<T> | null };

function cfErrorMessage(envelope: CfApiEnvelope<unknown> | null, fallback: string): string {
  const first = envelope?.errors?.[0];
  if (first?.message) return first.code ? `[${first.code}] ${first.message}` : first.message;
  return fallback;
}

async function cfFetch<T>(token: string, path: string, init: CfFetchInit = {}): Promise<CfFetchResult<T>> {
  const { timeoutMs = PROBE_TIMEOUT_MS, signal: callerSignal, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("authorization", `Bearer ${token}`);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
  const res = await fetch(`${CF_API}${path}`, {
    ...rest,
    headers,
    signal,
  });
  const data = (await res.json().catch(() => null)) as CfApiEnvelope<T> | null;
  return { status: res.status, ok: res.ok && Boolean(data?.success), data };
}

/** Lightweight worker-existence probe: script-settings is a few hundred bytes vs the ~12MB script download via GET script. */
function probeWorkerExists(
  token: string,
  accountId: string,
  workerName: string,
  signal?: AbortSignal,
): Promise<CfFetchResult<unknown>> {
  return cfFetch<unknown>(
    token,
    `/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}/script-settings`,
    { timeoutMs: PROBE_TIMEOUT_MS, signal },
  );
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
    error_description?: string;
  } | null;

  if (!res.ok || !json?.access_token) {
    // Only a genuinely dead grant (invalid_grant / 401) means the user must
    // reconnect. 429/5xx/network failures are transient: surface them as-is
    // so callers do not force a pointless re-login (and lose the refresh
    // token) during a Cloudflare-side hiccup.
    const description = `${json?.error ?? ""} ${json?.error_description ?? ""}`.toLowerCase();
    if (res.status === 401 || description.includes("invalid_grant")) {
      throw new Error("cf_reconnect_required");
    }
    throw new Error(
      `Cloudflare token refresh failed (${res.status})${json?.error ? `: ${json.error}` : ""}`,
    );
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
  signal?: AbortSignal,
): Promise<readonly CloudflareAccountProbe[]> {
  // Paginate the account list (result_info.total_pages) instead of silently
  // truncating multi-account users to the first page.
  const accounts: Array<{ id: string; name: string }> = [];
  let page = 1;
  for (;;) {
    const accountsRes = await cfFetch<Array<{ id: string; name: string }>>(
      cfAccessToken,
      `/accounts?per_page=50&page=${page}`,
      { timeoutMs: PROBE_TIMEOUT_MS, signal },
    );
    if (!accountsRes.ok || !accountsRes.data?.result) {
      throw new Error(cfErrorMessage(accountsRes.data, "Unable to list Cloudflare accounts"));
    }
    accounts.push(...accountsRes.data.result);
    const totalPages = accountsRes.data.result_info?.total_pages ?? 1;
    if (page >= totalPages) break;
    page += 1;
  }

  // Chunk per-account probes (max 5 concurrent accounts) so a many-account
  // token cannot fan out into dozens of simultaneous Cloudflare requests.
  const probes: CloudflareAccountProbe[] = [];
  for (let i = 0; i < accounts.length; i += 5) {
    const chunk = accounts.slice(i, i + 5);
    const chunkProbes = await Promise.all(
      chunk.map(async (acc): Promise<CloudflareAccountProbe> => {
        // Optional sub-probes settle independently: one failing probe (e.g.
        // R2 forbidden on this account) must not sink the whole account list.
        const [subSettled, r2Settled, scriptSettled] = await Promise.allSettled([
          cfFetch<{ subdomain?: string }>(cfAccessToken, `/accounts/${acc.id}/workers/subdomain`, {
            timeoutMs: PROBE_TIMEOUT_MS,
            signal,
          }),
          cfFetch<{ buckets?: Array<{ name: string }> }>(cfAccessToken, `/accounts/${acc.id}/r2/buckets`, {
            timeoutMs: PROBE_TIMEOUT_MS,
            signal,
          }),
          probeWorkerExists(cfAccessToken, acc.id, workerName, signal),
        ]);
        const subRes = subSettled.status === "fulfilled" ? subSettled.value : null;
        const r2Res = r2Settled.status === "fulfilled" ? r2Settled.value : null;
        const scriptRes = scriptSettled.status === "fulfilled" ? scriptSettled.value : null;
        return {
          id: acc.id,
          name: acc.name,
          subdomain: subRes?.ok ? (subRes.data?.result?.subdomain ?? null) : null,
          r2Enabled: r2Res?.ok ?? false,
          existingWorker: scriptRes?.status === 200,
        };
      }),
    );
    probes.push(...chunkProbes);
  }
  return probes;
}

/** Register a workers.dev subdomain on a brand-new Cloudflare account that does not have one yet. */
export async function ensureWorkersSubdomain(
  cfAccessToken: string,
  accountId: string,
  requestedSubdomain?: string,
  signal?: AbortSignal,
): Promise<string> {
  const subdomainPath = `/accounts/${accountId}/workers/subdomain`;
  const existing = await cfFetch<{ subdomain?: string }>(cfAccessToken, subdomainPath, {
    timeoutMs: PROBE_TIMEOUT_MS,
    signal,
  });
  if (existing.ok && existing.data?.result?.subdomain) {
    return existing.data.result.subdomain;
  }
  // Only a definitive 404 (no subdomain yet) proceeds to PUT. Auth/permission
  // or transient 5xx responses must surface instead of blindly re-registering.
  if (!existing.ok && existing.status !== 404) {
    throw new Error(cfErrorMessage(existing.data, "Failed to check workers.dev subdomain"));
  }

  const sanitized =
    (requestedSubdomain ?? `kiko-${accountId.slice(0, 8)}`)
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      // Slicing can expose a trailing hyphen (e.g. "abc-…-xyz" cut at 48).
      .replace(/^-+|-+$/g, "") || `kiko-${accountId.slice(0, 8)}`;

  const put = await cfFetch<{ subdomain?: string }>(cfAccessToken, subdomainPath, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ subdomain: sanitized }),
    timeoutMs: PROBE_TIMEOUT_MS,
    signal,
  });
  if (put.ok && put.data?.result?.subdomain) {
    return put.data.result.subdomain;
  }
  // 409 / [10036]: a concurrent request (or another tab) registered the
  // subdomain first — re-GET and adopt whatever is now there.
  const putError = cfErrorMessage(put.data, "Failed to register workers.dev subdomain");
  if (put.status === 409 || putError.includes("[10036]")) {
    const raced = await cfFetch<{ subdomain?: string }>(cfAccessToken, subdomainPath, {
      timeoutMs: PROBE_TIMEOUT_MS,
      signal,
    });
    if (raced.ok && raced.data?.result?.subdomain) {
      return raced.data.result.subdomain;
    }
  }
  throw new Error(putError);
}

type R2Availability =
  | { readonly enabled: true; readonly indeterminate: false }
  | { readonly enabled: false; readonly indeterminate: boolean };

function isIndeterminateR2Status(status: number): boolean {
  // 401/403 (missing R2 permission/scope), 429 (rate limited) and 5xx say
  // nothing about whether R2 is enabled on the account — unlike a 404/400
  // "R2 not enabled" response. Deploy falls back to DO-SQLite storage for
  // indeterminate results but logs them distinctly instead of silently
  // reporting "R2 disabled".
  return status === 401 || status === 403 || status === 429 || status >= 500;
}

/** Probe R2 availability and idempotently create the kiko-files bucket if R2 is enabled on the user's account. */
async function ensureR2BucketIfAvailable(
  cfAccessToken: string,
  accountId: string,
  bucketName = "kiko-files",
  signal?: AbortSignal,
): Promise<R2Availability> {
  const list = await cfFetch<{ buckets?: Array<{ name: string }> }>(cfAccessToken, `/accounts/${accountId}/r2/buckets`, {
    timeoutMs: PROBE_TIMEOUT_MS,
    signal,
  });
  if (!list.ok) {
    const indeterminate = isIndeterminateR2Status(list.status);
    if (indeterminate) {
      console.warn(`[kiko-cf] R2 probe indeterminate (status ${list.status} ${cfErrorMessage(list.data, "")})`);
    }
    return { enabled: false, indeterminate };
  }
  const buckets = list.data?.result?.buckets ?? [];
  if (buckets.some((b) => b.name === bucketName)) return { enabled: true, indeterminate: false };

  const create = await cfFetch<unknown>(cfAccessToken, `/accounts/${accountId}/r2/buckets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: bucketName }),
    timeoutMs: PROBE_TIMEOUT_MS,
    signal,
  });
  // 409 means already exists (race or eventual consistency) — treat as enabled.
  if (create.ok || create.status === 409) return { enabled: true, indeterminate: false };
  const indeterminate = isIndeterminateR2Status(create.status);
  if (indeterminate) {
    console.warn(`[kiko-cf] R2 bucket create indeterminate (status ${create.status} ${cfErrorMessage(create.data, "")})`);
  }
  return { enabled: false, indeterminate };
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
 * Check (and if needed enable) the workers.dev route for a deployed script.
 * The GET-first check avoids a blind POST on every upgrade and surfaces
 * enablement failures instead of silently returning an unreachable origin.
 */
async function ensureWorkersDevRouteEnabled(
  cfAccessToken: string,
  accountId: string,
  workerName: string,
  signal?: AbortSignal,
): Promise<void> {
  const path = `/accounts/${accountId}/workers/scripts/${encodeURIComponent(workerName)}/subdomain`;
  const current = await cfFetch<{ enabled?: boolean }>(cfAccessToken, path, {
    timeoutMs: PROBE_TIMEOUT_MS,
    signal,
  });
  if (current.ok && current.data?.result?.enabled === true) return;

  const enable = await cfFetch<{ enabled?: boolean }>(cfAccessToken, path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true }),
    timeoutMs: PROBE_TIMEOUT_MS,
    signal,
  });
  if (!enable.ok) {
    throw new Error(cfErrorMessage(enable.data, "Failed to enable workers.dev subdomain for the deployed Worker"));
  }
  if (enable.data?.result?.enabled === true) return;

  // Cloudflare's subdomain GET can lag briefly after a fresh deploy / delete+recreate.
  // Retry with short backoff before failing.
  const retryDelays = [350, 750, 1400];
  for (let i = 0; i < retryDelays.length; i++) {
    await new Promise((r) => setTimeout(r, retryDelays[i]));
    const verified = await cfFetch<{ enabled?: boolean }>(cfAccessToken, path, {
      timeoutMs: PROBE_TIMEOUT_MS,
      signal,
    });
    if (!verified.ok || verified.data?.result?.enabled !== false) return;
    if (i === 0) {
      await cfFetch<{ enabled?: boolean }>(cfAccessToken, path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: true }),
        timeoutMs: PROBE_TIMEOUT_MS,
        signal,
      });
    }
  }
  throw new Error("workers.dev subdomain did not report enabled after enabling it");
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

  // Run subdomain, R2 bucket, and existing-script probes in parallel (1 RTT
  // instead of 3 serial RTTs), settling independently: R2/existing-worker
  // probe failures degrade gracefully, but a subdomain failure is fatal
  // (the backend origin cannot be constructed without it) and rethrows.
  const [subdomainSettled, r2Settled, existingSettled] = await Promise.allSettled([
    ensureWorkersSubdomain(input.cfAccessToken, input.accountId, input.subdomain, input.signal),
    input.preferR2 === false
      ? Promise.resolve({ enabled: false, indeterminate: false } as R2Availability)
      : ensureR2BucketIfAvailable(input.cfAccessToken, input.accountId, "kiko-files", input.signal),
    probeWorkerExists(input.cfAccessToken, input.accountId, workerName, input.signal),
  ]);
  if (subdomainSettled.status === "rejected") throw subdomainSettled.reason;
  const subdomain = subdomainSettled.value;
  const r2Availability: R2Availability =
    r2Settled.status === "fulfilled" ? r2Settled.value : { enabled: false, indeterminate: true };
  if (r2Settled.status === "rejected") {
    console.warn("[kiko-cf] R2 probe failed; deploying without R2 binding", r2Settled.reason);
  }
  const r2Enabled = r2Availability.enabled;
  // On a failed existence probe assume the Worker already exists: treating
  // it as fresh would reseed VAULT_MASTER_KEY and destroy user vault data.
  const existingCheck = existingSettled.status === "fulfilled" ? existingSettled.value : null;
  if (existingSettled.status === "rejected") {
    console.warn("[kiko-cf] existing-worker probe failed; assuming upgrade", existingSettled.reason);
  }
  const isFreshDeploy = existingCheck !== null && !existingCheck.ok && existingCheck.status === 404;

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
      // Preserve ALL existing bindings across zero-downtime upgrades: user
      // secrets (VAULT_MASTER_KEY, KIKO_ACCESS_KEY, custom provider secrets),
      // optional bindings (SEND_EMAIL, AI_GATEWAY_URL), user plain_text env
      // vars, and the R2 FILES bucket binding. Omitting "r2_bucket" or
      // "plain_text" here would silently strip them on every 1-click upgrade
      // whenever the explicit binding list above doesn't re-declare them.
      metadata.keep_bindings = ["secret_text", "send_email", "r2_bucket", "plain_text"];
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
    timeoutMs: SCRIPT_PUT_TIMEOUT_MS,
    signal: input.signal,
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
        timeoutMs: SCRIPT_PUT_TIMEOUT_MS,
        signal: input.signal,
      });
    } else if (isLegacyDoConflict) {
      await cfFetch<unknown>(input.cfAccessToken, scriptPath, {
        method: "DELETE",
        timeoutMs: PROBE_TIMEOUT_MS,
        signal: input.signal,
      });
      upload = await cfFetch<unknown>(input.cfAccessToken, scriptPath, {
        method: "PUT",
        body: buildUploadForm(true),
        timeoutMs: SCRIPT_PUT_TIMEOUT_MS,
        signal: input.signal,
      });
    }
  }

  if (!upload.ok) {
    throw new Error(cfErrorMessage(upload.data, "Failed to upload Kiko backend Worker to your Cloudflare account"));
  }

  // Check + ensure the workers.dev route is enabled so the browser can reach it directly.
  await ensureWorkersDevRouteEnabled(input.cfAccessToken, input.accountId, workerName, input.signal);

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
