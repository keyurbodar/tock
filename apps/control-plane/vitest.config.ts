import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { clerkPrivateJwk, fakeOutbound } from "./test/fake-outbound";

export default defineConfig(async () => ({
  test: { include: ["test/**/*.test.ts"] },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.test.jsonc" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations("./migrations"),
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
