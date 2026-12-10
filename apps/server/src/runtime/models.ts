import type {
  Api,
  Credential,
  CredentialInfo,
  CredentialStore,
  Model,
  Models,
  MutableModels,
} from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { Env } from "../env.js";
import type { Vault } from "../security/vault.js";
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

const CREDENTIAL_PREFIX = "llm:";
const JSON_CRED_PREFIX = "pi_cred_v1:";

function decodeVaultCredential(raw: string): Credential {
  if (raw.startsWith(JSON_CRED_PREFIX)) {
    const parsed = JSON.parse(raw.slice(JSON_CRED_PREFIX.length)) as Credential;
    if (parsed && (parsed.type === "api_key" || parsed.type === "oauth")) {
      return parsed;
    }
  }
  return { type: "api_key", key: raw };
}

function encodeVaultCredential(cred: Credential): string {
  if (cred.type === "api_key" && !cred.env && typeof cred.key === "string") {
    return cred.key;
  }
  return `${JSON_CRED_PREFIX}${JSON.stringify(cred)}`;
}

export function createVaultCredentialStore(vault: Vault): CredentialStore {
  const keyFor = (providerId: string): string => `${CREDENTIAL_PREFIX}${providerId}`;

  return {
    async read(providerId: string): Promise<Credential | undefined> {
      const raw = await vault.resolve(keyFor(providerId));
      if (!raw) return undefined;
      return decodeVaultCredential(raw);
    },
    async list(): Promise<readonly CredentialInfo[]> {
      const metas = vault.listMeta();
      const out: CredentialInfo[] = [];
      for (const m of metas) {
        if (m.name.startsWith(CREDENTIAL_PREFIX)) {
          const providerId = m.name.slice(CREDENTIAL_PREFIX.length);
          const raw = await vault.resolve(m.name).catch(() => null);
          const type = raw?.startsWith(JSON_CRED_PREFIX)
            ? decodeVaultCredential(raw).type
            : "api_key";
          out.push({ providerId, type });
        }
      }
      return out;
    },
    async modify(
      providerId: string,
      fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    ): Promise<Credential | undefined> {
      const current = await this.read(providerId);
      const next = await fn(current);
      if (next) {
        const desc = next.type === "oauth" ? `${providerId} OAuth` : `${providerId} API key`;
        await vault.set(keyFor(providerId), encodeVaultCredential(next), desc, "llm");
      } else {
        vault.delete(keyFor(providerId));
      }
      return next;
    },
    async delete(providerId: string): Promise<void> {
      vault.delete(keyFor(providerId));
    },
  };
}

export function buildModels(vault: Vault): { models: MutableModels; credentials: CredentialStore } {
  const credentials = createVaultCredentialStore(vault);
  const models = builtinModels({ credentials });

  return { models, credentials };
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
