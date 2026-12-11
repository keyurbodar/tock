import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { clerkPrivateJwk, fakeOutbound } from "./test/fake-outbound.ts";

export default defineConfig(async () => ({
  test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: fileURLToPath(new URL("./wrangler.test.jsonc", import.meta.url)) },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(fileURLToPath(new URL("./migrations", import.meta.url))),
          TEST_CLERK_PRIVATE_JWK: clerkPrivateJwk,
          CLERK_JWKS_URL: "https://clerk.test/.well-known/jwks.json",
          CLERK_ISSUER: "https://clerk.test",
          CONTROL_PLANE_MASTER_KEY: "test-master-key",
        },
        outboundService: fakeOutbound,
      },
    }),
  ],
}));
