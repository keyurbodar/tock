#!/usr/bin/env bun
/**
 * Streaming perf probe: sends the demo model's long-reply prompt in a fresh chat and samples every frame while it streams.
 * Reports fps (rAF), long tasks, main-thread busy share (CDP TaskDuration), DOM mutations per frame, layout shifts and
 * the streaming bubble's per-frame height steps and on-screen bottom-edge steps. Usage: bun scripts/stream-perf.ts [url] [rates...]
 * Point it at wrangler dev (:8787 serves the production build) for production numbers.
 */
const BASE = process.argv[2] ?? "http://localhost:8787"
const RATES = (process.argv.slice(3).length ? process.argv.slice(3) : ["1", "4"]).map(Number)
const PROMPT = process.env.STREAM_PROMPT ?? "Write one long paragraph about the retry path"
const SEED = Number(process.env.STREAM_SEED ?? 12)

function ab(...args: string[]): string {
  const run = Bun.spawnSync(["agent-browser", ...args], { stdout: "pipe", stderr: "pipe" })
  const out = run.stdout.toString().trim()
  if (run.exitCode !== 0) throw new Error("agent-browser " + args.join(" ") + " failed: " + (run.stderr.toString().trim() || out))
  return out
}
const decode = (out: string): string => (out.startsWith('"') ? (JSON.parse(out) as string) : out)
const js = <T>(code: string): T => JSON.parse(decode(ab("eval", "JSON.stringify((() => { " + code + " })())"))) as T
const until = (read: () => boolean, what: string, ms = 20000) => {
  const end = Date.now() + ms
  while (!read()) {
    if (Date.now() > end) throw new Error("timed out waiting for " + what)
    Bun.sleepSync(100)
  }
}

async function cdp() {
  const ws = new WebSocket(ab("get", "cdp-url"))
  await new Promise((ok, fail) => ((ws.onopen = ok), (ws.onerror = fail)))
  let next = 0
  const waiting = new Map<number, (msg: any) => void>()
  ws.onmessage = (e) => {
    const msg = JSON.parse(String(e.data))
    if (msg.id !== undefined) waiting.get(msg.id)?.(msg)
  }
  const raw = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<any>((ok, fail) => {
      const id = ++next
      waiting.set(id, (msg) => (waiting.delete(id), msg.error ? fail(new Error(method + ": " + msg.error.message)) : ok(msg.result)))
      ws.send(JSON.stringify({ id, method, params, sessionId }))
    })
  const href = js<string>("return location.href")
  const { targetInfos } = await raw("Target.getTargets")
  const page = targetInfos.find((t: any) => t.type === "page" && t.url === href)
  const { sessionId } = await raw("Target.attachToTarget", { targetId: page.targetId, flatten: true })
  return { send: (m: string, p: object = {}) => raw(m, p, sessionId), close: () => ws.close() }
}

const SAMPLER = String.raw`(() => {
  const S = (window.__perf = { t: [], h: [], bottom: [], muts: 0, nodes: 0, shiftList: [], long: 0, longMs: 0, done: false })
  const mo = new MutationObserver((list) => { S.muts += list.length; for (const r of list) S.nodes += r.addedNodes.length + r.removedNodes.length })
  const root = document.querySelector("#main") ?? document.body
  mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
  const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (e.entryType === "layout-shift" && !e.hadRecentInput) S.shiftList.push([e.startTime, e.value, e.sources.map((s) => s.node ? (s.node.className || s.node.nodeName) : "?").join(",")]); if (e.entryType === "longtask") { S.long++; S.longMs += e.duration } } })
  po.observe({ type: "layout-shift", buffered: false }); po.observe({ type: "longtask", buffered: false })
  let quiet = 0
  const tick = (now) => {
    const col = document.querySelector(".tds-transcript:not([data-kept]) .tds-column")
    if (window.__perfSeed && col && col.querySelector(".tds-bubble[data-side=me]") && !col.querySelector(".verify-older")) col.insertAdjacentHTML("afterbegin", "<div class=verify-older style=height:" + window.__perfSeed + "px></div>")
    const b = [...document.querySelectorAll(".tds-transcript:not([data-kept]) .tds-column .tds-bubble[data-side=agent]")].at(-1)
    const r = b ? b.getBoundingClientRect() : null
    S.t.push(now); S.h.push(r ? r.height : 0); S.bottom.push(r ? r.bottom : 0)
    const busy = document.querySelector("button[aria-label='Stop'], .tds-send[data-stop]")
    quiet = busy || document.querySelector(".tds-column .tds-word") ? 0 : quiet + 1
    if (quiet > 60) { S.done = true; mo.disconnect(); po.disconnect(); return }
    requestAnimationFrame(tick)
  }
  window.__perfGo = () => requestAnimationFrame(tick)
  return true
})()`

