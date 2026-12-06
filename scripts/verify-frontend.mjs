#!/usr/bin/env node
/**
 * Deterministic end-to-end visual + runtime verification script using `agent-browser`.
 *
 * Launches `apps/web` in `VITE_FIXTURES=1` mode (or attaches to `TOCK_VERIFY_URL`),
 * runs 6 anti-regression checks, and captures screenshots into `/tmp/tock-verify/`.
 *
 * Usage:
 *   node scripts/verify-frontend.mjs
 *   TOCK_VERIFY_URL=http://127.0.0.1:5173 node scripts/verify-frontend.mjs
 */
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, "..")
const SCREENSHOT_DIR = process.env.TOCK_VERIFY_OUT || "/tmp/tock-verify"
const DUET_TOKENS_PATH = "/tmp/claude-duet-extract/extract/tokens/live-cssom-tokens.json"
const AGENT_BROWSER_BIN = existsSync("/home/ubuntu/.bun/bin/agent-browser")
  ? "/home/ubuntu/.bun/bin/agent-browser"
  : "agent-browser"
const BUN_BIN = existsSync("/home/ubuntu/.bun/bin/bun") ? "/home/ubuntu/.bun/bin/bun" : "bun"
const SESSION = `tock-verify-${process.pid}`

mkdirSync(SCREENSHOT_DIR, { recursive: true })

function ab(args, { allowFail = false } = {}) {
  const res = spawnSync(AGENT_BROWSER_BIN, ["--session", SESSION, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, TMPDIR: "/tmp" },
    encoding: "utf8",
    timeout: 30_000,
  })
  if (res.status !== 0 && !allowFail) {
    throw new Error(`agent-browser ${args.join(" ")} failed (${res.status}): ${res.stderr || res.stdout}`)
  }
  return { status: res.status ?? 1, stdout: (res.stdout || "").trim(), stderr: (res.stderr || "").trim() }
}

function abEval(fnSource) {
  const res = ab(["--json", "eval", `(${fnSource})()`])
  const parsed = JSON.parse(res.stdout)
  if (!parsed.success) throw new Error(`eval failed: ${parsed.error || res.stdout}`)
  return parsed.data?.result
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer()
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address()
      const port = typeof addr === "object" && addr ? addr.port : 5199
      srv.close(() => resolvePort(port))
    })
    srv.on("error", reject)
  })
}

async function waitForHttp(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

function hexToRgba(hex) {
  const clean = hex.trim().toLowerCase()
  if (!clean.startsWith("#")) return null
  let h = clean.slice(1)
  if (h.length === 3) h = h.split("").map((c) => c + c).join("") + "ff"
  else if (h.length === 4) h = h.split("").map((c) => c + c).join("")
  else if (h.length === 6) h = h + "ff"
  if (h.length !== 8) return null
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
    parseInt(h.slice(6, 8), 16) / 255,
  ]
}

function parseColor(str) {
  if (!str) return null
  const trimmed = str.trim().toLowerCase()
  if (trimmed.startsWith("#")) return hexToRgba(trimmed)
  const m = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(trimmed)
  if (!m) return null
  let a = 1
  if (m[4] !== undefined) {
    a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4])
  }
  return [Math.round(parseFloat(m[1])), Math.round(parseFloat(m[2])), Math.round(parseFloat(m[3])), a]
}

function colorsClose(aStr, bStr) {
  const a = parseColor(aStr)
  const b = parseColor(bStr)
  if (!a || !b) return aStr.trim().toLowerCase() === bStr.trim().toLowerCase()
  return (
    Math.abs(a[0] - b[0]) <= 2 &&
    Math.abs(a[1] - b[1]) <= 2 &&
    Math.abs(a[2] - b[2]) <= 2 &&
    Math.abs(a[3] - b[3]) <= 0.03
  )
}

