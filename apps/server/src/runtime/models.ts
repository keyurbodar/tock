import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type {
  Api,
  Credential,
  CredentialInfo,
  CredentialStore,
  Model,
  Models,
  MutableModels,
} from "@earendil-works/pi-ai";
import { createModels } from "@earendil-works/pi-ai";
import type { Env } from "../env.js";
import type { Vault } from "../storage/Vault.js";
/** The scripted demo model's spec (apps/server/.dev.vars DEV_ALLOW_ANON=1); never allowed outside dev. */
const DEMO_MODEL = "kiko/demo";

/** The real model a chat runs on when neither KIKO_MODEL (legacy TOCK_MODEL) nor the owner's settings name one. */
export const DEFAULT_MODEL = "opencode-go/deepseek-v4.1-flash";

/** The provider the boot seed writes OPENCODE_API_KEY under (vault secret `llm:opencode-go`). */
export const OPENCODE_PROVIDER = "opencode-go";

type ModelEnv = Pick<Env, "DEV_ALLOW_ANON" | "KIKO_MODEL" | "TOCK_MODEL">;

/** The dev flag (apps/server/.dev.vars, never deployed) is the only thing that unlocks the demo model and fixtures. */
const isDev = (env: Pick<Env, "DEV_ALLOW_ANON">): boolean => env.DEV_ALLOW_ANON === "1";

const isDemoSpec = (spec: string): boolean => parseModelSpec(spec)?.provider === parseModelSpec(DEMO_MODEL)!.provider;

/** A spec this deployment may run: well formed, and never the scripted demo outside dev. */
export const allowedSpec = (env: ModelEnv, spec: string | null | undefined): string | null => {
  const trimmed = spec?.trim();
  if (!trimmed || !parseModelSpec(trimmed)) return null;
  return isDemoSpec(trimmed) && !isDev(env) ? null : trimmed;
};

/** The deployment's default: KIKO_MODEL (legacy TOCK_MODEL), else the real default. Dev without TOCK_MODEL keeps the scripted demo so verify journeys stay deterministic. */
export const defaultModelSpec = (env: ModelEnv): string =>
  allowedSpec(env, env.KIKO_MODEL ?? env.TOCK_MODEL) ?? (isDev(env) ? DEMO_MODEL : DEFAULT_MODEL);

/** The model a chat runs on: the owner's pick when this deployment allows it, else the default. */
export const chatModelSpec = (env: ModelEnv, chosen: string | null | undefined): string => allowedSpec(env, chosen) ?? defaultModelSpec(env);

export const usesDemo = (spec: string): boolean => isDemoSpec(spec);

/** Vault secret names for provider credentials: `llm:<providerId>`. */
export const CREDENTIAL_PREFIX = "llm:";
const JSON_CRED_PREFIX = "pi_cred_v1:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function decodeVaultCredential(raw: string): Credential | undefined {
  if (raw.startsWith(JSON_CRED_PREFIX)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.slice(JSON_CRED_PREFIX.length));
    } catch {
      return undefined;
    }
    if (!isRecord(parsed)) return undefined;
    if (parsed.type === "api_key") {
      const hasKey = typeof parsed.key === "string" && parsed.key.length > 0;
      const env = parsed.env;
      const hasEnv =
        isRecord(env) &&
        Object.keys(env).length > 0 &&
        Object.values(env).every((value) => typeof value === "string");
      return hasKey || hasEnv ? (parsed as unknown as Credential) : undefined;
    }
    if (parsed.type === "oauth") {
      const valid =
        typeof parsed.refresh === "string" &&
        parsed.refresh.length > 0 &&
        typeof parsed.access === "string" &&
        parsed.access.length > 0 &&
        typeof parsed.expires === "number" &&
        Number.isFinite(parsed.expires);
      return valid ? (parsed as unknown as Credential) : undefined;
    }
    return undefined;
  }
  if (!raw) return undefined;
  return { type: "api_key", key: raw };
}

function encodeVaultCredential(cred: Credential): string {
  if (cred.type === "api_key" && !cred.env && typeof cred.key === "string") {
    return cred.key;
  }
  return `${JSON_CRED_PREFIX}${JSON.stringify(cred)}`;
}

