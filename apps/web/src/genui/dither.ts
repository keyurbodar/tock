/**
 * A tiny ordered-dither engine (after tripwire's dither-kit): textures drawn once per colour and kind on a canvas and
 * reused as images, so bars, areas, donuts and washes get dithered fills that stay crisp at any size and cost nothing per
 * frame. Kinds: dither (an 8x8 Bayer ramp that fades the colour out along the fill), dotted (a dot grid), hatched
 * (diagonal lines). Cells stay square at 2 CSS px, the dither-kit look.
 */
const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
]
export type Fill = "dither" | "dotted" | "hatched"
const cache = new Map<string, string>()

/** A texture as a data URL. ramp is the fill's length in cells (the dither fades across it); horizontal fades left to right. */
export function texture(color: string, kind: Fill, horizontal = false, ramp = 48): string {
  const key = color + kind + horizontal + ramp
  const hit = cache.get(key)
  if (hit) return hit
  const cells = kind === "dither" ? ramp : 8
  const w = horizontal ? cells : 8
  const h = horizontal ? 8 : cells
  const canvas = document.createElement("canvas")
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = color
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let on = false
      if (kind === "dither") {
        // Dense at the far end of the fill (the bar's top, the area's line), sparse at its base.
        const t = horizontal ? x / (w - 1) : 1 - y / (h - 1)
        const level = 0.12 + 0.88 * t
        on = (BAYER8[(y % 8) * 8 + (x % 8)]! + 0.5) / 64 < level
      } else if (kind === "dotted") on = x % 3 === 1 && y % 3 === 1
      else on = (x + y) % 4 === 0
      if (on) ctx.fillRect(x, y, 1, 1)
    }
  const url = canvas.toDataURL()
  cache.set(key, url)
  return url
}

/** Resolves a CSS colour (var(--x) included) to a value a canvas can paint, read from an element in the page. */
export function resolve(color: string, from: Element): string {
  if (!color.startsWith("var(")) return color
  const name = color.slice(4, -1).trim()
  return getComputedStyle(from).getPropertyValue(name).trim() || getComputedStyle(document.documentElement).getPropertyValue("--tds-viz-violet").trim()
}

/** The same engine for a Visual's own canvas: tock.dither.fill(ctx, x, y, w, h, color, kind). */
export const DITHER_SOURCE = "(function(){var B=[" + BAYER8.join(",") + "];window.tockDither={fill:function(c,x0,y0,w,h,color,kind,cell){cell=cell||2;c.fillStyle=color;for(var y=0;y<h;y+=cell)for(var x=0;x<w;x+=cell){var cx=(x/cell)|0,cy=(y/cell)|0,on;if(kind==='dotted')on=cx%3==1&&cy%3==1;else if(kind==='hatched')on=(cx+cy)%4==0;else{var t=1-y/h;on=(B[(cy%8)*8+(cx%8)]+.5)/64<.12+.88*t}if(on)c.fillRect(x0+x,y0+y,cell,cell)}},bayer:B}})();"
