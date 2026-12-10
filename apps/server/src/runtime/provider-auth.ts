import type {
  AuthEvent,
  AuthInteraction,
  AuthPrompt,
  CredentialStore,
  MutableModels,
} from "@earendil-works/pi-ai";

export interface PiProviderModelView {
  readonly id: string;
  readonly spec: string;
  readonly name: string;
  readonly reasoning: boolean;
  readonly contextWindow: number;
  readonly input: readonly string[];
}

export interface PiProviderView {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string | null;
  readonly supportsApiKey: boolean;
  readonly supportsOAuth: boolean;
  readonly configured: boolean;
  readonly authType: "api_key" | "oauth" | null;
  readonly authSource: string | null;
  readonly modelCount: number;
  readonly models: readonly PiProviderModelView[];
}

export interface OAuthFlowSnapshot {
  readonly flowId: string;
  readonly providerId: string;
  readonly status: "starting" | "awaiting_auth" | "awaiting_input" | "completed" | "failed";
  readonly authUrl: string | null;
  readonly instructions: string | null;
  readonly deviceCode: {
    readonly userCode: string;
    readonly verificationUri: string;
    readonly expiresInSeconds?: number;
  } | null;
  readonly prompt: {
    readonly type: AuthPrompt["type"];
    readonly message: string;
    readonly placeholder?: string;
    readonly options?: ReadonlyArray<{ readonly id: string; readonly label: string; readonly description?: string }>;
  } | null;
  readonly progress: string | null;
  readonly error: string | null;
}

interface ActiveOAuthFlow {
  snapshot: OAuthFlowSnapshot;
  abort: AbortController;
  resolvePrompt: ((value: string) => void) | null;
  rejectPrompt: ((reason: Error) => void) | null;
  notifyWaiter: (() => void) | null;
  createdAt: number;
}

const FLOW_TTL_MS = 10 * 60_000;
const activeFlows = new Map<string, ActiveOAuthFlow>();

function pruneStaleFlows(): void {
  const cutoff = Date.now() - FLOW_TTL_MS;
  for (const [id, flow] of activeFlows) {
    if (flow.createdAt < cutoff) {
      flow.abort.abort();
      activeFlows.delete(id);
    }
  }
}

/**
 * Live enumeration directly from @earendil-works/pi-ai (zero hardcoded provider catalog).
 * Any provider added or updated in pi-ai appears automatically.
 */
export async function listPiProviders(
  models: MutableModels,
  credentials: CredentialStore,
): Promise<readonly PiProviderView[]> {
  const storedList = await credentials.list().catch(() => []);
  const storedByProvider = new Map(storedList.map((c) => [c.providerId, c.type]));
  const providers = models.getProviders();

  return Promise.all(
    providers
      .filter((p) => p.id !== "kiko")
      .map(async (provider): Promise<PiProviderView> => {
        const check = await models.checkAuth(provider.id).catch(() => undefined);
        const storedType = storedByProvider.get(provider.id) ?? null;
        const configured = Boolean(check || storedType);
        const providerModels = provider.getModels().map((m) => ({
          id: m.id,
          spec: `${provider.id}/${m.id}`,
          name: m.name || m.id,
          reasoning: Boolean(m.reasoning),
          contextWindow: Number(m.contextWindow ?? 0),
          input: Array.isArray(m.input) ? [...m.input] : ["text"],
        }));
        return {
          id: provider.id,
          name: provider.name || provider.id,
          baseUrl: provider.baseUrl ?? null,
          supportsApiKey: Boolean(provider.auth.apiKey),
          supportsOAuth: Boolean(provider.auth.oauth),
          configured,
          authType: check?.type ?? storedType,
          authSource: check?.source ?? (storedType ? (storedType === "oauth" ? "OAuth" : "API key") : null),
          modelCount: providerModels.length,
          models: providerModels,
        };
      }),
  );
}