function createVaultCredentialStore(domain: DomainRuntime, vault: Vault["Service"]): CredentialStore {
  const keyFor = (providerId: string): string => `${CREDENTIAL_PREFIX}${providerId}`;
  const chains = new Map<string, Promise<void>>();

  const enqueue = <T>(providerId: string, task: () => Promise<T>): Promise<T> => {
    const previous = chains.get(providerId) ?? Promise.resolve();
    const run = previous.then(task, task);
    // Keep the chain alive past failures so one rejected write cannot wedge
    // every later write for this provider.
    const settled: Promise<void> = run.then(
      () => undefined,
      () => undefined,
    );
    chains.set(providerId, settled);
    void settled.then(() => {
      if (chains.get(providerId) === settled) chains.delete(providerId);
    });
    return run;
  };

  const read = async (providerId: string): Promise<Credential | undefined> => {
    const raw = await domain.runPromise(vault.resolve(keyFor(providerId)));
    if (!raw) return undefined;
    return decodeVaultCredential(raw);
  };

  return {
    read,
    async list(): Promise<readonly CredentialInfo[]> {
      const metas = domain.runSync(vault.listMeta());
      const out: CredentialInfo[] = [];
      for (const m of metas) {
        if (m.name.startsWith(CREDENTIAL_PREFIX)) {
          const providerId = m.name.slice(CREDENTIAL_PREFIX.length);
          const raw = await domain.runPromise(vault.resolve(m.name)).catch(() => null);
          if (!raw) continue;
          const decoded = decodeVaultCredential(raw);
          if (!decoded) continue;
          out.push({ providerId, type: decoded.type });
        }
      }
      return out;
    },
    modify(
      providerId: string,
      fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    ): Promise<Credential | undefined> {
      return enqueue(providerId, async () => {
        const current = await read(providerId);
        const next = await fn(current);
        // pi-ai contract: `undefined` from `fn` means leave unchanged (e.g.
        // another request already refreshed the credential under the lock).
        // Deleting here would destroy that refreshed credential.
        if (next === undefined) return current;
        const desc = next.type === "oauth" ? `${providerId} OAuth` : `${providerId} API key`;
        await domain.runPromise(vault.set(keyFor(providerId), encodeVaultCredential(next), desc, "llm"));
        return next;
      });
    },
    delete(providerId: string): Promise<void> {
      return enqueue(providerId, async () => {
        domain.runSync(vault.delete(keyFor(providerId)));
      });
    },
  };
}

/**
 * The model registry starts empty; `loadCatalog` fills it with pi-ai's built-in providers on first use. The catalog
 * (about 900 KB of provider data) is a lazy chunk, so a Worker starts without evaluating it.
 */
export function buildModels(
  domain: DomainRuntime,
  vault: Vault["Service"],
): { models: MutableModels; credentials: CredentialStore; loadCatalog: () => Promise<void> } {
  const credentials = createVaultCredentialStore(domain, vault);
  const models = createModels({ credentials });
  let catalog: Promise<void> | undefined;
  const loadCatalog = () =>
    (catalog ??= import("@earendil-works/pi-ai/providers/all").then(({ builtinProviders }) => {
      for (const provider of builtinProviders()) models.setProvider(provider);
    }));
  return { models, credentials, loadCatalog };
}

/**
 * Installs the scripted demo model in dev, from its own module: the demo scripts and the visuals they draw are a
 * development-only payload, so they load on first use instead of riding in every worker bundle. Callers must start this
 * outside a Durable Object's constructor, where any import is I/O the runtime forbids.
 */
export function installDemoModels(models: MutableModels, env: Pick<Env, "DEV_ALLOW_ANON">): Promise<void> {
  if (!isDev(env)) return Promise.resolve();
  return import("./demo.js").then(({ installDemoModel }) => installDemoModel(models));
}

export function parseModelSpec(
  spec: string | null | undefined,
): { provider: string; id: string } | null {
  if (!spec) return null;
  const idx = spec.indexOf("/");
  if (idx <= 0 || idx === spec.length - 1) return null;
  return { provider: spec.slice(0, idx), id: spec.slice(idx + 1) };
}

export function resolveModel(
  models: Models,
  spec: string | null | undefined,
  env?: Pick<Env, "AI_GATEWAY_URL">,
): Model<Api> | undefined {
  const parsed = parseModelSpec(spec);
  if (!parsed) return undefined;
  const model = models.getModel(parsed.provider, parsed.id) as Model<Api> | undefined;
  if (!model) return undefined;
  if (env?.AI_GATEWAY_URL) {
    return {
      ...model,
      baseUrl: env.AI_GATEWAY_URL.replace(/\/$/, ""),
    };
  }
  return model;
}
