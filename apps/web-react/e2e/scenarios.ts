import { assert, type Scenario } from "./harness.ts"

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
    assert(fonts.every((font) => !font.name.startsWith("AlloVariable")), `boot fetched the full variable font: ${JSON.stringify(fonts)}`)
    assert(bytes <= 128 * 1024, `boot fetched ${bytes} bytes of fonts: ${JSON.stringify(fonts)}`)
    const allo = await session.page.evaluate(() => document.fonts.check('500 14px "Allo"', "Yuki"))
    assert(allo, "Allo is not loaded for Latin text")
  },
}

export const scenarios: Scenario[] = [fontBoot]
