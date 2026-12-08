#!/usr/bin/env node
/**
 * Standalone Playwright verification script for bubble sizing, font/typography parity,
 * virtua + chatScroller expand/scroll physics, zero overlap, zero scroll yank,
 * zero CommittedList DOM mutations during 60Hz streaming, and Thought/Worked fold labels.
 *
 * Boots apps/web (port 4173) and apps/web-react (port 4174) with VITE_FIXTURES=1.
 * Saves side-by-side comparison screenshot to:
 *   /tmp/tock-parity/fix-bubbles-worklog.png
 */
import { spawn } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { chromium } from "playwright"

const ROOT = process.cwd()
const OUT_DIR = "/tmp/tock-parity"
const OUT_FILE = path.join(OUT_DIR, "fix-bubbles-worklog.png")
const SOLID_PORT = 4173
const REACT_PORT = 4174
const MAIN_PATH = "/"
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

function approxEqual(a, b, tol = 1.0) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol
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

async function sendHiAndMeasureBubbles(page, baseUrl, label) {
  await page.goto(`${baseUrl}${MAIN_PATH}`, { waitUntil: "domcontentloaded" })
  await page.waitForSelector(".tk-bubble-me", { timeout: 25_000 })
  await page.evaluate(() => document.fonts?.ready)
  await page.waitForTimeout(300)

  // Type and send single-line "hi" through the real composer
  const editor = page.locator('[contenteditable="true"], textarea[aria-label="Message input"]').first()
  await editor.click()
  await page.keyboard.type("hi")
  await page.keyboard.press("Enter")

  // Wait for the "hi" .tk-bubble-me to appear and settle
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll(".tk-bubble-me")].some(
        (el) => el.textContent?.trim() === "hi",
      ),
    null,
    { timeout: 15_000 },
  )
  await page.waitForTimeout(500)

  const metrics = await page.evaluate(() => {
    const meBubbles = [...document.querySelectorAll(".tk-bubble-me")]
    const hiBubble = meBubbles.find((el) => el.textContent?.trim() === "hi")
    const okayStopBubble = meBubbles.find((el) => el.textContent?.trim() === "okay stop")
    const agentBubbles = [...document.querySelectorAll(".tk-bubble-agent")]
    const firstAgent = agentBubbles[0]

    const readBubble = (el) => {
      if (!el) return null
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      return {
        height: Number(rect.height.toFixed(2)),
        width: Number(rect.width.toFixed(2)),
        paddingTop: Number.parseFloat(style.paddingTop),
        paddingBottom: Number.parseFloat(style.paddingBottom),
        paddingLeft: Number.parseFloat(style.paddingLeft),
        paddingRight: Number.parseFloat(style.paddingRight),
        fontSize: Number.parseFloat(style.fontSize),
        lineHeight: Number.parseFloat(style.lineHeight),
        fontFamily: style.fontFamily,
        hasTail: el.getAttribute("data-tail"),
        groupPrev: el.getAttribute("data-group-prev"),
        groupNext: el.getAttribute("data-group-next"),
      }
    }

    // Measure gap between consecutive grouped user bubbles ("Make me a page..." -> "okay stop")
    const makePageBubble = meBubbles.find((el) => el.textContent?.includes("Daily todo"))
    let groupedGap = null
    if (makePageBubble && okayStopBubble) {
      groupedGap = Number(
        (
          okayStopBubble.getBoundingClientRect().top -
          makePageBubble.getBoundingClientRect().bottom
        ).toFixed(2),
      )
    }

    return {
      hi: readBubble(hiBubble),
      okayStop: readBubble(okayStopBubble),
      makePageGroupNext: makePageBubble?.getAttribute("data-group-next") ?? null,
      agent: readBubble(firstAgent),
      groupedGap,
      loadedAllo: [...document.fonts].some(
        (f) => f.family.toLowerCase().includes("allo") && f.status === "loaded",
      ),
    }
  })

  console.log(`  [${label}] hi bubble:`, JSON.stringify(metrics.hi))
  console.log(`  [${label}] agent bubble:`, JSON.stringify(metrics.agent))
  console.log(`  [${label}] groupedGap=${metrics.groupedGap}px, makePageGroupNext=${metrics.makePageGroupNext}, okayStop.groupPrev=${metrics.okayStop?.groupPrev}, loadedAllo=${metrics.loadedAllo}`)

  const screenshot = await page.screenshot({ type: "png" })
  return { metrics, screenshot }
}

