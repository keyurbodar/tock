import { readD1Migrations, cloudflareTest } from "@cloudflare/vitest-plugin";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { clerkPrivateJwk } from "../test/fake-outbound.ts";
import { canaryOutbound, CANARY } from "./outbound.ts";

/**
 * Real-Cloudflare canary: the control plane's own Worker and ConnectJob run locally (miniflare, local D1) and deploy
 * the real headless bundle to throwaway kiko-canary-ryz-* Workers in the account from cf.env. Only the OAuth token
 * endpoint (answered with the API token), Clerk's keys and R2 (refused, so no bucket is created) are faked.
 *   set -a; source /home/ubuntu/.capy/work/ryz/cf.env; set +a; bun run --cwd apps/control-plane canary
 */
export default defineConfig(async () => ({
  test: { include: ["canary/**/*.canary.ts"], globals: true, testTimeout: 600_000, hookTimeout: 300_000 },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: fileURLToPath(new URL("./wrangler.canary.jsonc", import.meta.url)) },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(fileURLToPath(new URL("../migrations", import.meta.url))),
          TEST_CLERK_PRIVATE_JWK: clerkPrivateJwk,
          CLERK_JWKS_URL: "https://clerk.test/.well-known/jwks.json",
          CLERK_ISSUER: "https://clerk.test",
          CONTROL_PLANE_MASTER_KEY: "canary-master-key",
          BACKEND_WORKER_NAME: CANARY.fresh,
          CANARY_LEGACY: CANARY.legacy,
          CANARY_BASE: CANARY.base,
          CANARY_COLD: CANARY.cold,
          CANARY_ACCOUNT_ID: CANARY.accountId,
          CANARY_API_TOKEN: CANARY.apiToken,
        },
        outboundService: canaryOutbound,
      },
    }),
  ],
}));
