import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  // One worker for every test file: the pool's per-file worker teardown crashes workerd on this version (a 1009 close
  // surfaces as an unhandled WebSocket error and takes the worker with it), which fails the run after the tests pass.
  // Files already name their own durable object, so a shared worker changes nothing about what each test sees.
  test: { isolate: false },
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
