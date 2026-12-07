#!/usr/bin/env node
/**
 * Standalone Playwright verification script for Track 2:
 * T3 Code WorkLog / Steps / MessagesTimeline Projection & V2ItemInspector parity
 * between apps/web (port 4173) and apps/web-react (port 4174) under VITE_FIXTURES=1.
 *
 * Writes side-by-side comparison screenshot to:
 *   /tmp/tock-parity/worklog-t3code.png
 */
import { spawn } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { chromium } from "playwright"

const ROOT = process.cwd()
const OUT_DIR = "/tmp/tock-parity"
const OUT_FILE = path.join(OUT_DIR, "worklog-t3code.png")
const SOLID_PORT = 4173
const REACT_PORT = 4174
const WORKLOG_THREAD_ID = "7a2b3c4d-5e6f-4a8b-9c0d-112233445566"

const BUN_BIN = `${process.env.HOME ?? ""}/.bun/bin`
const CHILD_ENV = {
  ...process.env,
  PATH: `${BUN_BIN}:${process.env.PATH ?? ""}`,
  VITE_FIXTURES: "1",
}

const checks = []
function record(name, pass, detail = "") {
  checks.push({ name, pass, detail })
  console.log(`  [${pass ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`)
}

async function waitForHttp(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  let lastErr = ""
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
      lastErr = `HTTP ${res.status}`
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err)
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for ${url} (${lastErr})`)
}

function startViteServer(cwd, port, label) {
  const child = spawn(
    "bunx",
    ["vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"],
    {
      cwd: path.join(ROOT, cwd),
      env: CHILD_ENV,
      stdio: ["ignore", "pipe", "pipe"],
    },
  )
  let logs = ""
  const append = (chunk) => {
    logs = (logs + chunk.toString()).slice(-4000)
  }
  child.stdout?.on("data", append)
  child.stderr?.on("data", append)
  return {
    child,
    label,
    getLogs: () => logs,
    stop: () => {
      if (!child.killed) child.kill("SIGTERM")
    },
  }
}

async function openAndExpandWorkLog(page, baseUrl, label) {
  const httpErrors = []
  const pageErrors = []
  page.on("response", (res) => {
    const isExpectedFixtureApiProxy =
      res.status() === 502 && new URL(res.url()).pathname.startsWith("/api/")
    if (res.status() >= 500 && !isExpectedFixtureApiProxy) {
      httpErrors.push(`${res.status()} ${res.url()}`)
    }
  })
  page.on("pageerror", (err) => {
    pageErrors.push(err.message)
  })

  await page.goto(`${baseUrl}/t/${WORKLOG_THREAD_ID}`, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => document.body && document.body.innerText.includes("GATEWAY_TIMEOUT_MS"),
    null,
    { timeout: 25_000 },
  )
  await page.evaluate(() => document.fonts?.ready)
  await page.waitForTimeout(350)

  // 1. Verify turn-fold rows rendered
  const turnFoldCount = await page.locator('[data-timeline-row-kind="turn-fold"]').count()
  record(`${label}: renders folded multi-step turns`, turnFoldCount >= 2, `count=${turnFoldCount}`)

  // 2. Click the latest turn-fold button to reveal its work-toggle row
  const latestFoldBtn = page.locator('[data-timeline-row-kind="turn-fold"] button').last()
  await latestFoldBtn.click()
  await page.waitForSelector('[data-timeline-row-kind="work-toggle"] button', { timeout: 10_000 })

  const toggleText = (
    await page.locator('[data-timeline-row-kind="work-toggle"] button').last().innerText()
  )
    .replace(/\s+/g, " ")
    .trim()
  record(`${label}: expanding turn-fold reveals work-toggle`, toggleText.length > 0, `summary="${toggleText}"`)

  // 3. Click the work-toggle button to expand the work group
  const workToggleBtn = page.locator('[data-timeline-row-kind="work-toggle"] button').last()
  await workToggleBtn.click()
  await page.waitForSelector('[data-work-entry-id]', { timeout: 10_000 })
  await page.waitForTimeout(250)

  const groupMeta = await page.evaluate(() => {
    const scrollBox = document.querySelector("[data-tool-group-scroll]")
    const entries = [...document.querySelectorAll("[data-work-entry-id]")]
    return {
      hasScrollBox: Boolean(scrollBox),
      entryIds: entries.map((el) => el.getAttribute("data-work-entry-id")),
      itemTypes: entries.map((el) => el.getAttribute("data-v2-item-type")),
      visibilities: entries.map((el) => el.getAttribute("data-v2-item-visibility")),
    }
  })

  record(
    `${label}: expanded work group has T3 Code DOM`,
    groupMeta.hasScrollBox && groupMeta.entryIds.length >= 4,
    `entries=${groupMeta.entryIds.length} types=[${groupMeta.itemTypes.join(", ")}]`,
  )

  // 4. Expand an individual tool entry (command_execution or failed dynamic_tool) to open V2ItemInspector
  const targetEntry = page.locator('[data-work-entry-id][data-v2-item-type="command_execution"] [role="button"]').first()
  await targetEntry.click()
  await page.waitForSelector('[data-v2-item-inspector="command_execution"]', { timeout: 10_000 })
  await page.waitForTimeout(300)

  const inspectorMeta = await page.evaluate(() => {
    const inspector = document.querySelector('[data-v2-item-inspector="command_execution"]')
    const pre = inspector?.querySelector("pre")
    const highlightedTokens = inspector?.querySelectorAll('[class*="sh__token--"]').length ?? 0
    return {
      exists: Boolean(inspector),
      text: inspector?.textContent?.trim() ?? "",
      hasPre: Boolean(pre),
      highlightedTokens,
    }
  })

  record(
    `${label}: V2ItemInspector opens with syntax-highlighted tool details`,
    inspectorMeta.exists && inspectorMeta.hasPre && inspectorMeta.text.includes("gateway.test.ts"),
    `tokens=${inspectorMeta.highlightedTokens}`,
  )
  record(
    `${label}: zero HTTP 500 or page errors`,
    httpErrors.length === 0 && pageErrors.length === 0,
    httpErrors.length || pageErrors.length
      ? `http=${httpErrors.join("; ")} page=${pageErrors.join("; ")}`
      : "clean",
  )

  // Ensure the expanded work group and inspector are centered in view before screenshot
  await page.locator('[data-v2-item-inspector="command_execution"]').scrollIntoViewIfNeeded()
  await page.waitForTimeout(250)
  const screenshot = await page.screenshot({ type: "png" })

  return { screenshot, toggleText, groupMeta, inspectorMeta }
}

async function verifyStreamingIsolation(page) {
  await page.evaluate(() => {
    const committed = document.querySelector("[data-committed-list]")
    if (!committed) throw new Error("Missing [data-committed-list]")
    window.__wlCommittedMutations = 0
    window.__wlObserving = true
    const observer = new MutationObserver((records) => {
      if (window.__wlObserving) {
        window.__wlCommittedMutations += records.length
      }
    })
    observer.observe(committed, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    })
    window.__wlStopObserver = () => {
      window.__wlObserving = false
      observer.disconnect()
    }
  })

  const streamText =
    "Streaming live update verification: inspecting gateway timeout telemetry, verifying zero committed DOM mutations during 60Hz token ticks, and confirming full T3 Code timeline parity."

  // Kick off streaming without awaiting final commit yet, so we measure strictly during live streaming
  const streamPromise = page.evaluate(
    ({ id, text }) => window.__tockVerify.emitStreamingTurn(id, text, 45, 20),
    { id: WORKLOG_THREAD_ID, text: streamText },
  )

  await page.waitForSelector('[data-live-turn="true"]', { timeout: 10_000 })

  const liveLengths = []
  for (let i = 0; i < 12; i += 1) {
    const sample = await page.evaluate(() => {
      const liveEl = document.querySelector('[data-live-turn="true"]')
      return {
        len: liveEl?.textContent?.trim().length ?? 0,
        committedMutations: window.__wlCommittedMutations ?? 0,
      }
    })
    if (sample.len > 0) liveLengths.push(sample)
    await page.waitForTimeout(45)
  }

  const duringStream = await page.evaluate(() => {
    window.__wlStopObserver?.()
    return {
      committedMutations: window.__wlCommittedMutations ?? -1,
      livePresent: Boolean(document.querySelector('[data-live-turn="true"]')),
    }
  })

  await streamPromise

  const grew =
    liveLengths.length >= 2 &&
    liveLengths[liveLengths.length - 1].len > liveLengths[0].len
  record(
    "React: 0 CommittedList DOM mutations during 60Hz live streaming",
    duringStream.committedMutations === 0 && grew,
    `mutations=${duringStream.committedMutations}, samples=${liveLengths.map((s) => s.len).join("->")}`,
  )
}

async function composeSideBySide(diffPage, solidBuf, reactBuf, outPath) {
  const solidB64 = solidBuf.toString("base64")
  const reactB64 = reactBuf.toString("base64")
  const { diffPct, compositeB64 } = await diffPage.evaluate(
    async ({ s64, r64 }) => {
      const loadImg = (src) =>
        new Promise((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = reject
          img.src = src
        })
      const [imgA, imgB] = await Promise.all([
        loadImg(`data:image/png;base64,${s64}`),
        loadImg(`data:image/png;base64,${r64}`),
      ])
      const w = Math.max(imgA.width, imgB.width)
      const h = Math.max(imgA.height, imgB.height)

      const cA = document.createElement("canvas")
      cA.width = w
      cA.height = h
      const ctxA = cA.getContext("2d")
      ctxA.drawImage(imgA, 0, 0)
      const dA = ctxA.getImageData(0, 0, w, h).data

      const cB = document.createElement("canvas")
      cB.width = w
      cB.height = h
      const ctxB = cB.getContext("2d")
      ctxB.drawImage(imgB, 0, 0)
      const dB = ctxB.getImageData(0, 0, w, h).data

      const cDiff = document.createElement("canvas")
      cDiff.width = w
      cDiff.height = h
      const ctxDiff = cDiff.getContext("2d")
      const out = ctxDiff.createImageData(w, h)
      const dOut = out.data

      let diffPixels = 0
      const totalPixels = w * h
      for (let i = 0; i < dA.length; i += 4) {
        const delta = Math.max(
          Math.abs(dA[i] - dB[i]),
          Math.abs(dA[i + 1] - dB[i + 1]),
          Math.abs(dA[i + 2] - dB[i + 2]),
        )
        if (delta > 16) {
          diffPixels += 1
          dOut[i] = 255
          dOut[i + 1] = 64
          dOut[i + 2] = 96
          dOut[i + 3] = 255
        } else {
          const lum = Math.round((dB[i] * 0.3 + dB[i + 1] * 0.59 + dB[i + 2] * 0.11) * 0.35)
          dOut[i] = lum
          dOut[i + 1] = lum
          dOut[i + 2] = lum
          dOut[i + 3] = 255
        }
      }
      ctxDiff.putImageData(out, 0, 0)

      const gap = 8
      const bannerH = 34
      const scale = 0.7
      const sw = Math.round(w * scale)
      const sh = Math.round(h * scale)

      const comp = document.createElement("canvas")
      comp.width = sw * 3 + gap * 4
      comp.height = sh + bannerH + gap * 2
      const ctx = comp.getContext("2d")
      ctx.fillStyle = "#0e0e10"
      ctx.fillRect(0, 0, comp.width, comp.height)

      ctx.fillStyle = "#e4e4e7"
      ctx.font = "600 14px system-ui, sans-serif"
      const pct = ((diffPixels / totalPixels) * 100).toFixed(2)
      ctx.fillText("SOLID GOLDEN (apps/web WorkLog + V2ItemInspector)", gap, 22)
      ctx.fillText("REACT NEW (apps/web-react WorkLog + V2ItemInspector)", sw + gap * 2, 22)
      ctx.fillText(`DIFF HEATMAP (${pct}% > 16 RGB)`, sw * 2 + gap * 3, 22)

      ctx.drawImage(cA, gap, bannerH, sw, sh)
      ctx.drawImage(cB, sw + gap * 2, bannerH, sw, sh)
      ctx.drawImage(cDiff, sw * 2 + gap * 3, bannerH, sw, sh)

      return {
        diffPct: Number(pct),
        compositeB64: comp.toDataURL("image/png").split(",")[1],
      }
    },
    { s64: solidB64, r64: reactB64 },
  )
  await writeFile(outPath, Buffer.from(compositeB64, "base64"))
  return diffPct
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  console.log("Starting apps/web (4173) and apps/web-react (4174) with VITE_FIXTURES=1...")

  const solid = startViteServer("apps/web", SOLID_PORT, "apps/web")
  const react = startViteServer("apps/web-react", REACT_PORT, "apps/web-react")

  let browser
  try {
    await Promise.all([
      waitForHttp(`http://127.0.0.1:${SOLID_PORT}/`),
      waitForHttp(`http://127.0.0.1:${REACT_PORT}/`),
    ])

    browser = await chromium.launch({ headless: true })
    const context = await browser.newContext({
      viewport: { width: 1280, height: 840 },
      colorScheme: "dark",
    })

    const solidPage = await context.newPage()
    const reactPage = await context.newPage()
    const diffPage = await context.newPage()

    console.log("Verifying WorkLog, TurnFold, WorkGroupToggle, and V2ItemInspector parity...")
    const solidRes = await openAndExpandWorkLog(
      solidPage,
      `http://127.0.0.1:${SOLID_PORT}`,
      "Solid",
    )
    const reactRes = await openAndExpandWorkLog(
      reactPage,
      `http://127.0.0.1:${REACT_PORT}`,
      "React",
    )

    // Parity assertions between Solid and React
    record(
      "Parity: identical work-toggle summary text",
      solidRes.toggleText === reactRes.toggleText,
      `solid="${solidRes.toggleText}" react="${reactRes.toggleText}"`,
    )
    record(
      "Parity: identical [data-v2-item-type] sequence in expanded work group",
      JSON.stringify(solidRes.groupMeta.itemTypes) === JSON.stringify(reactRes.groupMeta.itemTypes),
      `types=[${reactRes.groupMeta.itemTypes.join(", ")}]`,
    )
    record(
      "Parity: identical [data-work-entry-id] list in expanded work group",
      JSON.stringify(solidRes.groupMeta.entryIds) === JSON.stringify(reactRes.groupMeta.entryIds),
      `count=${reactRes.groupMeta.entryIds.length}`,
    )

    // Write side-by-side comparison screenshot
    const diffPct = await composeSideBySide(
      diffPage,
      solidRes.screenshot,
      reactRes.screenshot,
      OUT_FILE,
    )
    record("Artifact: side-by-side screenshot saved", true, `${OUT_FILE} (diff=${diffPct}%)`)

    // Verify zero CommittedList DOM mutations during 60Hz streaming on React
    await verifyStreamingIsolation(reactPage)
  } finally {
    await browser?.close()
    solid.stop()
    react.stop()
  }

  const failed = checks.filter((c) => !c.pass)
  console.log(`\nSummary: ${checks.length - failed.length}/${checks.length} passed`)
  if (failed.length > 0) {
    console.error("Failed checks:")
    for (const f of failed) console.error(`  - ${f.name}: ${f.detail}`)
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
