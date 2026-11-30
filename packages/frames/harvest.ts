/**
 * Harvest Capy's CDS frames from Doop into a local cache (never the repo): full HTML through the Doop MCP endpoint
 * (its tool results cut off at ~30 KB, so the endpoint is called directly), plus a 1x PNG and meta per frame.
 * Idempotent: a frame whose updatedAt is unchanged is skipped. Key: DOOP_KEY. Usage:
 *   DOOP_KEY=... bun packages/frames/harvest.ts <out-dir> <page-name-prefix>...   (e.g. "09 ·" "10 ·")
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const KEY = process.env.DOOP_KEY
if (!KEY) throw new Error("DOOP_KEY is not set")
const CANVAS = "tnKVYw9CeC"
const [out = "", ...pages] = process.argv.slice(2)
if (!out || pages.length === 0) throw new Error("usage: harvest.ts <out-dir> <page>...")

let id = 0
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://doop.design/mcp", {
      method: "POST",
      headers: { Authorization: "Bearer " + KEY, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: { ...args, agent_name: "Kern" } } }),
    })
    const body = await res.text()
    if (res.ok) {
      const data = body.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5))
      const msg = JSON.parse(data.length > 0 ? data[data.length - 1]! : body) as { result?: { content: { text: string }[]; isError?: boolean }; error?: unknown }
      if (msg.result && !msg.result.isError) {
        const text = msg.result.content[0]!.text
        try { return JSON.parse(text) } catch { return text }
      }
      if (attempt >= 3) throw new Error(name + ": " + JSON.stringify(msg.error ?? msg.result).slice(0, 300))
    } else if (attempt >= 3) throw new Error(name + ": HTTP " + res.status)
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)))
  }
}

type Frame = { id: string; name: string; updatedAt?: string; width?: number; height?: number; html?: string; htmlBytes?: number }
type Page = { id: string; name: string; frames: Frame[] }
const canvas = (await call("get_canvas", { canvas_id: CANVAS })) as { pages: Page[]; frames: (Frame & { pageId: string })[] }
const want = canvas.pages.filter((p) => pages.some((n) => p.name.startsWith(n))).map((p) => ({ ...p, frames: canvas.frames.filter((f) => f.pageId === p.id) }))
const missing = pages.filter((n) => !want.some((p) => p.name.startsWith(n)))
if (missing.length) throw new Error("no such page: " + missing.join(", ") + "; pages: " + canvas.pages.map((p) => p.name).join(" | "))

const index: { page: string; id: string; name: string; width?: number; height?: number; htmlBytes?: number }[] = []
const jobs: (() => Promise<void>)[] = []
for (const page of want) {
  const dir = join(out, page.name.slice(0, 2))
  mkdirSync(dir, { recursive: true })
  for (const f of page.frames) {
    jobs.push(async () => {
      const metaPath = join(dir, f.id + ".json")
      const old = existsSync(metaPath) ? (JSON.parse(readFileSync(metaPath, "utf8")) as Frame) : undefined
      let meta = old
      if (!old || !f.updatedAt || old.updatedAt !== f.updatedAt || !existsSync(join(dir, f.id + ".html"))) {
        const full = (await call("get_frame", { frame_id: f.id, expand_components: true })) as Frame
        // htmlBytes counts the stored markup; expanded component instances make the returned HTML longer, never shorter.
        if (!full.html || Buffer.byteLength(full.html) < (full.htmlBytes ?? 0)) throw new Error(f.id + ": html " + full.html?.length + " of " + full.htmlBytes)
        writeFileSync(join(dir, f.id + ".html"), full.html)
        meta = { id: f.id, name: full.name, updatedAt: full.updatedAt, width: full.width, height: full.height, htmlBytes: full.htmlBytes }
        writeFileSync(metaPath, JSON.stringify(meta))
      }
      if (!existsSync(join(dir, f.id + ".png")) || meta !== old) {
        // Doop renders PNGs on demand and rate-limits them (429/502): back off and retry.
        let png = await fetch("https://doop.design/i/" + f.id + ".png?scale=1")
        for (let attempt = 1; !png.ok && attempt <= 6; attempt++) {
          await new Promise((r) => setTimeout(r, 4000 * attempt))
          png = await fetch("https://doop.design/i/" + f.id + ".png?scale=1")
        }
        if (!png.ok) throw new Error(f.id + ": png HTTP " + png.status)
        writeFileSync(join(dir, f.id + ".png"), new Uint8Array(await png.arrayBuffer()))
      }
      index.push({ page: page.name, id: f.id, name: meta!.name, width: meta!.width, height: meta!.height, htmlBytes: meta!.htmlBytes })
    })
  }
}
const failed: string[] = []
const queue = [...jobs]
await Promise.all(Array.from({ length: 4 }, async () => { for (let job = queue.shift(); job; job = queue.shift()) await job().catch((e: Error) => { failed.push(e.message) }) }))
index.sort((a, b) => (a.page + a.name).localeCompare(b.page + b.name))
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 1))
console.log("frames", index.length, "failed", failed.length)
for (const f of failed) console.log("  " + f)
