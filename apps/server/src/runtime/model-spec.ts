import type { Api, Model, Models, MutableModels } from "@earendil-works/pi-ai";
import type { Env } from "../env.js";
/** The scripted demo model's spec (apps/server/.dev.vars DEV_ALLOW_ANON=1); never allowed outside dev. */
const DEMO_MODEL = "kiko/demo";

/** The real model a chat runs on when neither KIKO_MODEL (legacy TOCK_MODEL) nor the owner's settings name one. */
export const DEFAULT_MODEL = "opencode-go/deepseek-v4.1-flash";

/** The provider the boot seed writes OPENCODE_API_KEY under (vault secret `llm:opencode-go`). */
export const OPENCODE_PROVIDER = "opencode-go";

type ModelEnv = Pick<Env, "DEV_ALLOW_ANON" | "KIKO_MODEL" | "TOCK_MODEL">;

/** The dev flag (apps/server/.dev.vars, never deployed) is the only thing that unlocks the demo model and fixtures. */
const isDev = (env: Pick<Env, "DEV_ALLOW_ANON">): boolean => env.DEV_ALLOW_ANON === "1";

const isDemoSpec = (spec: string): boolean =>
  parseModelSpec(spec)?.provider === parseModelSpec(DEMO_MODEL)!.provider;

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
export const chatModelSpec = (env: ModelEnv, chosen: string | null | undefined): string =>
  allowedSpec(env, chosen) ?? defaultModelSpec(env);

export const usesDemo = (spec: string): boolean => isDemoSpec(spec);

/**
 * Installs the scripted demo model in dev, from its own module: the demo scripts and the visuals they draw are a
 * development-only payload, so they load on first use instead of riding in every worker bundle. Callers must start this
 * outside a Durable Object's constructor, where any import is I/O the runtime forbids.
 */
export function installDemoModels(
  models: MutableModels,
  env: Pick<Env, "DEV_ALLOW_ANON">,
): Promise<void> {
  if (!isDev(env)) return Promise.resolve();
  return import("./demo.js").then(({ installDemoModel }) => installDemoModel(models));
}

export interface ModelSpec {
  readonly provider: string;
  readonly id: string;
}

export function parseModelSpec(spec: string | null | undefined): ModelSpec | null {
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