const out: Record<string, unknown> = {}
ab("open", BASE)
for (const rate of RATES) {
  const id = crypto.randomUUID()
  ab("open", BASE + "/t/" + id)
  until(() => js<boolean>("return !!document.querySelector('.ProseMirror')"), "composer")
  // A chat that already scrolls (SEED messages, 0 for a fresh chat): the reply then grows the scroll range instead of lifting a bottom-anchored column.
  if (SEED > 0) {
    // window.__tockSeed is dev-only, so a production build gets SEED screens of earlier history as one tall block (as the verify journeys do).
    ab("eval", "window.__perfSeed = " + SEED * 100 + "; true")
  }
  ab("click", ".ProseMirror")
  ab("keyboard", "type", PROMPT)
  const c = await cdp()
  await c.send("Performance.enable")
  await c.send("Emulation.setCPUThrottlingRate", { rate })
  ab("eval", SAMPLER)
  if (process.env.PERF_PROFILE) await c.send("Profiler.enable"), await c.send("Profiler.setSamplingInterval", { interval: 200 }), await c.send("Profiler.start")
  const m0 = (await c.send("Performance.getMetrics")).metrics
  ab("eval", "window.__perfGo(); true")
  ab("press", "Enter")
  until(() => js<boolean>("return window.__perf.done"), "the stream to end", 90000)
  const m1 = (await c.send("Performance.getMetrics")).metrics
  if (process.env.PERF_PROFILE) {
    const { profile } = await c.send("Profiler.stop")
    const self = new Map<string, number>()
    const dt = new Map<number, number>()
    profile.samples.forEach((id: number, i: number) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)))
    for (const node of profile.nodes) {
      const f = node.callFrame
      const name = (f.functionName || "(anon)") + " " + f.url.split("/").pop() + ":" + f.lineNumber
      self.set(name, (self.get(name) ?? 0) + (dt.get(node.id) ?? 0) / 1000)
    }
    console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => Math.round(v) + "ms " + k).join("\n"))
  }
  await c.send("Emulation.setCPUThrottlingRate", { rate: 1 })
  c.close()
  const get = (m: any[], n: string) => m.find((x) => x.name === n)?.value ?? 0
  const S = js<any>("return window.__perf")
  // only frames while the bubble was growing count as streaming
  const first = S.h.findIndex((h: number) => h > 0)
  const t: number[] = S.t.slice(first), h: number[] = S.h.slice(first), bot: number[] = S.bottom.slice(first)
  let last = h.length - 1
  while (last > 0 && h[last] === h[last - 1]) last--
  const span = t.slice(0, last + 1)
  const gaps = span.slice(1).map((v, i) => v - span[i]!).sort((a, b) => a - b)
  const dh = h.slice(1, last + 1).map((v, i) => v - h[i]!)
  const db = bot.slice(1, last + 1).map((v, i) => Math.abs(v - bot[i]!))
  const wall = (span.at(-1)! - span[0]!) / 1000
  const pct = (p: number) => Math.round(gaps[Math.min(gaps.length - 1, Math.floor(p * gaps.length))]! * 10) / 10
  out[rate + "x"] = {
    seconds: Math.round(wall * 10) / 10,
    frames: gaps.length,
    fps: Math.round((gaps.length / wall) * 10) / 10,
    p50: pct(0.5), p95: pct(0.95), max: Math.round(gaps.at(-1)!),
    longTasks: S.long, longMs: Math.round(S.longMs),
    mainThreadPct: Math.round(((get(m1, "TaskDuration") - get(m0, "TaskDuration")) / ((get(m1, "Timestamp") - get(m0, "Timestamp")) || 1)) * 100),
    mutations: S.muts, mutationsPerFrame: Math.round((S.muts / Math.max(1, S.t.length)) * 10) / 10, nodesChanged: S.nodes,
    layoutShifts: S.shiftList.filter((x: number[]) => x[0] >= t[0]! && x[0] <= span.at(-1)!).length,
    cls: Math.round(S.shiftList.filter((x: number[]) => x[0] >= t[0]! && x[0] <= span.at(-1)!).reduce((n: number, x: number[]) => n + x[1]!, 0) * 1000) / 1000,
    shiftTimes: S.shiftList.filter((x: number[]) => x[0] >= t[0]! && x[0] <= span.at(-1)!).slice(0, 6).map((x: number[]) => Math.round(x[0]! - t[0]!)),
    scroll: js<number[]>("const s = document.querySelector('.tds-transcript:not([data-kept])'); return [s.scrollTop, s.scrollHeight, s.clientHeight]"),
    shiftSources: [...new Set(S.shiftList.filter((x: number[]) => x[0] >= t[0]! && x[0] <= span.at(-1)!).map((x: string[]) => x[2]))].slice(0, 4),
    heightSteps: dh.filter((d) => Math.abs(d) > 0.5).length,
    heightJumpsOver4px: dh.filter((d) => Math.abs(d) > 4).length,
    bigSteps: dh.map((d, i) => [Math.round(t[i + 1]! - t[0]!), Math.round(d * 10) / 10, Math.round(h[i]!)]).filter((x) => Math.abs(x[1]!) > 8).slice(0, 10),
    maxHeightStep: Math.round(Math.max(0, ...dh.map(Math.abs)) * 10) / 10,
    edgeMovesOver4px: db.filter((d) => d > 4).length,
    maxEdgeMove: Math.round(Math.max(0, ...db) * 10) / 10,
    finalHeight: Math.round(h[last]!),
  }
  console.log(rate + "x", JSON.stringify(out[rate + "x"]))
}
if (process.env.PERF_OUT) await Bun.write(process.env.PERF_OUT, JSON.stringify(out, null, 2))
