import { fileURLToPath } from "node:url"
import solid from "@solidjs/vite-plugin"
import tailwind from "@tailwindcss/vite"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, extname, join, normalize, relative, sep } from "node:path"
import { defineConfig, type Plugin } from "vite"
import { sprite } from "./scripts/sprite"

/**
 * The boot document's asset policy, and the icon sprite.
 *
 * - The document carries no stylesheet. A render-blocking <link> in <head> holds the boot shell too: the audited build painted
 *   nothing until 1.6 s because the 41 KB gz CSS raced ten modulepreloads for one pipe (startup.md F1). The app's CSS now
 *   travels with the app chunk, as t3code's does, so only the inline critical CSS the shell needs is in front of the paint.
 * - The emitted Inter face is preloaded, so text does not reflow ~300 ms after paint when the font lands (caching.md F6).
 *   t3code bundles its Electron app's font locally, so this is the web equivalent of that, not a port.
 * - The icon sprite rides in the document, after #app: the app no longer parses 60 KB of path strings at boot, and the
 *   splash ahead of it paints first (scripts/sprite.ts).
 */
function bootDocument(): Plugin {
  return {
    name: "tock-boot-document",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const chunks = Object.values(ctx.bundle ?? {}).filter((item) => item.type === "chunk")
        // The app is bootstrap.ts's dynamic import; its static imports are the rest of the first frame's graph. Vite only
        // preloads a static entry's imports, so name this graph here: the document is where the browser learns what the
        // first frame needs, and the budget measures what the document names.
        const app = chunks.find((chunk) => chunk.isEntry)?.dynamicImports[0]
        const appChunk = chunks.find((chunk) => chunk.fileName === app)
        const preloads = appChunk ? [appChunk.fileName, ...appChunk.imports] : []
        const font = Object.keys(ctx.bundle ?? {}).find((file) => /inter-latin-wght-normal-[\w-]+\.woff2$/.test(file))
        const links = [
          font ? `<link rel="preload" href="/${font}" as="font" type="font/woff2" crossorigin>` : "",
          ...preloads.map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`),
        ].filter(Boolean)
        const head = html.replace("</title>", `</title>\n    ${links.join("\n    ")}`)
        return head.replace("</body>", `  ${sprite}\n  </body>`)
      },
    },
  }
}

/**
 * Serves @ui-sdk/web's browser build (web.js, web.css and its per-component modules) at a versioned path, so visual
 * frames, which are opaque-origin sandboxes with no access to the app bundle, can load it by URL from our own origin.
 * Dev serves it straight from node_modules with CORS; the build copies it into the output. The path reaches the app as
 * __UI_SDK__, so a dependency bump moves it.
 */
function uiSdk(): Plugin {
  const pkg = dirname(createRequire(import.meta.url).resolve("@ui-sdk/web/package.json"))
  const version = (JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")) as { version: string }).version
  const root = join(pkg, "browser")
  const base = "/vendor/ui-sdk/" + version + "/"
  const types: Record<string, string> = { ".js": "text/javascript", ".css": "text/css" }
  return {
    name: "tock-ui-sdk",
    config: () => ({ define: { __UI_SDK__: JSON.stringify(base) } }),
    configureServer(server) {
      server.middlewares.use(base, (req, res, next) => {
        const file = normalize(join(root, decodeURIComponent((req.url ?? "/").split("?")[0]!)))
        if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return next()
        res.setHeader("Access-Control-Allow-Origin", "*")
        res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream")
        res.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const file of readdirSync(root, { recursive: true, withFileTypes: true }))
        if (file.isFile()) {
          const path = join(file.parentPath, file.name)
          this.emitFile({ type: "asset", fileName: (base + relative(root, path)).slice(1), source: readFileSync(path) })
        }
    },
  }
}

export default defineConfig({
  plugins: [solid(), tailwind(), bootDocument(), uiSdk()],
  // t3code's ~ alias: imports read "~/components/ui/button", "~/lib/utils". t3code reaches @pierre/words' core build
  // and its WASM module by path (t3code:apps/web/tsconfig.json paths).
  resolve: {
    alias: {
      "~": join(import.meta.dirname, "src"),
      "@pierre/words/core": fileURLToPath(new URL("../../packages/client/node_modules/@pierre/words/dist/core.js", import.meta.url)),
      "@pierre/words/wasm": fileURLToPath(new URL("../../packages/client/node_modules/@pierre/words/dist/words.wasm.mjs", import.meta.url)),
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
