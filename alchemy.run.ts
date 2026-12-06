import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

const OPTIONAL_VARS = [
  "EMAIL_OWNER",
  "EMAIL_FROM",
  "DEV_ALLOW_ANON",
  "ACCESS_TEAM_DOMAIN",
  "ACCESS_AUD",
  "VAPID_PUBLIC_KEY",
  "VAPID_SUBJECT",
] as const;

const OPTIONAL_SECRETS = [
  "TOCK_ACCESS_KEY",
  "TOCK_VAULT_SECRET",
  "VAPID_PRIVATE_KEY",
  "OPENCODE_GO_API_KEY",
  "OPENCODE_ZEN_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "XAI_API_KEY",
  "BRAVE_API_KEY",
] as const;

export default Alchemy.Stack(
  "Tock",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const files = yield* Cloudflare.R2.Bucket("Files");
    const defaultTimezone = yield* Config.String("DEFAULT_TIMEZONE").pipe(Config.withDefault("UTC"));

    const optionalEnv: Record<string, string | Redacted.Redacted<string>> = {};
    for (const key of OPTIONAL_VARS) {
      const value = yield* Config.option(Config.String(key));
      if (Option.isSome(value)) optionalEnv[key] = value.value;
    }
    for (const key of OPTIONAL_SECRETS) {
      const value = yield* Config.option(Config.Redacted(key));
      if (Option.isSome(value)) optionalEnv[key] = value.value;
    }

    const worker = yield* Cloudflare.Worker("Tock", {
      main: "./apps/server/src/index.ts",
      compatibility: {
        date: "2026-09-01",
        flags: ["nodejs_compat"],
      },
      cache: {
        enabled: true,
      },
      codeUpdateStrategy: {
        mode: "deferred",
        maxDelay: "1 minute",
      },
      observability: {
        enabled: true,
        logs: { enabled: true, invocationLogs: true },
      },
      assets: {
        directory: "./apps/web/dist",
        htmlHandling: "auto-trailing-slash",
        notFoundHandling: "single-page-application",
        runWorkerFirst: [
          "/api/*",
          "/ws",
          "/p/*",
          "/mcp",
          "/mcp/*",
          "/oauth/*",
          "/.well-known/*",
          "/assets/*",
        ],
      },
      env: {
        TOCK_DO: Cloudflare.DurableObject("TOCK_DO", {
          className: "TockDO",
          storage: "sqlite",
        }),
        FILES: files,
        DEFAULT_TIMEZONE: defaultTimezone,
        ...optionalEnv,
      },
    });

    return {
      url: worker.url,
      filesBucket: files.bucketName,
    };
  }),
);
