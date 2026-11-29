import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: {
          VAULT_MASTER_KEY: "test-master-key-32-bytes-minimum-1234",
          DEV_ALLOW_ANON: "1",
          // Tests never see a developer's real key from .dev.vars, so the vault starts empty.
          OPENCODE_API_KEY: "",
          TOCK_MODEL: ""
        }
      }
    })
  ]
});
