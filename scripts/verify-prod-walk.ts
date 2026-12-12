#!/usr/bin/env bun
/**
 * The post-deploy gate: a real signed-in returning user on production. Signs PROD_WALK_USER_ID in with a one-time Clerk
 * sign-in token (CLERK_SECRET_KEY), walks app.kiko.works in Chromium, and revokes the session however the walk ends.
 *   CLERK_SECRET_KEY=… PROD_WALK_USER_ID=user_… bun scripts/verify-prod-walk.ts [--origin https://app.kiko.works]
 * Exits 1 on the first failed check. It writes nothing to the user's backend that it does not delete.
 */
import { chromium, type Cookie } from "playwright"

const flag = (name: string) => {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : undefined
}
const ORIGIN = (flag("origin") ?? "https://app.kiko.works").replace(/\/+$/, "")
const CLERK_FRONTEND = "https://clerk.kiko.works"
const secretKey = process.env.CLERK_SECRET_KEY?.trim()
const userId = process.env.PROD_WALK_USER_ID?.trim()
if (!secretKey || !userId) throw new Error("CLERK_SECRET_KEY and PROD_WALK_USER_ID are required")

const clerkApi = async (path: string, body: unknown) => {
  const res = await fetch(`https://api.clerk.com/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${secretKey}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`Clerk ${path} answered ${res.status}`)
  return (await res.json()) as Record<string, unknown>
}

/** The browser cookies Clerk's frontend API sets for a ticket sign-in, as Playwright takes them. */
const signIn = async (): Promise<{ readonly sessionId: string; readonly cookies: Cookie[] }> => {
  const { token } = (await clerkApi("/sign_in_tokens", { user_id: userId, expires_in_seconds: 120 })) as { token: string }
  const res = await fetch(`${CLERK_FRONTEND}/v1/client/sign_ins?__clerk_api_version=2025-11-10`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ strategy: "ticket", ticket: token }),
  })
  const answer = (await res.json()) as { response?: { created_session_id?: string } }
  const sessionId = answer.response?.created_session_id
  if (!res.ok || !sessionId) throw new Error(`ticket sign-in answered ${res.status}`)
  const cookies = res.headers.getSetCookie().map((line): Cookie => {
    const [pair = "", ...attributes] = line.split(";").map((part) => part.trim())
    const at = pair.indexOf("=")
    const attribute = (name: string) => attributes.find((a) => a.toLowerCase().startsWith(`${name}=`))?.slice(name.length + 1)
    const maxAge = Number(attribute("max-age"))
    return {
      name: pair.slice(0, at),
      value: pair.slice(at + 1),
      domain: attribute("domain") ?? new URL(CLERK_FRONTEND).hostname,
      path: attribute("path") ?? "/",
      expires: Number.isFinite(maxAge) ? Math.floor(Date.now() / 1000) + maxAge : -1,
      httpOnly: attributes.some((a) => a.toLowerCase() === "httponly"),
      secure: true,
      sameSite: "Lax",
    }
  })
  return { sessionId, cookies }
}

const checks: Array<{ readonly name: string; readonly ok: boolean; readonly detail: string }> = []
const check = (name: string, ok: boolean, detail = "") => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`)
}

const pkg = (await (await fetch(`${ORIGIN}/api/control/backend-package`)).json()) as { ok: boolean; modules?: number; version?: string; error?: string }
check("this deploy can update a backend: its packed backend reads and unpacks", pkg.ok && (pkg.modules ?? 0) > 1, pkg.ok ? `${pkg.modules} modules, v${pkg.version}` : (pkg.error ?? ""))

// Clerk sends a finished flow it cannot hand back (a new user's Google sign-up) to the instance's home, the bare domain.
const bare = await fetch("https://kiko.works/sign-up?__clerk_status=verified", { redirect: "manual" }).catch(() => null)
const lands = bare?.headers.get("location") ?? ""
check("the bare kiko.works sends people into the app", bare !== null && bare.status >= 300 && bare.status < 400 && lands.startsWith(`${ORIGIN}/`), lands || String(bare?.status))