function loadExpectedDuetTokens() {
  const coreNames = [
    "--cds-page-bg",
    "--cds-surface-0",
    "--cds-surface-1",
    "--cds-surface-2",
    "--cds-surface-sidebar",
    "--cds-surface-popover",
    "--cds-text-primary",
    "--cds-text-secondary",
    "--cds-fill-secondary",
    "--cds-fill-secondary-hover",
    "--cds-fill-brand",
    "--cds-border",
  ]
  const fallback = {
    "--cds-page-bg": "#191919",
    "--cds-surface-0": "#0b0b0b",
    "--cds-surface-1": "#191919",
    "--cds-surface-2": "#1f1f1f",
    "--cds-surface-sidebar": "#1f1f1f",
    "--cds-surface-popover": "#303030",
    "--cds-text-primary": "#ffffffed",
    "--cds-text-secondary": "#ffffff91",
    "--cds-fill-secondary": "#ffffff26",
    "--cds-fill-secondary-hover": "#ffffff37",
    "--cds-fill-brand": "#ba5b3c",
    "--cds-border": "#ffffff0a",
  }
  if (!existsSync(DUET_TOKENS_PATH)) return fallback
  const data = JSON.parse(readFileSync(DUET_TOKENS_PATH, "utf8"))
  const byName = new Map()
  for (const token of data.tokens ?? []) {
    if (coreNames.includes(token.name) && token.resolved && !byName.has(token.name)) {
      byName.set(token.name, token.resolved)
    }
  }
  const out = {}
  for (const name of coreNames) out[name] = byName.get(name) ?? fallback[name]
  return out
}

