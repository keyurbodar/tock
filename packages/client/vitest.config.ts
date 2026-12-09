import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // t3code reaches @pierre/words' core build the same way (t3code:apps/web/tsconfig.json paths).
    alias: {
      "@pierre/words/core": fileURLToPath(new URL("./node_modules/@pierre/words/dist/core.js", import.meta.url)),
      "@pierre/words/wasm": fileURLToPath(new URL("./node_modules/@pierre/words/dist/words.wasm.mjs", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    // t3code's change-request naming reads its source-control host registry, which Kiko does not port
    // (packages/client/src/stubs/sourceControlClients.ts); that one case stays out, the rest run as written.
    testNamePattern: /^(?!.*names a linked change request with its host's term)/,
  },
});
