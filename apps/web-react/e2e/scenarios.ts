import { assert, expectText, seedLocalStorage, type Scenario } from "./harness.ts"

const fontBoot: Scenario = {
  name: "font-subset",
  covers: "P0.2: 1.6 Mbps phone, font competes with app JS",
  run: async ({ open }) => {
    const session = await open()
    await session.page.waitForLoadState("load")
    await session.page.waitForTimeout(1500)
    const fonts = await session.page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.endsWith(".woff2"))
        .map((entry) => ({ name: entry.name.slice(entry.name.lastIndexOf("/") + 1), bytes: (entry as PerformanceResourceTiming).encodedBodySize })),
    )
    const bytes = fonts.reduce((sum, font) => sum + font.bytes, 0)
    assert(fonts.some((font) => font.name.startsWith("allo-latin-") || font.name.startsWith("AlloVariable")), `boot fetched no Allo face: ${JSON.stringify(fonts)}`)
    assert(fonts.every((font) => !font.name.startsWith("AlloVariable")), `boot fetched the full variable font: ${JSON.stringify(fonts)}`)
    assert(bytes <= 128 * 1024, `boot fetched ${bytes} bytes of fonts: ${JSON.stringify(fonts)}`)
    const allo = await session.page.evaluate(() => document.fonts.check('500 14px "Allo"', "Yuki"))
    assert(allo, "Allo is not loaded for Latin text")
  },
}

/** A pre-16.4 WebKit has no regex lookbehind; the engine's RegExp is replaced with one that rejects it, as Safari 16.0 does. */
const oldSafari: Scenario = {
  name: "unsupported-browser",
  covers: "P0.6 / H7: iOS and Safari below 16.4",
  run: async ({ open }) => {
    const session = await open({
      setup: async (context) => {
        await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://app.kiko.works" })
        await context.addInitScript(() => {
          window.RegExp = new Proxy(RegExp, {
            construct(target, args: [string | RegExp, string?]) {
              if (/\(\?<[=!]/.test(String(args[0]))) throw new SyntaxError("Invalid regular expression: invalid group specifier name")
              return Reflect.construct(target, args)
            },
          })
        })
      },
    })
    await expectText(session, "Yuki needs a newer browser")
    await session.page.getByRole("button", { name: "Copy link" }).click()
    await expectText(session, "Link copied", 6_000)
  },
}

/** A flaky mobile network or a deploy between the HTML and its chunks: one boot chunk never arrives. */
const bootChunkFails: Scenario = {
  name: "boot-chunk-fails",
  covers: "P0.7 / H8: a boot chunk fails to download",
  run: async ({ open }) => {
    let blocked: string | undefined
    let failing = true
    const session = await open({
      setup: async (context) => {
        await context.route(/\/assets\/(?!index-)[^/]+\.js$/, async (route) => {
          if (failing && (blocked === undefined || route.request().url() === blocked)) {
            blocked = route.request().url()
            return route.abort("connectionreset")
          }
          return route.fallback()
        })
      },
    })
    await expectText(session, "Yuki couldn't finish loading")
    failing = false
    await session.page.getByRole("button", { name: "Reload" }).click()
    await session.page.waitForFunction(() => (window as { __kikoBooted?: boolean }).__kikoBooted === true, null, { timeout: 10_000 })
  },
}

const blockClerk = async (context: import("playwright").BrowserContext) => {
  await context.route(/^https:\/\/([\w-]+\.)*clerk\.(kiko\.works|com|accounts\.dev)\//, (route) => route.abort("blockedbyclient"))
}

const clerkBlocked: Scenario = {
  name: "clerk-blocked",
  covers: "P0.8 / H3: clerk.kiko.works blocked (ad blocker, firewall)",
  run: async ({ open }) => {
    const session = await open({ setup: blockClerk })
    await expectText(session, "Sign-in service unreachable")
    assert(!(await session.page.getByText("Continue with Google").isVisible()), "dead sign-in buttons are still offered")
    await session.page.getByRole("button", { name: "Retry" }).click()
    await session.page.waitForLoadState("domcontentloaded")
    await expectText({ ...session, startedAt: Date.now() }, "Sign-in service unreachable")
  },
}

/** A fake Clerk session cookie for `user_ret`: what Clerk leaves on app.kiko.works for a signed-in browser. */
const sessionCookie = (userId: string) => {
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp: 1 })).toString("base64url")
  return [
    { name: "__session", value: `eyJhbGciOiJSUzI1NiJ9.${payload}.sig`, domain: "app.kiko.works", path: "/" },
    { name: "__client_uat", value: "1765400000", domain: "app.kiko.works", path: "/" },
  ]
}

const returningUser = {
  backend: {
    backendOrigin: "https://kiko.returning-user.workers.dev",
    accessKey: "k".repeat(64),
    clerkUserId: "user_ret",
    cfAccountId: "acct",
    cfSubdomain: "returning-user",
    workerName: "yuki",
    r2Enabled: false,
    maxFileBytes: 4_194_304,
    deployedVersion: "0.3.0",
    latestVersion: "0.3.0",
    updateAvailable: false,
  },
  setup: async (context: import("playwright").BrowserContext) => {
    await context.addCookies(sessionCookie("user_ret"))
    await seedLocalStorage({
      "kiko.backend.config.v1": JSON.stringify(returningUser.backend),
      "kiko.onboarding.done.v1.user_ret": "1",
      "kiko.onboarding.done.v1": "1",
    })(context)
  },
}

const clerkSlowReturning: Scenario = {
  name: "clerk-slow-returning-user",
  covers: "B1 / H10: Clerk slow, a signed-in returning user",
  run: async ({ open }) => {
    const session = await open({
      setup: async (context) => {
        await returningUser.setup(context)
        await context.route(/^https:\/\/([\w-]+\.)*clerk\.(kiko\.works|com)\//, () => undefined)
      },
    })
    await session.page.waitForTimeout(4_500)
    for (const text of ["Continue with Google", "Meet Yuki."])
      assert(!(await session.page.getByText(text).first().isVisible()), `a signed-in user sees the signed-out onboarding ("${text}") while Clerk loads`)
    const app = await session.page.locator("aside, nav, [data-sidebar]").first().isVisible()
    assert(app, "the app shell is not on screen")
  },
}

/** The happy path, against production Clerk (read-only: a signed-out visit). */
const signedOutSignIn: Scenario = {
  name: "signed-out-sign-in",
  covers: "baseline: a new visitor opens Clerk's sign-in",
  run: async ({ open }) => {
    const session = await open()
    await expectText(session, "Continue with Google", 8_000)
    await session.page.waitForFunction(() => "Clerk" in window && (window as unknown as { Clerk: { loaded?: boolean } }).Clerk.loaded === true, null, { timeout: 15_000 })
    await session.page.getByText("Continue with Google").click()
    await session.page.locator(".cl-rootBox, .cl-signIn-root, [data-clerk-component]").first().waitFor({ timeout: 10_000 })
  },
}

export const scenarios: Scenario[] = [fontBoot, oldSafari, bootChunkFails, clerkBlocked, clerkSlowReturning, signedOutSignIn]