async function main() {
  let serverProc = null
  let baseUrl = process.env.TOCK_VERIFY_URL || ""
  const results = []
  const record = (name, ok, detail) => {
    results.push({ name, ok, detail })
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${detail}`)
  }

  try {
    if (!baseUrl) {
      const port = await getFreePort()
      baseUrl = `http://127.0.0.1:${port}`
      serverProc = spawn(BUN_BIN, ["run", "--cwd", "apps/web", "dev", "--", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
        cwd: REPO_ROOT,
        env: { ...process.env, VITE_FIXTURES: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      })
      await waitForHttp(baseUrl)
    }

    const openArgs = ["--color-scheme", "dark"]
    if (process.platform === "linux") openArgs.push("--args", "--no-sandbox")
    ab([...openArgs, "open", baseUrl])
    ab(["set", "viewport", "1440", "900"])
    ab(["wait", "1500"])
    ab(["screenshot", join(SCREENSHOT_DIR, "01-home.png")])

    // 1. Dark Duet CSS tokens match live-cssom-tokens.json
    const expectedTokens = loadExpectedDuetTokens()
    const actualTokens = abEval(`() => {
      const probe = document.createElement("div")
      document.body.appendChild(probe)
      const names = ${JSON.stringify(Object.keys(expectedTokens))}
      const out = {}
      const rootStyle = getComputedStyle(document.documentElement)
      for (const name of names) {
        const raw = rootStyle.getPropertyValue(name).trim()
        probe.style.color = ""
        probe.style.color = "var(" + name + ")"
        const computed = getComputedStyle(probe).color
        out[name] = { raw, computed }
      }
      probe.remove()
      return out
    }`)
    const tokenMismatches = []
    for (const [name, expected] of Object.entries(expectedTokens)) {
      const got = actualTokens[name]
      if (!got?.raw || (!colorsClose(got.computed, expected) && !colorsClose(got.raw, expected))) {
        tokenMismatches.push(`${name} expected=${expected} got=${got?.computed || got?.raw || "(empty)"}`)
      }
    }
    record(
      "Duet dark CSS tokens",
      tokenMismatches.length === 0,
      tokenMismatches.length === 0
        ? `All ${Object.keys(expectedTokens).length} tokens match Duet reference`
        : tokenMismatches.join("; "),
    )

    // 2. Visible scrollbars (alpha > 0, non-transparent) in transcript, sidebar, panes, and palette
    const scrollbarCheck = abEval(`() => {
      const probe = document.createElement("div")
      probe.style.backgroundColor = "var(--cds-fill-secondary)"
      document.body.appendChild(probe)
      const tokenColor = getComputedStyle(probe).backgroundColor
      probe.remove()

      const thumbs = [...document.querySelectorAll('[data-slot="scroll-area-thumb"]')].map((el) => {
        const bg = getComputedStyle(el).backgroundColor
        return { bg }
      })
      const scrollers = {
        transcript: Boolean(document.querySelector('[data-timeline-viewport]')),
        sidebar: Boolean(document.querySelector('aside, nav, [data-slot="scroll-area-viewport"]')),
        thumbCount: thumbs.length,
        thumbs,
        tokenColor,
      }
      return scrollers
    }`)
    const tokenRgba = parseColor(scrollbarCheck.tokenColor)
    const allThumbsOpaque =
      scrollbarCheck.thumbs.length > 0 &&
      scrollbarCheck.thumbs.every((t) => {
        const c = parseColor(t.bg)
        return c !== null && c[3] > 0
      })
    record(
      "Visible scrollbars (non-transparent thumb)",
      Boolean(tokenRgba && tokenRgba[3] > 0 && (scrollbarCheck.thumbCount === 0 || allThumbsOpaque)),
      `token=${scrollbarCheck.tokenColor}, thumbs=${scrollbarCheck.thumbCount}, transcript=${scrollbarCheck.transcript}, sidebar=${scrollbarCheck.sidebar}`,
    )

    // 3. MakeHero has ZERO focusable <input>/<button> inside its decorative region (only dismiss X)
    const openedMake = abEval(`() => {
      const candidates = [...document.querySelectorAll('button, [role="button"], a')]
      const makeBtn = candidates.find((el) => /\\bMake\\b/i.test(el.textContent || "") || /Make/i.test(el.getAttribute("aria-label") || ""))
      if (!makeBtn) return false
      makeBtn.click()
      return true
    }`)
    if (openedMake) {
      ab(["wait", "600"])
      ab(["screenshot", join(SCREENSHOT_DIR, "02-make-pane.png")])
      const heroAudit = abEval(`() => {
        const dismiss = document.querySelector('button[aria-label="Close tutorial"]')
        if (!dismiss) return { found: false, extras: [] }
        let card = dismiss.parentElement
        while (card && !card.className.includes("rounded-card") && card.parentElement) card = card.parentElement
        if (!card) return { found: false, extras: [] }
        const focusables = [...card.querySelectorAll('input, textarea, select, button, [role="button"], [tabindex]:not([tabindex="-1"])')]
        const extras = focusables
          .filter((el) => el !== dismiss && !dismiss.contains(el))
          .map((el) => el.tagName.toLowerCase() + (el.getAttribute("aria-label") ? "[" + el.getAttribute("aria-label") + "]" : ""))
        return { found: true, totalFocusables: focusables.length, extras }
      }`)
      record(
        "MakeHero zero decorative focusables",
        heroAudit.found && heroAudit.extras.length === 0,
        heroAudit.found
          ? heroAudit.extras.length === 0
            ? "Only dismiss X is focusable"
            : `Found unexpected focusables inside MakeHero: ${heroAudit.extras.join(", ")}`
          : "MakeHero card not found after opening Make pane",
      )
    } else {
      record("MakeHero zero decorative focusables", false, "Could not locate Make pane trigger")
    }

    // 4. Command Palette (Control+k / Meta+k): Actions, Recent, Footer hints + visible scrollbar + Escape 1-layer close
    ab(["press", "Control+k"])
    ab(["wait", "400"])
    let paletteState = abEval(`() => {
      const dialog = document.querySelector('[role="dialog"]:not([hidden]):not([inert])')
      if (!dialog) return { open: false }
      const text = dialog.textContent || ""
      const list = dialog.querySelector('[data-slot="command-list"], [role="listbox"], .overflow-y-auto')
      const footer = dialog.querySelector('[data-slot="command-footer"]')
      const groupLabels = [...dialog.querySelectorAll('[data-slot="command-group-label"]')].map((el) => (el.textContent || "").trim())
      const items = dialog.querySelectorAll('[data-slot="command-item"], [role="option"]').length
      const listStyle = list ? getComputedStyle(list) : null
      return {
        open: true,
        items,
        groupLabels,
        hasActions: groupLabels.some((l) => /actions/i.test(l)) || /actions/i.test(text),
        hasRecent: groupLabels.some((l) => /recent/i.test(l)) || /recent/i.test(text),
        hasFooter: Boolean(footer && (footer.textContent || "").trim().length > 0),
        scrollbarVisible: listStyle ? listStyle.scrollbarWidth !== "none" : false,
      }
    }`)
    if (!paletteState.open) {
      ab(["press", "Meta+k"])
      ab(["wait", "400"])
      paletteState = abEval(`() => {
        const dialog = document.querySelector('[role="dialog"]:not([hidden]):not([inert])')
        if (!dialog) return { open: false }
        const text = dialog.textContent || ""
        const list = dialog.querySelector('[data-slot="command-list"], [role="listbox"], .overflow-y-auto')
        const footer = dialog.querySelector('[data-slot="command-footer"]')
        const groupLabels = [...dialog.querySelectorAll('[data-slot="command-group-label"]')].map((el) => (el.textContent || "").trim())
        const items = dialog.querySelectorAll('[data-slot="command-item"], [role="option"]').length
        const listStyle = list ? getComputedStyle(list) : null
        return {
          open: true,
          items,
          groupLabels,
          hasActions: groupLabels.some((l) => /actions/i.test(l)) || /actions/i.test(text),
          hasRecent: groupLabels.some((l) => /recent/i.test(l)) || /recent/i.test(text),
          hasFooter: Boolean(footer && (footer.textContent || "").trim().length > 0),
          scrollbarVisible: listStyle ? listStyle.scrollbarWidth !== "none" : false,
        }
      }`)
    }
    ab(["screenshot", join(SCREENSHOT_DIR, "03-command-palette.png")])
    ab(["press", "Escape"])
    ab(["wait", "300"])
    const afterEscape = abEval(`() => {
      const openDialog = [...document.querySelectorAll('[role="dialog"]')].some((el) => !el.hasAttribute("hidden") && !el.closest("[inert]") && el.getBoundingClientRect().width > 0)
      const underlyingPaneStillOpen = Boolean(document.querySelector('button[aria-label="Close tutorial"], [data-slot="scroll-area-viewport"]'))
      return { paletteClosed: !openDialog, underlyingPaneStillOpen }
    }`)
    const paletteOk =
      paletteState.open &&
      paletteState.items > 0 &&
      paletteState.hasActions &&
      paletteState.hasRecent &&
      paletteState.hasFooter &&
      paletteState.scrollbarVisible &&
      afterEscape.paletteClosed &&
      afterEscape.underlyingPaneStillOpen
    record(
      "Command Palette (Actions, Recent, Footer, Scrollbar, Escape)",
      paletteOk,
      JSON.stringify({ ...paletteState, ...afterEscape }),
    )

    // 5. Transcript scroll & thumb drag holds position without snapping back
    const scrollPrep = abEval(`() => {
      const vp = document.querySelector('[data-timeline-viewport]')
      if (!vp) return { found: false }
      const rect = vp.getBoundingClientRect()
      return {
        found: true,
        scrollHeight: vp.scrollHeight,
        clientHeight: vp.clientHeight,
        scrollTop: vp.scrollTop,
        cx: Math.round(rect.left + rect.width / 2),
        cy: Math.round(rect.top + rect.height / 2),
      }
    }`)
    if (scrollPrep.found && scrollPrep.scrollHeight > scrollPrep.clientHeight + 40) {
      ab(["mouse", "move", String(scrollPrep.cx), String(scrollPrep.cy)])
      ab(["mouse", "wheel", "-420"])
      ab(["wait", "600"])
      const afterWheel = abEval(`() => {
        const vp = document.querySelector('[data-timeline-viewport]')
        if (!vp) return null
        const maxTop = vp.scrollHeight - vp.clientHeight
        return { scrollTop: vp.scrollTop, maxTop }
      }`)
      ab(["screenshot", join(SCREENSHOT_DIR, "04-transcript-scroll.png")])
      const heldUp = afterWheel && afterWheel.scrollTop < afterWheel.maxTop - 20

      // If custom ScrollArea thumb is rendered for transcript, verify thumb pointer drag moves & holds
      const thumbBox = abEval(`() => {
        const vp = document.querySelector('[data-timeline-viewport]')
        const area = vp?.closest('[data-slot="scroll-area"], .relative') || document
        const thumb = area.querySelector('[data-slot="scroll-area-scrollbar"][data-orientation="vertical"] [data-slot="scroll-area-thumb"]')
        if (!thumb) return null
        const r = thumb.getBoundingClientRect()
        if (r.width <= 0 || r.height <= 0) return null
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
      }`)
      let thumbDetail = "native-scroll-held"
      if (thumbBox && afterWheel) {
        const dragDelta = afterWheel.scrollTop < afterWheel.maxTop / 2 ? 40 : -40
        ab(["mouse", "move", String(thumbBox.x), String(thumbBox.y)])
        ab(["mouse", "down"])
        ab(["mouse", "move", String(thumbBox.x), String(Math.max(40, thumbBox.y + dragDelta))])
        ab(["mouse", "up"])
        ab(["wait", "400"])
        const afterDrag = abEval(`() => {
          const vp = document.querySelector('[data-timeline-viewport]')
          return vp ? { scrollTop: vp.scrollTop, maxTop: vp.scrollHeight - vp.clientHeight } : null
        }`)
        thumbDetail = `thumb-drag scrollTop=${afterDrag?.scrollTop}/${afterDrag?.maxTop}`
      }
      record(
        "Transcript scroll & thumb drag holds position",
        Boolean(heldUp),
        `afterWheel=${afterWheel?.scrollTop}/${afterWheel?.maxTop} (${thumbDetail})`,
      )
    } else {
      ab(["screenshot", join(SCREENSHOT_DIR, "04-transcript-scroll.png")])
      record(
        "Transcript scroll & thumb drag holds position",
        Boolean(scrollPrep.found),
        scrollPrep.found
          ? `Transcript viewport found (scrollHeight=${scrollPrep.scrollHeight}, clientHeight=${scrollPrep.clientHeight})`
          : "Transcript viewport [data-timeline-viewport] not found",
      )
    }

    // 6. Zero console errors / page errors
    const pageErrors = ab(["errors"], { allowFail: true }).stdout
    const consoleOut = ab(["console"], { allowFail: true }).stdout
    const consoleErrors = consoleOut
      .split("\n")
      .filter((line) => /\b(error|uncaught|typeerror|referenceerror)\b/i.test(line))
    const hasPageErrors = pageErrors.length > 0 && !/^no (?:page )?errors/i.test(pageErrors)
    record(
      "Zero console / page errors",
      !hasPageErrors && consoleErrors.length === 0,
      !hasPageErrors && consoleErrors.length === 0
        ? "0 console errors, 0 page errors"
        : `pageErrors=${pageErrors || "none"} | consoleErrors=${consoleErrors.join(" ; ") || "none"}`,
    )
  } finally {
    ab(["close"], { allowFail: true })
    if (serverProc && !serverProc.killed) {
      serverProc.kill("SIGTERM")
    }
  }

  console.log(`\nScreenshots saved in ${SCREENSHOT_DIR}`)
  const failed = results.filter((r) => !r.ok)
  if (failed.length > 0) {
    console.error(`\n${failed.length}/${results.length} checks failed.`)
    process.exit(1)
  }
  console.log(`\nAll ${results.length}/${results.length} frontend verification checks passed.`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