/**
 * Strictly validate an API key against the live provider before committing it.
 * Never falls back to silent save on auth failure.
 */
export async function validateAndSaveProviderApiKey(
  models: MutableModels,
  credentials: CredentialStore,
  providerId: string,
  rawKey: string,
): Promise<{ readonly providerId: string; readonly modelCount: number }> {
  const provider = models.getProvider(providerId);
  if (!provider) {
    throw new Error(`Unknown model provider "${providerId}". Refresh or update @earendil-works/pi-ai.`);
  }
  if (!provider.auth.apiKey) {
    throw new Error(`Provider "${provider.name}" does not accept API keys. Use OAuth sign-in instead.`);
  }
  const key = rawKey.trim();
  if (!key) {
    throw new Error("API key cannot be empty.");
  }

  const previous = await credentials.read(providerId);
  await credentials.modify(providerId, async () => ({ type: "api_key", key }));

  try {
    // 1. Verify pi-ai resolves auth cleanly.
    const auth = await models.getAuth(providerId);
    if (!auth) {
      throw new Error(`Provider "${provider.name}" rejected the API key configuration.`);
    }

    // 2. If the provider supports dynamic model listing, force a live network refresh to prove the key works.
    if (provider.refreshModels) {
      const refresh = await models.refresh({ providers: [providerId], force: true, allowNetwork: true });
      const err = refresh.errors.get(providerId);
      if (err) {
        throw new Error(err.message || `Live validation failed for ${provider.name}`);
      }
    } else {
      // 3. For static-catalog providers, run a minimal 1-token live probe against their first chat model.
      const probeModel = provider.getModels()[0];
      if (probeModel) {
        const res = await models.completeSimple(
          probeModel,
          { messages: [{ role: "user", content: "hi", timestamp: Date.now() }] },
          { maxTokens: 1, signal: AbortSignal.timeout(12_000) },
        );
        if (res.stopReason === "error") {
          throw new Error(res.errorMessage || `${provider.name} rejected the API key`);
        }
      }
    }

    return {
      providerId,
      modelCount: provider.getModels().length,
    };
  } catch (err) {
    // Roll back to previous credential so invalid keys are never persisted.
    if (previous) {
      await credentials.modify(providerId, async () => previous);
    } else {
      await credentials.delete(providerId);
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Validation failed for ${provider.name}: ${msg}`);
  }
}

/**
 * Start a live pi-ai OAuth login flow (e.g. openai-codex / ChatGPT, anthropic / Claude).
 * Waits briefly for pi-ai to emit the auth_url / device_code / prompt event before returning.
 */
export async function startProviderOAuth(
  models: MutableModels,
  providerId: string,
): Promise<OAuthFlowSnapshot> {
  pruneStaleFlows();
  const provider = models.getProvider(providerId);
  if (!provider) {
    throw new Error(`Unknown model provider "${providerId}".`);
  }
  if (!provider.auth.oauth) {
    throw new Error(`Provider "${provider.name}" does not support OAuth sign-in.`);
  }

  const flowId = `oauth_${crypto.randomUUID().replace(/-/g, "")}`;
  const abort = new AbortController();
  const flow: ActiveOAuthFlow = {
    snapshot: {
      flowId,
      providerId,
      status: "starting",
      authUrl: null,
      instructions: null,
      deviceCode: null,
      prompt: null,
      progress: "Starting sign-in…",
      error: null,
    },
    abort,
    resolvePrompt: null,
    rejectPrompt: null,
    notifyWaiter: null,
    createdAt: Date.now(),
  };
  activeFlows.set(flowId, flow);

  const wake = () => {
    const fn = flow.notifyWaiter;
    flow.notifyWaiter = null;
    fn?.();
  };

  const interaction: AuthInteraction = {
    signal: abort.signal,
    notify(event: AuthEvent) {
      if (event.type === "auth_url") {
        flow.snapshot = {
          ...flow.snapshot,
          status: flow.snapshot.prompt ? "awaiting_input" : "awaiting_auth",
          authUrl: event.url,
          instructions: event.instructions ?? flow.snapshot.instructions,
        };
        wake();
      } else if (event.type === "device_code") {
        flow.snapshot = {
          ...flow.snapshot,
          status: "awaiting_auth",
          deviceCode: {
            userCode: event.userCode,
            verificationUri: event.verificationUri,
            expiresInSeconds: event.expiresInSeconds,
          },
          authUrl: event.verificationUri,
        };
        wake();
      } else if (event.type === "progress" || event.type === "info") {
        flow.snapshot = {
          ...flow.snapshot,
          progress: event.message,
        };
      }
    },
    prompt(promptReq: AuthPrompt): Promise<string> {
      return new Promise<string>((resolve, reject) => {
        flow.resolvePrompt = resolve;
        flow.rejectPrompt = reject;
        flow.snapshot = {
          ...flow.snapshot,
          status: "awaiting_input",
          prompt: {
            type: promptReq.type,
            message: promptReq.message,
            placeholder: "placeholder" in promptReq ? promptReq.placeholder : undefined,
            options: promptReq.type === "select" ? promptReq.options : undefined,
          },
        };
        wake();
        promptReq.signal?.addEventListener(
          "abort",
          () => {
            flow.resolvePrompt = null;
            flow.rejectPrompt = null;
            reject(new Error("Sign-in prompt aborted"));
          },
          { once: true },
        );
      });
    },
  };

  // Run pi-ai login in background of this DO isolate; persist via VaultCredentialStore automatically.
  void models
    .login(providerId, "oauth", interaction)
    .then(async () => {
      await models.refresh({ providers: [providerId], force: true, allowNetwork: true }).catch(() => undefined);
      flow.snapshot = {
        ...flow.snapshot,
        status: "completed",
        prompt: null,
        progress: "Connected",
        error: null,
      };
      wake();
    })
    .catch((err: unknown) => {
      flow.snapshot = {
        ...flow.snapshot,
        status: "failed",
        prompt: null,
        error: err instanceof Error ? err.message : String(err),
      };
      wake();
    });

  // Wait up to 4s for the first auth_url / device_code / prompt / failure event.
  if (flow.snapshot.status === "starting") {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 4_000);
      flow.notifyWaiter = () => {
        clearTimeout(t);
        resolve();
      };
    });
  }

  return flow.snapshot;
}

export async function submitProviderOAuthPrompt(flowId: string, value: string): Promise<OAuthFlowSnapshot> {
  const flow = activeFlows.get(flowId);
  if (!flow) {
    throw new Error("Sign-in session expired. Please start sign-in again.");
  }
  const resolve = flow.resolvePrompt;
  if (!resolve) {
    return flow.snapshot;
  }
  flow.resolvePrompt = null;
  flow.rejectPrompt = null;
  flow.snapshot = { ...flow.snapshot, prompt: null, progress: "Verifying sign-in…" };
  resolve(value.trim());

  // Wait up to 6s for completion, next prompt, or error.
  await new Promise<void>((resolveWait) => {
    if (flow.snapshot.status === "completed" || flow.snapshot.status === "failed") {
      resolveWait();
      return;
    }
    const t = setTimeout(resolveWait, 6_000);
    flow.notifyWaiter = () => {
      clearTimeout(t);
      resolveWait();
    };
  });
  return flow.snapshot;
}

export function getProviderOAuthStatus(flowId: string): OAuthFlowSnapshot {
  const flow = activeFlows.get(flowId);
  if (!flow) {
    throw new Error("Sign-in session not found or expired.");
  }
  return flow.snapshot;
}

export async function disconnectProvider(
  models: MutableModels,
  providerId: string,
): Promise<{ readonly providerId: string; readonly disconnected: true }> {
  await models.logout(providerId);
  return { providerId, disconnected: true };
}
