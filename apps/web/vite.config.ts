import { fileURLToPath } from "node:url"
import solid from "@solidjs/vite-plugin"
import tailwind from "@tailwindcss/vite"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, extname, join, normalize, relative, sep } from "node:path"
import { defineConfig, type Plugin } from "vite"

/** Preloads the text and code fonts the first paint needs, so Allo is in hand before any text lays out. */
function preloadFonts(): Plugin {
  return {
    name: "tock-preload-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter((file) => /\/(Allo|PaperMono)-[\w-]+\.woff2$/.test(file) && !file.includes("Oblique"))
        return files.map((file) => ({ tag: "link", attrs: { rel: "preload", href: `/${file}`, as: "font", type: "font/woff2", crossorigin: "" }, injectTo: "head" as const }))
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
  plugins: [solid(), tailwind(), preloadFonts(), uiSdk()],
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
          groups: [
            { name: "solid", test: /node_modules[\\/](solid-js|@solidjs)/ },
            { name: "content", test: /node_modules[\\/](marked|sugar-high)/ },
          ],
        },
      },
    },
  },
})
