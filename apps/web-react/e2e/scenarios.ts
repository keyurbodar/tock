import { assert, expectText, type Scenario } from "./harness.ts"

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

export const scenarios: Scenario[] = [fontBoot, oldSafari, bootChunkFails]
