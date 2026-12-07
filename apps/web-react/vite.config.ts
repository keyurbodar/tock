import { join } from "node:path"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [
    ...(process.env.VITE_FIXTURES
      ? [
          {
            name: "tock-fixtures-preload-stub",
            configureServer(server: { middlewares: { use: (fn: (req: { url?: string }, res: { setHeader: (k: string, v: string) => void; end: (b: string) => void }, next: () => void) => void) => void } }) {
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
          if (id.includes("node_modules/echarts")) return "echarts"
          if (id.includes("node_modules/pdfjs-dist")) return "pdfjs"
          if (id.includes("node_modules/lexical") || id.includes("node_modules/@lexical")) return "lexical"
        },
      },
    },
  },
})
