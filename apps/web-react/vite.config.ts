import { execSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { join } from "node:path"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"
import { defineConfig, type Plugin } from "vite"

const WORDS_WASM_FILE = fileURLToPath(new URL("../../packages/client/node_modules/@pierre/words/dist/words.wasm", import.meta.url))

const fixturesEnabled = process.env.VITE_FIXTURES === "1" || process.env.VITE_FIXTURES === "true"

function resolveWebBuildId(): string {
  const explicit = process.env.KIKO_WEB_BUILD_ID?.trim()
  if (explicit) return explicit
  const ts = Date.now().toString(36)
  try {
    const sha = execSync("git rev-parse --short HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    if (sha) return `${sha}-${ts}`
  } catch {
    // Fallback when git metadata is unavailable
  }
  return `build-${ts}`
}

function emitBuildMeta(buildId: string): Plugin {
  return {
    name: "kiko-build-meta",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "build-meta.json",
        source: JSON.stringify({ buildId, builtAt: new Date().toISOString() }),
      })
    },
  }
}

/**
 * Resolves `@pierre/words/wasm` to an emitted immutable `.wasm` asset URL instead of the base64-inlined
 * `words.wasm.mjs` wrapper, enabling zero-blocking `WebAssembly.instantiateStreaming(fetch(url))`.
 */
function wordsWasmUrl(): Plugin {
  const virtualId = "\0kiko:words-wasm-url"
  return {
    name: "kiko-words-wasm-url",
    enforce: "pre",
    resolveId(id) {
      if (id === "@pierre/words/wasm") return virtualId
    },
    load(id) {
      if (id === virtualId) return `import wasmUrl from ${JSON.stringify(`${WORDS_WASM_FILE}?url`)};\nexport default wasmUrl;\n`
    },
  }
}

function inlineBootLogo(): Plugin {
  const logoSvg = readFileSync(join(import.meta.dirname, "public/brand/yuki-fuji.svg"), "utf8").trim()
  return {
    name: "kiko-inline-boot-logo",
    transformIndexHtml(html) {
      return html.replace('<img src="/brand/yuki-fuji.svg" alt="" />', logoSvg)
    },
  }
}

function preloadFonts(): Plugin {
  return {
    name: "kiko-preload-fonts",
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const bundle = ctx.bundle ?? {}
        const bundleFiles = Object.keys(bundle)
        const existingHrefs = new Set(
          [...html.matchAll(/\bhref="\/([^"]+)"/g)].map((match) => match[1]!),
        )
        const fontPatterns = [
          /AlloVariable-[\w-]+\.woff2$/,
          /source-serif-4-latin-wght-normal-[\w-]+\.woff2$/,
        ]
        const fonts = fontPatterns
          .map((pattern) => bundleFiles.find((file) => pattern.test(file)))
          .filter((file): file is string => Boolean(file) && !existingHrefs.has(file))
        if (fonts.length === 0) return html
        const links = fonts.map(
          (file) => `<link rel="preload" href="/${file}" as="font" type="font/woff2" crossorigin>`,
        )
        return html.replace("</title>", `</title>\n    ${links.join("\n    ")}`)
      },
    },
  }
}

export default defineConfig(({ command }) => {
  const webBuildId = command === "build" ? resolveWebBuildId() : "dev"
  return {
    define: {
      __KIKO_WEB_BUILD_ID__: JSON.stringify(webBuildId),
    },
    plugins: [
      wordsWasmUrl(),
      inlineBootLogo(),
      preloadFonts(),
      ...(command === "build" ? [emitBuildMeta(webBuildId)] : []),
    ...(fixturesEnabled
      ? [
          {
            name: "kiko-fixtures-preload-stub",
            configureServer(server: {
              middlewares: {
                use: (
                  fn: (
                    req: {
                      url?: string
                      method?: string
                      headers?: Record<string, string | string[] | undefined>
                      on?: (event: string, cb: (chunk?: Uint8Array) => void) => void
                    },
                    res: {
                      statusCode: number
                      setHeader: (k: string, v: string) => void
                      end: (b: string) => void
                    },
                    next: () => void,
                  ) => void,
                ) => void
              }
            }) {
              let uploadSeq = 0
              server.middlewares.use((req, res, next) => {
                if (req.url === "/api/sessions") {
                  res.setHeader("content-type", "application/json")
                  res.end(JSON.stringify({ threads: [], olderSettled: null }))
                  return
                }
                if (req.url?.startsWith("/api/link/icon")) {
                  res.setHeader("content-type", "image/svg+xml")
                  res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="none" stroke="#888" stroke-width="1.5"/></svg>')
                  return
                }
                if (req.method === "POST" && req.url?.startsWith("/api/files")) {
                  let total = 0
                  req.on?.("data", (chunk) => {
                    total += chunk?.length ?? 0
                  })
                  req.on?.("end", () => {
                    const rawName = req.headers?.["x-file-name"]
                    const nameHeader = Array.isArray(rawName) ? rawName[0] : rawName
                    const name = nameHeader ? decodeURIComponent(nameHeader) : "attachment"
                    const rawMime = req.headers?.["content-type"]
                    const mime = (Array.isArray(rawMime) ? rawMime[0] : rawMime) || "application/octet-stream"
                    res.statusCode = 201
                    res.setHeader("content-type", "application/json")
                    res.end(
                      JSON.stringify({
                        id: `fx-upload-${++uploadSeq}`,
                        name,
                        mime,
                        size: total,
                        sessionId: null,
                        createdAt: Date.now(),
                      }),
                    )
                  })
                  return
                }
                next()
              })
            },
          },
        ]
      : []),
    react({
      babel: {
        plugins: [["babel-plugin-react-compiler", {}]],
      },
    }),
    tailwind(),
  ],
  resolve: {
    alias: {
      "~": join(import.meta.dirname, "src"),
      "@pierre/words/core": fileURLToPath(new URL("../../packages/client/node_modules/@pierre/words/dist/core.js", import.meta.url)),
    },
  },
  server: {
    port: 5174,
    proxy: {
      "/api": "http://localhost:8787",
      "/ws": { target: "ws://localhost:8787", ws: true },
    },
  },
  build: {
    target: "es2024",
    cssCodeSplit: true,
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/shiki")) return "shiki"
          if (id.includes("node_modules/pdfjs-dist")) return "pdfjs"
          if (id.includes("node_modules/@tiptap") || id.includes("node_modules/prosemirror")) return "tiptap"
        },
        },
      },
    },
  }
})
