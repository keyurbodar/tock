import { join } from "node:path"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [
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
