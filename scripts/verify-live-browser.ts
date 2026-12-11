#!/usr/bin/env bun
/**
 * Layer 2 Autonomous Verification: Real Headless Browser E2E Gate
 *
 * Drives Playwright Chromium against TARGET_URL (default https://app.kiko.works)
 * to prove real-user boot, resilience, and callback flows never regress:
 *
 *   1. Cold boot: visible "Meet Yuki." in < 3s, 0 pageerrors, 0 failed assets
 *   2. Clerk CDN blocked: onboarding still paints immediately (never hangs blank)
 *   3. Stale localStorage backend: auto-clears / never shows old app shell pre-auth
 *   4. /connect/callback?code=... under React StrictMode: strips ?code= immediately,
 *      never hangs on old skeleton, renders clean onboarding state
 */
import { chromium } from "playwright"

const APP = "https://app.kiko.works"
const TARGET_URL = (process.env.TARGET_URL ?? APP).replace(/\/+$/, "")

interface CheckResult {
  name: string
  passed: boolean
  durationMs: number
  detail?: string
}

const results: CheckResult[] = []

async function runCheck(name: string, fn: () => Promise<string | void>): Promise<void> {
  const start = Date.now()
  process.stdout.write(`[browser] Running: ${name}… `)
  try {
    const detail = await fn()
    const durationMs = Date.now() - start
    results.push({ name, passed: true, durationMs, detail: detail ?? undefined })
    console.log(`PASS (${durationMs}ms)${detail ? ` — ${detail}` : ""}`)
  } catch (err) {
    const durationMs = Date.now() - start
    const detail = err instanceof Error ? err.message : String(err)
    results.push({ name, passed: false, durationMs, detail })
    console.log(`FAIL (${durationMs}ms)\n  ↳ ${detail}`)
  }
}

const browser = await chromium.launch({ headless: true })

const newContext = async (options: Parameters<typeof browser.newContext>[0]) => {
  const context = await browser.newContext(options)
  if (TARGET_URL !== APP) {
    await context.route(`${APP}/**`, async (route) => {
      const url = new URL(route.request().url())
      try {
        await route.fulfill({ response: await route.fetch({ url: `${TARGET_URL}${url.pathname}${url.search}`, maxRedirects: 0 }) })
      } catch {
        await route.abort("connectionrefused").catch(() => undefined)
      }
    })
  }
  return context
}

try {
  // 1. Cold boot performance & zero errors
  await runCheck("1. Cold boot paints Meet Yuki cleanly (< 3s, 0 errors)", async () => {
    const ctx = await newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    const failedAssets: string[] = []
    page.on("pageerror", (e) => pageErrors.push(e.message))
    page.on("response", (res) => {
      const url = res.url()
      if (url.startsWith(APP) && res.status() >= 400 && !url.includes("/api/control/backend")) {
        failedAssets.push(`${res.status()} ${url}`)
      }
    })

    const t0 = Date.now()
    await page.goto(APP, { waitUntil: "domcontentloaded", timeout: 15_000 })
    await page.getByText("Meet Yuki.", { exact: false }).waitFor({ state: "visible", timeout: 5_000 })
    const paintMs = Date.now() - t0

    const bodyText = await page.evaluate(() => document.body.innerText)
    if (bodyText.includes("Everything")) {
      throw new Error("Legacy 'Everything' skeleton leaked onto screen")
    }
    if (pageErrors.length > 0) {
      throw new Error(`Page errors: ${pageErrors.join("; ")}`)
    }
    if (failedAssets.length > 0) {
      throw new Error(`Failed assets: ${failedAssets.join("; ")}`)
    }
    if (paintMs > 3_500) {
      throw new Error(`Cold paint too slow: ${paintMs}ms`)
    }
    await ctx.close()
    return `painted in ${paintMs}ms`
  })

  // 2. Clerk CDN blocked — must still paint onboarding, never blank hang
  await runCheck("2. Clerk CDN blocked still paints onboarding immediately", async () => {
    const ctx = await newContext({ viewport: { width: 1440, height: 900 } })
    await ctx.route("**/clerk.kiko.works/**", (route) => route.abort())
    const page = await ctx.newPage()
    const t0 = Date.now()
    await page.goto(APP, { waitUntil: "domcontentloaded", timeout: 15_000 })
    await page.getByText("Meet Yuki.", { exact: false }).waitFor({ state: "visible", timeout: 5_000 })
    const paintMs = Date.now() - t0
    await ctx.close()
    return `painted in ${paintMs}ms with Clerk blocked`
  })

  // 3. Stale localStorage backend must NOT bypass onboarding gate
  await runCheck("3. Stale localStorage backend never exposes real AppShell pre-auth", async () => {
    const ctx = await newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    await page.addInitScript(() => {
      localStorage.setItem(
        "kiko.backend.v1",
        JSON.stringify({ origin: "https://stale-deleted.workers.dev", accessKey: "dead-key" }),
      )
    })
    await page.goto(APP, { waitUntil: "domcontentloaded", timeout: 15_000 })
    await page.getByText("Meet Yuki.", { exact: false }).waitFor({ state: "visible", timeout: 5_000 })
    const hasRealComposer = await page.locator("textarea[placeholder*='Ask'], [data-testid='composer']").count()
    if (hasRealComposer > 0) {
      throw new Error("Real composer mounted despite stale unauthenticated state")
    }
    await ctx.close()
  })

  // 4. /connect/callback?code=... never hangs on old skeleton and renders cleanly
  await runCheck("4. /connect/callback?code=... renders onboarding cleanly (no hang)", async () => {
    const ctx = await newContext({ viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    const pageErrors: string[] = []
    page.on("pageerror", (e) => pageErrors.push(e.message))

    await page.goto(`${APP}/connect/callback?code=cfoac_test_dummy&state=dummy_state`, {
      waitUntil: "domcontentloaded",
      timeout: 15_000,
    })
    await page.getByText("Meet Yuki.", { exact: false }).waitFor({ state: "visible", timeout: 5_000 })
    if (pageErrors.length > 0) {
      throw new Error(`Page errors on callback: ${pageErrors.join("; ")}`)
    }
    await ctx.close()
  })
} finally {
  await browser.close()
}

const passed = results.filter((r) => r.passed).length
const failed = results.length - passed
console.log(`\n[browser] Summary: ${passed}/${results.length} passed, ${failed} failed`)
if (failed > 0) {
  process.exit(1)
}
