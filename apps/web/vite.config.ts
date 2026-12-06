import { fileURLToPath } from "node:url"
import solid from "@solidjs/vite-plugin"
import tailwind from "@tailwindcss/vite"
import { join } from "node:path"
import { defineConfig, type Plugin } from "vite"
import { criticalSprite, deferredSprite, spriteHash } from "./scripts/sprite.ts"

const SPRITE_ASSET = `assets/sprite-${spriteHash}.svg`
const WORDS_WASM_FILE = fileURLToPath(new URL("../../packages/client/node_modules/@pierre/words/dist/words.wasm", import.meta.url))

/**
 * Resolves `@pierre/words/wasm` to an emitted immutable `.wasm` asset URL instead of the base64-inlined
 * `words.wasm.mjs` wrapper, enabling zero-blocking `WebAssembly.instantiateStreaming(fetch(url))`.
 */
function wordsWasmUrl(): Plugin {
  const virtualId = "\0tock:words-wasm-url"
  return {
    name: "tock-words-wasm-url",
    enforce: "pre",
    resolveId(id) {
      if (id === "@pierre/words/wasm") return virtualId
    },
    load(id) {
      if (id === virtualId) return `import wasmUrl from ${JSON.stringify(`${WORDS_WASM_FILE}?url`)};\nexport default wasmUrl;\n`
    },
  }
}

/**
 * The boot document's asset policy, and the split icon sprite.
 *
 * - Only ~10 critical chrome symbols stay inline in index.html (<1 KB gz); the full deferred sprite is emitted as an
 *   immutable hashed asset (`/assets/sprite-<hash>.svg`) and fetched once off the critical path.
 * - Preloads the active typography faces (Allo variable + Source Serif 4 latin variable) and `main.css` (`as="style"`)
 *   so stylesheet bytes arrive in parallel with the JS graph without render-blocking the inline L0 boot shell.
 * - Preloads `bootstrap.ts`'s dynamic app chunk graph while deduplicating every `modulepreload` against Vite's own links.
 */
function bootDocument(): Plugin {
  return {
    name: "tock-boot-document",
    configureServer(server) {
      server.middlewares.use(`/${SPRITE_ASSET}`, (_req, res) => {
        res.statusCode = 200
        res.setHeader("Content-Type", "image/svg+xml; charset=utf-8")
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable")
        res.end(deferredSprite)
      })
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: SPRITE_ASSET,
        source: deferredSprite,
      })
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const bundle = ctx.bundle ?? {}
        const chunks = Object.values(bundle).filter((item) => item.type === "chunk")
        const bundleFiles = Object.keys(bundle)
        const existingHrefs = new Set([...html.matchAll(/\bhref="\/([^"]+)"/g)].map((match) => match[1]!))

        const app = chunks.find((chunk) => chunk.isEntry)?.dynamicImports[0]
        const appChunk = chunks.find((chunk) => chunk.fileName === app)

        const seenPreloads = new Set<string>(existingHrefs)
        const preloads: string[] = []
        for (const file of appChunk ? [appChunk.fileName, ...appChunk.imports] : []) {
          if (seenPreloads.has(file)) continue
          seenPreloads.add(file)
          preloads.push(file)
        }

        const cssFiles = new Set<string>([
          ...(appChunk?.viteMetadata?.importedCss ?? []),
          ...bundleFiles.filter((file) => /^assets\/main-[\w-]+\.css$/.test(file)),
        ])

        const fontPatterns = [/AlloVariable-[\w-]+\.woff2$/, /source-serif-4-latin-wght-normal-[\w-]+\.woff2$/]
        const fonts = fontPatterns
          .map((pattern) => bundleFiles.find((file) => pattern.test(file)))
          .filter((file): file is string => Boolean(file))

        const links = [
          `<meta name="tock-sprite" content="/${SPRITE_ASSET}" />`,
          ...fonts.map((file) => `<link rel="preload" href="/${file}" as="font" type="font/woff2" crossorigin>`),
          ...[...cssFiles]
            .filter((file) => !existingHrefs.has(file))
            .map((file) => `<link rel="preload" href="/${file}" as="style">`),
          ...preloads.map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`),
        ]

        const head = html.replace("</title>", `</title>\n    ${links.join("\n    ")}`)
        return head.replace("</body>", `  ${criticalSprite}\n  </body>`)
      },
    },
  }
}

export default defineConfig({
  plugins: [wordsWasmUrl(), solid(), tailwind(), bootDocument()],
  // t3code's ~ alias: imports read "~/components/ui/button", "~/lib/utils". t3code reaches @pierre/words' core build
  // by path (t3code:apps/web/tsconfig.json paths); `@pierre/words/wasm` is routed to a streaming `.wasm` asset above.
  resolve: {
    alias: {
      "~": join(import.meta.dirname, "src"),
      "@pierre/words/core": fileURLToPath(new URL("../../packages/client/node_modules/@pierre/words/dist/core.js", import.meta.url)),
    },
  },
  optimizeDeps: { exclude: ["@ui-sdk/core"] },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8787", "/ws": { target: "ws://localhost:8787", ws: true } },
  },
  build: {
    target: "es2024",
    cssCodeSplit: true,
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // t3code never merges markdown parsers into one chunk: a path-matched group hoists every member to initial
          // whenever any member is, which dragged sugar-high's 25 grammars and @tiptap/markdown's marked copy into the
          // first load (bundle.md F3, -22.5 KB gz). Each parser now rides with its own lazy consumer.
          groups: [{ name: "solid", test: /node_modules[\\/](solid-js|@solidjs)/ }],
        },
      },
    },
  },
})
