#!/usr/bin/env node
/**
 * Live check of the backend Worker contracts C1, C2, C3 and C6 from a real browser on another origin.
 * Usage: node scripts/live-edge-contracts.mjs <backend-origin> <access-key> [page-origin-port]
 * Serves a blank page on http://localhost:<port> (default 5202) so every request is cross-origin, then drives
 * Chromium with Playwright. Prints one JSON line per scenario and exits 1 when any scenario fails.
 */
import { createServer } from "node:http"
import { chromium } from "playwright"

const [backend, accessKey, portArg] = process.argv.slice(2)
if (!backend || !accessKey) {
  console.error("usage: live-edge-contracts.mjs <backend-origin> <access-key> [page-port]")
  process.exit(2)
}
const port = Number(portArg ?? 5202)
const server = createServer((_, res) => res.end("<!doctype html><title>edge contracts</title>"))
await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve))

const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
await page.goto(`http://localhost:${port}/`)

const b64url = (s) => Buffer.from(s, "utf8").toString("base64url")
const scenarios = {
  "C1 health reports protocol 4": async () =>
    page.evaluate(async (origin) => {
      const body = await (await fetch(`${origin}/api/v1/health`)).json()
      return { pass: body.protocol === 4, detail: { protocol: body.protocol, version: body.version } }
    }, backend),
  "C2 WebSocket authenticates by subprotocol and answers an RPC": async () =>
    page.evaluate(
      async ({ origin, protocols }) =>
        new Promise((resolve) => {
          const url = origin.replace(/^http/, "ws") + "/ws"
          let ws
          try {
            ws = new WebSocket(url, protocols)
          } catch (error) {
            resolve({ pass: false, detail: String(error) })
            return
          }
          const timer = setTimeout(() => resolve({ pass: false, detail: "no answer in 10 s" }), 10_000)
          ws.onerror = () => {
            clearTimeout(timer)
            resolve({ pass: false, detail: "socket error (handshake refused)" })
          }
          ws.onopen = () => ws.send(JSON.stringify({ _tag: "Request", id: "1", tag: "owner.get", payload: {}, headers: [] }))
          ws.onmessage = (event) => {
            const frame = JSON.parse(event.data)
            if (frame._tag !== "Exit") return
            clearTimeout(timer)
            resolve({ pass: ws.protocol === "kiko.v4" && frame.exit._tag === "Success", detail: { protocol: ws.protocol, exit: frame.exit._tag } })
            ws.close()
          }
        }),
      { origin: backend, protocols: ["kiko.v4", "kiko.auth." + b64url(accessKey)] },
    ),
  "C3 401 is typed and readable cross-origin": async () =>
    page.evaluate(async (origin) => {
      try {
        const res = await fetch(`${origin}/api/v1/status`)
        const body = await res.json()
        return { pass: res.status === 401 && body.error === "unauthorized", detail: { status: res.status, body } }
      } catch (error) {
        return { pass: false, detail: "blocked: " + String(error) }
      }
    }, backend),
  "C3 preflight allows x-kiko-protocol from a loopback dev origin": async () =>
    page.evaluate(
      async ({ origin, key }) => {
        try {
          const res = await fetch(`${origin}/api/v1/status`, { headers: { authorization: `Bearer ${key}`, "x-kiko-protocol": "4" } })
          return { pass: res.status === 200, detail: { status: res.status } }
        } catch (error) {
          return { pass: false, detail: "blocked: " + String(error) }
        }
      },
      { origin: backend, key: accessKey },
    ),
  "C6 Server-Timing is readable cross-origin": async () =>
    page.evaluate(
      async ({ origin, key }) => {
        try {
          const res = await fetch(`${origin}/api/v1/status`, { headers: { authorization: `Bearer ${key}` } })
          const timing = res.headers.get("server-timing") ?? ""
          const names = timing.split(",").map((entry) => entry.trim().split(";")[0])
          return { pass: ["auth", "handler", "total"].every((n) => names.includes(n)), detail: timing }
        } catch (error) {
          return { pass: false, detail: "blocked: " + String(error) }
        }
      },
      { origin: backend, key: accessKey },
    ),
}

let failed = 0
for (const [name, run] of Object.entries(scenarios)) {
  const result = await run().catch((error) => ({ pass: false, detail: String(error) }))
  if (!result.pass) failed += 1
  console.log(JSON.stringify({ scenario: name, ...result }))
}
await browser.close()
server.close()
process.exit(failed ? 1 : 0)