async function checkOverlapsInContainer(page, selector) {
  return page.evaluate((sel) => {
    const items = [...document.querySelectorAll(sel)]
    const rects = items
      .map((el) => ({
        id: el.getAttribute("data-timeline-row-id") ?? el.getAttribute("data-work-entry-id") ?? "",
        rect: el.getBoundingClientRect(),
      }))
      .filter((entry) => entry.rect.height > 0 && entry.rect.width > 0)
      .sort((a, b) => a.rect.top - b.rect.top)

    const overlaps = []
    for (let i = 1; i < rects.length; i += 1) {
      const prev = rects[i - 1]
      const curr = rects[i]
      // Allow 0.5px subpixel rounding tolerance
      if (curr.rect.top < prev.rect.bottom - 0.5) {
        overlaps.push({
          prevId: prev.id,
          prevBottom: Number(prev.rect.bottom.toFixed(2)),
          currId: curr.id,
          currTop: Number(curr.rect.top.toFixed(2)),
          overlapPx: Number((prev.rect.bottom - curr.rect.top).toFixed(2)),
        })
      }
    }
    return { count: rects.length, overlaps }
  }, selector)
}

async function verifyWorklogExpandAndScrollPhysics(page, baseUrl, label, isReact) {
  await page.goto(`${baseUrl}/t/${WORKLOG_THREAD_ID}`, { waitUntil: "domcontentloaded" })
  await page.waitForFunction(
    () => document.body && document.body.innerText.includes("GATEWAY_TIMEOUT_MS"),
    null,
    { timeout: 25_000 },
  )
  await page.evaluate(() => document.fonts?.ready)
  await page.waitForTimeout(350)

  // Inject extra turns on React so the timeline has plenty of scroll height to test scrolled-up toggling
  if (isReact) {
    await page.evaluate((id) => {
      window.__tockVerify.injectWorkLogTurn(id)
      window.__tockVerify.injectWorkLogTurn(id)
      window.__tockVerify.injectWorkLogTurn(id)
      // Also inject a fast empty-reasoning reply and a fast non-empty-reasoning reply!
      window.__tockVerify.injectFastReasoningTurn(id, "   ", "Hey! Fast empty-reasoning reply.")
      window.__tockVerify.injectFastReasoningTurn(
        id,
        "Greeting the user concisely without tool calls.",
        "Hey! Fast non-empty-reasoning reply.",
      )
    }, WORKLOG_THREAD_ID)
    await page.waitForTimeout(450)

    // Verify fast reasoning turns NEVER display bare "Worked"
    const foldLabels = await page.evaluate(() =>
      [...document.querySelectorAll('[data-timeline-row-kind="turn-fold"] button')].map((btn) =>
        (btn.innerText || btn.textContent || "").replace(/\s+/g, " ").trim(),
      ),
    )
    const hasBareWorked = foldLabels.some((lbl) => /^Worked$/i.test(lbl))
    const hasThoughtFold = foldLabels.some((lbl) => /^Thought\b/i.test(lbl))
    record(
      `${label}: fast reasoning-only reply NEVER shows bare "Worked" (shows "Thought" or omits empty fold)`,
      !hasBareWorked && hasThoughtFold,
      `foldLabels=${JSON.stringify(foldLabels)}`,
    )

    // Verify TurnFold font-size is 14px (T3 Code MessagesTimeline.tsx text-sm / text-body)
    const foldFontSize = await page.evaluate(() => {
      const btn = document.querySelector('[data-timeline-row-kind="turn-fold"] button')
      return btn ? Number.parseFloat(getComputedStyle(btn).fontSize) : null
    })
    record(
      `${label}: TurnFold matches T3 Code 14px text-body`,
      approxEqual(foldFontSize, 14, 0.5),
      `fontSize=${foldFontSize}px`,
    )
  }

  // Scroll UP via real wheel event so we are clearly away from the bottom!
  const viewport = page.locator("[data-timeline-viewport]").first()
  const box = await viewport.boundingBox()
  if (!box) throw new Error(`${label}: missing [data-timeline-viewport]`)

  // First ensure we are scrolled to the very top via wheel up
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let i = 0; i < 8; i += 1) {
    await page.mouse.wheel(0, -300)
    await page.waitForTimeout(30)
  }
  await page.waitForTimeout(200)

  const beforeToggle = await page.evaluate(() => {
    const vp = document.querySelector("[data-timeline-viewport]")
    return vp
      ? {
          scrollTop: vp.scrollTop,
          scrollHeight: vp.scrollHeight,
          clientHeight: vp.clientHeight,
          distFromBottom: Math.max(0, vp.scrollHeight - vp.scrollTop - vp.clientHeight),
        }
      : null
  })

  // Expand the FIRST TurnFold (near the top, while scrolled up!)
  const firstFoldBtn = page.locator('[data-timeline-row-kind="turn-fold"] button').first()
  await firstFoldBtn.click()
  await page.waitForSelector('[data-timeline-row-kind="work-toggle"] button', { timeout: 10_000 })
  await page.waitForTimeout(250)

  const afterFoldToggle = await page.evaluate(() => {
    const vp = document.querySelector("[data-timeline-viewport]")
    return vp
      ? {
          scrollTop: vp.scrollTop,
          scrollHeight: vp.scrollHeight,
          clientHeight: vp.clientHeight,
          distFromBottom: Math.max(0, vp.scrollHeight - vp.scrollTop - vp.clientHeight),
        }
      : null
  })

  const foldOverlaps = await checkOverlapsInContainer(
    page,
    isReact ? "[data-committed-list] [data-timeline-row-id]" : "[data-timeline-column] [data-timeline-row-id]",
  )

  // Expand the WorkGroup
  const workToggleBtn = page.locator('[data-timeline-row-kind="work-toggle"] button').first()
  await workToggleBtn.click()
  await page.waitForSelector("[data-work-entry-id]", { timeout: 10_000 })
  await page.waitForTimeout(250)

  const afterWorkGroupToggle = await page.evaluate(() => {
    const vp = document.querySelector("[data-timeline-viewport]")
    const groupScroll = document.querySelector("[data-tool-group-scroll]")
    return {
      scrollTop: vp?.scrollTop ?? 0,
      scrollHeight: vp?.scrollHeight ?? 0,
      clientHeight: vp?.clientHeight ?? 0,
      distFromBottom: vp ? Math.max(0, vp.scrollHeight - vp.scrollTop - vp.clientHeight) : 0,
      groupScrollbarWidth: groupScroll ? getComputedStyle(groupScroll).scrollbarWidth : null,
    }
  })

  const workGroupRowOverlaps = await checkOverlapsInContainer(
    page,
    isReact ? "[data-committed-list] [data-timeline-row-id]" : "[data-timeline-column] [data-timeline-row-id]",
  )
  const workGroupEntryOverlaps = await checkOverlapsInContainer(page, "[data-tool-group-scroll] [data-work-entry-id]")

  // Expand a tool entry inside the work group (V2ItemInspector)
  const expandableEntry = page.locator('[data-tool-group-scroll] [data-work-entry-id] [role="button"]').first()
  await expandableEntry.click()
  await page.waitForTimeout(280)

  const afterInspectorRowOverlaps = await checkOverlapsInContainer(
    page,
    isReact ? "[data-committed-list] [data-timeline-row-id]" : "[data-timeline-column] [data-timeline-row-id]",
  )
  const afterInspectorEntryOverlaps = await checkOverlapsInContainer(
    page,
    "[data-tool-group-scroll] [data-work-entry-id]",
  )

  const afterInspectorMetrics = await page.evaluate(() => {
    const thoughtP = document.querySelector("[data-tool-group-scroll] [data-work-entry-id] .chat-markdown p")
    const thoughtStyle = thoughtP ? getComputedStyle(thoughtP) : null
    const animatedHeightCount = document.querySelectorAll('[data-slot="animated-height"]').length
    const nonAllo = []
    for (const el of document.querySelectorAll("body *")) {
      if (!(el instanceof HTMLElement)) continue
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      const hasDirectText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())
      if (!hasDirectText) continue
      const ff = getComputedStyle(el).fontFamily
      if (!ff.toLowerCase().includes("allo") && !ff.includes("Source Serif") && !ff.includes("monospace")) {
        nonAllo.push({ tag: el.tagName, ff, text: el.textContent?.trim().slice(0, 30) })
      }
    }
    return {
      thoughtFontSize: thoughtStyle ? parseFloat(thoughtStyle.fontSize) : null,
      thoughtLineHeight: thoughtStyle ? parseFloat(thoughtStyle.lineHeight) : null,
      thoughtFontFamily: thoughtStyle?.fontFamily ?? null,
      animatedHeightCount,
      nonAlloCount: nonAllo.length,
      nonAlloSample: nonAllo.slice(0, 3),
    }
  })

  if (isReact) {
    // Assert 0 scroll-to-bottom yank when scrolled up and toggling TurnFold or WorkGroup!
    const wasScrollable = (beforeToggle?.distFromBottom ?? 0) > 80
    const stayedAwayAfterFold = !wasScrollable || (afterFoldToggle?.distFromBottom ?? 0) > 60
    const stayedAwayAfterWorkGroup = !wasScrollable || afterWorkGroupToggle.distFromBottom > 60
    const foldScrollDelta = Math.abs((afterFoldToggle?.scrollTop ?? 0) - (beforeToggle?.scrollTop ?? 0))
    const workGroupScrollDelta = Math.abs(afterWorkGroupToggle.scrollTop - (afterFoldToggle?.scrollTop ?? 0))

    record(
      `${label}: 0 scroll-to-bottom yank when scrolled up and toggling TurnFold / WorkGroup`,
      wasScrollable && stayedAwayAfterFold && stayedAwayAfterWorkGroup && foldScrollDelta < 40 && workGroupScrollDelta < 120,
      `beforeDist=${beforeToggle?.distFromBottom} afterFoldDist=${afterFoldToggle?.distFromBottom} (dTop=${foldScrollDelta}) afterGroupDist=${afterWorkGroupToggle.distFromBottom} (dTop=${workGroupScrollDelta})`,
    )

    record(
      `${label}: 0 overlapping bounding boxes in [data-committed-list] across TurnFold, WorkGroup, and V2ItemInspector`,
      foldOverlaps.overlaps.length === 0 &&
        workGroupRowOverlaps.overlaps.length === 0 &&
        afterInspectorRowOverlaps.overlaps.length === 0,
      `fold=${foldOverlaps.overlaps.length} group=${workGroupRowOverlaps.overlaps.length} inspector=${afterInspectorRowOverlaps.overlaps.length}`,
    )

    record(
      `${label}: 0 overlapping bounding boxes inside expanded WorkGroup entries`,
      workGroupEntryOverlaps.overlaps.length === 0 && afterInspectorEntryOverlaps.overlaps.length === 0,
      `groupEntries=${workGroupEntryOverlaps.overlaps.length} inspectorEntries=${afterInspectorEntryOverlaps.overlaps.length}`,
    )

    record(
      `${label}: expanded Thought markdown uses 14/20px Allo (matching Solid ChatMarkdown) with 0 AnimatedHeight wrappers`,
      afterInspectorMetrics.thoughtFontSize === 14 &&
        afterInspectorMetrics.thoughtLineHeight === 20 &&
        (afterInspectorMetrics.thoughtFontFamily ?? "").toLowerCase().includes("allo") &&
        afterInspectorMetrics.animatedHeightCount === 0,
      `thought=${afterInspectorMetrics.thoughtFontSize}/${afterInspectorMetrics.thoughtLineHeight}px (${afterInspectorMetrics.thoughtFontFamily}), animatedHeight=${afterInspectorMetrics.animatedHeightCount}`,
    )

    record(
      `${label}: Allo font family active on every visible non-mono/non-serif DOM text node`,
      afterInspectorMetrics.nonAlloCount === 0,
      `nonAlloCount=${afterInspectorMetrics.nonAlloCount}${afterInspectorMetrics.nonAlloCount > 0 ? ` sample=${JSON.stringify(afterInspectorMetrics.nonAlloSample)}` : ""}`,
    )

    // Scroll back to the bottom so both committed rows AND the live streaming turn are in the
    // LegendList viewport simultaneously, then verify 0 DOM mutations on committed rows at 60Hz.
    await page.evaluate(() => {
      const vp = document.querySelector("[data-timeline-viewport]")
      if (vp) vp.scrollTop = vp.scrollHeight
    })
    await page.waitForTimeout(250)

    const streamPromise = page.evaluate(
      ({ id, text }) => window.__tockVerify.emitStreamingTurn(id, text, 40, 25),
      {
        id: WORKLOG_THREAD_ID,
        text: "Verifying zero committed list DOM mutations under 60Hz token streaming with LegendList unified timeline active.",
      },
    )
    await page.waitForSelector('[data-live-turn="true"] [data-timeline-row-kind="message"]', {
      timeout: 10_000,
    })

    // Attach MutationObserver to every committed row while 60Hz token deltas stream into the live row.
    await page.evaluate(() => {
      const committedRows = [...document.querySelectorAll("[data-committed-row]")]
      if (committedRows.length === 0) throw new Error("Missing [data-committed-row]")
      window.__fixCommittedMutations = 0
      window.__fixMutationLog = []
      window.__fixObserving = true
      const observer = new MutationObserver((records) => {
        if (window.__fixObserving) {
          window.__fixCommittedMutations += records.length
          for (const r of records) {
            window.__fixMutationLog.push({
              type: r.type,
              attr: r.attributeName,
              target: r.target instanceof Element ? r.target.outerHTML.slice(0, 120) : r.target.nodeName,
            })
          }
        }
      })
      for (const row of committedRows) {
        observer.observe(row, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
        })
      }
      window.__fixStopObserver = () => {
        window.__fixObserving = false
        observer.disconnect()
      }
    })
    const lengths = []
    for (let i = 0; i < 10; i += 1) {
      const sample = await page.evaluate(() => ({
        len:
          document
            .querySelector('[data-live-turn="true"] [data-timeline-row-kind="message"]')
            ?.textContent?.trim().length ?? 0,
        mutations: window.__fixCommittedMutations ?? 0,
      }))
      if (sample.len > 0) lengths.push(sample)
      await page.waitForTimeout(50)
    }
    const streamStats = await page.evaluate(() => {
      window.__fixStopObserver?.()
      return {
        mutations: window.__fixCommittedMutations ?? -1,
        log: window.__fixMutationLog ?? [],
      }
    })
    await streamPromise

    const grew = lengths.length >= 2 && lengths[lengths.length - 1].len > lengths[0].len
    record(
      `${label}: 0 DOM mutations in [data-committed-list] during 60Hz streaming`,
      streamStats.mutations === 0 && grew,
      `mutations=${streamStats.mutations}, samples=${lengths.map((s) => s.len).join("->")}${streamStats.log.length ? ` log=${JSON.stringify(streamStats.log.slice(0, 4))}` : ""}`,
    )

    // Wait for streamPromise's final commit to flush before starting the mid-turn WorkLog check
    await page.waitForFunction(
      () => document.querySelector('[data-timeline-row-kind="working"]') === null,
      { timeout: 5_000 },
    )

    // Verify T3 Code live mid-turn WorkLog parity (Working for Xs ticks at top, NO false Worked fold mid-turn!)
    const foldIdsBeforeMidTurn = await page.evaluate(() =>
      [...document.querySelectorAll('[data-timeline-row-kind="turn-fold"]')].map(
        (el) => el.getAttribute("data-timeline-row-id") ?? "",
      ),
    )
    await page.evaluate((id) => window.__tockVerify.startMidTurnWork(id), WORKLOG_THREAD_ID)
    await page.waitForSelector('[data-timeline-row-kind="working"]', { timeout: 5_000 })
    await page.waitForSelector('[data-timeline-row-kind="work-live"]', { timeout: 5_000 })
    const midTurnSnap1 = await page.evaluate(() => {
      const workingEl = document.querySelector('[data-timeline-row-kind="working"]')
      const foldIds = [...document.querySelectorAll('[data-timeline-row-kind="turn-fold"]')].map(
        (el) => el.getAttribute("data-timeline-row-id") ?? "",
      )
      const workLiveText =
        document.querySelector('[data-timeline-row-kind="work-live"]')?.textContent?.trim() ?? ""
      return {
        workingText: workingEl?.textContent?.trim() ?? "",
        foldIds,
        workLiveText,
      }
    })
    await page.waitForTimeout(1300)
    const midTurnSnap2 = await page.evaluate(() => ({
      workingText:
        document.querySelector('[data-timeline-row-kind="working"]')?.textContent?.trim() ?? "",
      foldIds: [...document.querySelectorAll('[data-timeline-row-kind="turn-fold"]')].map(
        (el) => el.getAttribute("data-timeline-row-id") ?? "",
      ),
      workLiveText:
        document.querySelector('[data-timeline-row-kind="work-live"]')?.textContent?.trim() ?? "",
    }))
    await page.screenshot({
      path: "/home/ubuntu/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/d18b9c53-c262-4917-9db1-48e665ec5cb6/scratch/live-mid-turn-working.png",
    })

    const beforeFoldSet = new Set(foldIdsBeforeMidTurn)
    const workingStarted = /^Working for \d+s$/.test(midTurnSnap1.workingText)
    const workingTicked =
      /^Working for \d+s$/.test(midTurnSnap2.workingText) &&
      midTurnSnap2.workingText !== midTurnSnap1.workingText
    const newMidTurnFolds = midTurnSnap2.foldIds.filter((id) => !beforeFoldSet.has(id))
    const noFalseMidTurnFold = newMidTurnFolds.length === 0
    record(
      `${label}: mid-turn committed tools show live "Working for Xs" ticking with 0 false "Worked for" folds`,
      workingStarted &&
        workingTicked &&
        noFalseMidTurnFold &&
        midTurnSnap2.workLiveText.includes("Thinking"),
      `t1="${midTurnSnap1.workingText}" -> t2="${midTurnSnap2.workingText}", newFolds=${newMidTurnFolds.length}, liveWork="${midTurnSnap2.workLiveText.slice(0, 72)}"`,
    )

    await page.evaluate((id) => window.__tockVerify.finishMidTurnWork(id), WORKLOG_THREAD_ID)
    await page.waitForFunction(
      () => document.querySelector('[data-timeline-row-kind="working"]') === null,
      { timeout: 5_000 },
    )
    const settledSnap = await page.evaluate(() => {
      const folds = [...document.querySelectorAll('[data-timeline-row-kind="turn-fold"]')].map(
        (el) => ({
          id: el.getAttribute("data-timeline-row-id") ?? "",
          label: el.querySelector("button span")?.textContent?.trim() ?? "",
        }),
      )
      return {
        workingPresent: document.querySelector('[data-timeline-row-kind="working"]') !== null,
        folds,
      }
    })
    const addedSettledFolds = settledSnap.folds.filter((f) => !beforeFoldSet.has(f.id))
    const lastFold = addedSettledFolds[addedSettledFolds.length - 1]?.label ?? ""
    record(
      `${label}: finishing mid-turn work clears "Working for" and folds cleanly into "Worked for X"`,
      !settledSnap.workingPresent &&
        addedSettledFolds.length === 1 &&
        /^Worked for /.test(lastFold),
      `workingPresent=${settledSnap.workingPresent}, addedFolds=${addedSettledFolds.length}, lastFold="${lastFold}"`,
    )
  }

  // Scroll the expanded work group into view for screenshot
  await page.locator("[data-tool-group-scroll]").first().scrollIntoViewIfNeeded()
  await page.waitForTimeout(250)
  return page.screenshot({ type: "png" })
}