const { sessionId, cookies } = await signIn()
const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await context.addCookies(cookies)
  const page = await context.newPage()
  const pageErrors: string[] = []
  const crossOrigin: string[] = []
  page.on("pageerror", (error) => pageErrors.push(error.message.slice(0, 160)))
  page.on("request", (request) => {
    if (new URL(request.url()).hostname.endsWith(".workers.dev")) crossOrigin.push(request.url())
  })
  await page.goto(`${ORIGIN}/`, { waitUntil: "load" })
  // A shell that never shows says why: what the page shows instead, and what threw.
  await page.locator("aside").first().waitFor({ timeout: 20_000 }).catch(async (error: unknown) => {
    const shown = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 400)).catch(() => "")
    await page.screenshot({ path: "prod-walk-failure.png" }).catch(() => undefined)
    console.log(`the app shell never showed; the page shows: ${shown || "(nothing)"}; errors: ${pageErrors.join(" | ") || "none"}`)
    throw error
  })
  const connected = await page
    .waitForFunction(() => !/Can't reach|refused|Connecting to your backend|isn't answering|Confirming your sign-in|No backend connected/.test(document.body.innerText), null, { timeout: 20_000 })
    .then(() => true, () => false)
  check("connects to the user's backend with no connection notice", connected)

  const gateway = await page.evaluate(async () => {
    const res = await fetch("/api/v1/health")
    return { status: res.status, csp: res.headers.get("content-security-policy") ?? "" }
  })
  check("the gateway answers the backend's health", gateway.status === 200, `HTTP ${gateway.status}`)
  check("backend answers open sandboxed", gateway.csp.startsWith("sandbox"), gateway.csp)

  for (const [link, landmark] of [["Routines", /Routines/], ["Explore", /Explore/]] as const) {
    await page.getByRole("link", { name: new RegExp(`^${link}`) }).first().click()
    const shown = await page.locator("main").getByText(landmark).first().waitFor({ timeout: 10_000 }).then(() => true, () => false)
    check(`${link} opens`, shown)
  }
  const catalogShown = await page.getByText("No catalog items loaded").count().then((n) => n === 0)
  check("Explore has catalog items", catalogShown)

  const files = await page.evaluate(async () => {
    const put = await fetch("/api/files", { method: "POST", headers: { "content-type": "text/plain", "x-file-name": "kiko-prod-walk.txt" }, body: "prod walk" })
    const meta = put.status === 201 ? ((await put.json()) as { id: string }) : null
    const read = meta ? await (await fetch(`/api/files/${meta.id}`)).text() : null
    const deleted = meta
      ? await new Promise<boolean>((resolve) => {
          const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`)
          socket.onopen = () =>
            socket.send(JSON.stringify({ _tag: "Request", id: "walk", tag: "file.delete", payload: { fileId: meta.id }, traceId: "0".repeat(32), spanId: "0".repeat(16), sampled: false, headers: [] }))
          socket.onmessage = (event) => {
            const frame = String(event.data)
            if (!frame.includes('"requestId":"walk"')) return
            socket.close()
            resolve(frame.includes('"deleted":true'))
          }
          socket.onerror = () => resolve(false)
          setTimeout(() => resolve(false), 10_000)
        })
      : false
    return { status: put.status, read, deleted }
  })
  check("a file uploads, reads back and deletes through the gateway", files.status === 201 && files.read === "prod walk" && files.deleted, JSON.stringify(files))
  check("nothing dials the backend's own origin", crossOrigin.length === 0, crossOrigin.slice(0, 2).join(", "))
  check("no page errors", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "))
} finally {
  await browser.close()
  await clerkApi(`/sessions/${sessionId}/revoke`, {}).then(
    () => console.log("revoked the walk's session"),
    (error: unknown) => console.log(`could not revoke the walk's session ${sessionId}: ${String(error)}`),
  )
}

const failed = checks.filter((entry) => !entry.ok)
console.log(`${checks.length - failed.length}/${checks.length} production checks passed`)
if (failed.length > 0) process.exit(1)