async function composeComparison(diffPage, solidBubblesBuf, reactBubblesBuf, solidWlBuf, reactWlBuf, outPath) {
  const compositeB64 = await diffPage.evaluate(
    async ({ sb, rb, sw, rw }) => {
      const loadImg = (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = reject
          img.src = `data:image/png;base64,${b64}`
        })
      const [imgSB, imgRB, imgSW, imgRW] = await Promise.all([
        loadImg(sb),
        loadImg(rb),
        loadImg(sw),
        loadImg(rw),
      ])

      const scale = 0.65
      const pw = Math.round(imgSB.width * scale)
      const ph = Math.round(imgSB.height * scale)
      const gap = 10
      const bannerH = 30

      const canvas = document.createElement("canvas")
      canvas.width = pw * 2 + gap * 3
      canvas.height = (ph + bannerH) * 2 + gap * 3
      const ctx = canvas.getContext("2d")
      ctx.fillStyle = "#0e0e10"
      ctx.fillRect(0, 0, canvas.width, canvas.height)

      ctx.fillStyle = "#e4e4e7"
      ctx.font = "600 14px system-ui, sans-serif"

      // Row 1: Bubbles ("hi" + grouped)
      ctx.fillText("SOLID (apps/web) — Single-line 'hi' + Grouped Bubbles", gap, 20)
      ctx.fillText("REACT (apps/web-react) — Single-line 'hi' + Grouped Bubbles", pw + gap * 2, 20)
      ctx.drawImage(imgSB, gap, bannerH, pw, ph)
      ctx.drawImage(imgRB, pw + gap * 2, bannerH, pw, ph)

      // Row 2: WorkLog expanded + V2ItemInspector
      const row2Y = bannerH + ph + gap
      ctx.fillText("SOLID (apps/web) — Expanded WorkLog + Inspector", gap, row2Y + 20)
      ctx.fillText("REACT (apps/web-react) — Expanded WorkLog + Inspector (virtua)", pw + gap * 2, row2Y + 20)
      ctx.drawImage(imgSW, gap, row2Y + bannerH, pw, ph)
      ctx.drawImage(imgRW, pw + gap * 2, row2Y + bannerH, pw, ph)

      return canvas.toDataURL("image/png").split(",")[1]
    },
    {
      sb: solidBubblesBuf.toString("base64"),
      rb: reactBubblesBuf.toString("base64"),
      sw: solidWlBuf.toString("base64"),
      rw: reactWlBuf.toString("base64"),
    },
  )
  await writeFile(outPath, Buffer.from(compositeB64, "base64"))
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

    console.log("1. Measuring single-line 'hi' user bubble & agent bubble parity...")
    const solidBubbles = await sendHiAndMeasureBubbles(solidPage, `http://127.0.0.1:${SOLID_PORT}`, "Solid")
    const reactBubbles = await sendHiAndMeasureBubbles(reactPage, `http://127.0.0.1:${REACT_PORT}`, "React")

    const sHi = solidBubbles.metrics.hi
    const rHi = reactBubbles.metrics.hi
    const sAg = solidBubbles.metrics.agent
    const rAg = reactBubbles.metrics.agent

    record(
      "Parity: single-line 'hi' .tk-bubble-me height matches Solid within ±1px",
      Boolean(sHi && rHi && approxEqual(sHi.height, rHi.height, 1)),
      `solid=${sHi?.height}px react=${rHi?.height}px`,
    )
    record(
      "Parity: single-line 'hi' .tk-bubble-me paddingTop & paddingBottom match Solid within ±1px",
      Boolean(
        sHi &&
          rHi &&
          approxEqual(sHi.paddingTop, rHi.paddingTop, 1) &&
          approxEqual(sHi.paddingBottom, rHi.paddingBottom, 1),
      ),
      `solid=${sHi?.paddingTop}/${sHi?.paddingBottom}px react=${rHi?.paddingTop}/${rHi?.paddingBottom}px`,
    )
    record(
      "Parity: single-line 'hi' .tk-bubble-me fontSize (14px), lineHeight (20px) & Allo fontFamily match Solid",
      Boolean(
        sHi &&
          rHi &&
          approxEqual(sHi.fontSize, rHi.fontSize, 0.5) &&
          approxEqual(sHi.lineHeight, rHi.lineHeight, 0.5) &&
          rHi.fontFamily.toLowerCase().includes("allo") &&
          reactBubbles.metrics.loadedAllo,
      ),
      `solid=${sHi?.fontSize}/${sHi?.lineHeight}px (${sHi?.fontFamily}) react=${rHi?.fontSize}/${rHi?.lineHeight}px (${rHi?.fontFamily})`,
    )
    record(
      "Parity: .tk-bubble-agent paddingTop/Bottom, fontSize, lineHeight & Allo fontFamily match Solid within ±1px",
      Boolean(
        sAg &&
          rAg &&
          approxEqual(sAg.paddingTop, rAg.paddingTop, 1) &&
          approxEqual(sAg.paddingBottom, rAg.paddingBottom, 1) &&
          approxEqual(sAg.fontSize, rAg.fontSize, 0.5) &&
          approxEqual(sAg.lineHeight, rAg.lineHeight, 0.5) &&
          rAg.fontFamily.toLowerCase().includes("allo"),
      ),
      `solid=pad(${sAg?.paddingTop}/${sAg?.paddingBottom}) ${sAg?.fontSize}/${sAg?.lineHeight}px react=pad(${rAg?.paddingTop}/${rAg?.paddingBottom}) ${rAg?.fontSize}/${rAg?.lineHeight}px`,
    )
    record(
      "Parity: grouped user bubbles set data-group-prev/next/tail and match Solid gap within ±1px",
      Boolean(
        reactBubbles.metrics.makePageGroupNext === "true" &&
          reactBubbles.metrics.okayStop?.groupPrev === "true" &&
          reactBubbles.metrics.okayStop?.hasTail === "true" &&
          approxEqual(solidBubbles.metrics.groupedGap, reactBubbles.metrics.groupedGap, 1),
      ),
      `solidGap=${solidBubbles.metrics.groupedGap}px reactGap=${reactBubbles.metrics.groupedGap}px`,
    )

    console.log("2. Verifying WorkLog expand physics, zero overlaps, zero scroll yank, 60Hz isolation, and Thought/Worked folds...")
    const solidWlShot = await verifyWorklogExpandAndScrollPhysics(
      solidPage,
      `http://127.0.0.1:${SOLID_PORT}`,
      "Solid",
      false,
    )
    const reactWlShot = await verifyWorklogExpandAndScrollPhysics(
      reactPage,
      `http://127.0.0.1:${REACT_PORT}`,
      "React",
      true,
    )

    await composeComparison(
      diffPage,
      solidBubbles.screenshot,
      reactBubbles.screenshot,
      solidWlShot,
      reactWlShot,
      OUT_FILE,
    )
    record("Artifact: side-by-side screenshot saved", true, OUT_FILE)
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
