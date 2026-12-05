import type { SurfacePalette } from "./types"

export interface VizPalettePreset {
  readonly light: readonly string[]
  readonly dark: readonly string[]
}

/**
 * Curated data-visualization palettes (light + dark tuned).
 * Gruvbox is the default because its warm hues pair naturally with Tock's warm stone canvas.
 * Agents can also pass any custom hex array on demand (e.g. "regenerate in Rose Pine").
 */
export const VIZ_PALETTE_PRESETS: Readonly<Record<string, VizPalettePreset>> = {
  gruvbox: {
    light: ["#d65d0e", "#427b58", "#076678", "#b57614", "#8f3f71", "#79740e", "#cc241d", "#9d0006"],
    dark: ["#fe8019", "#8ec07c", "#83a598", "#fabd2f", "#d3869b", "#b8bb26", "#fb4934", "#eb6f92"],
  },
  "rose-pine": {
    light: ["#b4637a", "#286983", "#ea9d34", "#907aa9", "#56949f", "#d7827e", "#797593", "#575279"],
    dark: ["#eb6f92", "#9ccfd8", "#f6c177", "#c4a7e7", "#31748f", "#ebbcba", "#908caa", "#e0def4"],
  },
  catppuccin: {
    light: ["#1e66f5", "#40a02b", "#fe640b", "#8839ef", "#179299", "#d20f39", "#df8e1d", "#ea76cb"],
    dark: ["#89b4fa", "#a6e3a1", "#fab387", "#cba6f7", "#94e2d5", "#f38ba8", "#f9e2af", "#f5c2e7"],
  },
  vivid: {
    light: ["#2563eb", "#0d9488", "#9333ea", "#ea580c", "#16a34a", "#e11d48", "#d97706", "#0891b2"],
    dark: ["#60a5fa", "#2dd4bf", "#c084fc", "#fb923c", "#4ade80", "#fb7185", "#fbbf24", "#22d3ee"],
  },
  nord: {
    light: ["#5e81ac", "#4c7a6b", "#b46347", "#8f6a87", "#a67c37", "#4f8699", "#a54e56", "#6c7a89"],
    dark: ["#88c0d0", "#a3be8c", "#d08770", "#b48ead", "#ebcb8b", "#81a1c1", "#bf616a", "#8fbcbb"],
  },
  "tokyo-night": {
    light: ["#2e7de9", "#587539", "#b15c00", "#9854f1", "#007197", "#f52a65", "#8c6c3e", "#387068"],
    dark: ["#7aa2f7", "#9ece6a", "#ff9e64", "#bb9af7", "#7dcfff", "#f7768e", "#e0af68", "#73daca"],
  },
  dracula: {
    light: ["#7c3aed", "#059669", "#d97706", "#db2777", "#0284c7", "#dc2626", "#4f46e5", "#0d9488"],
    dark: ["#bd93f9", "#50fa7b", "#ffb86c", "#ff79c6", "#8be9fd", "#ff5555", "#f1fa8c", "#6272a4"],
  },
}

type Rgb = readonly [number, number, number]

function parseHexColor(color: string): Rgb | undefined {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return undefined
  return [
    Number.parseInt(color.slice(1, 3), 16),
    Number.parseInt(color.slice(3, 5), 16),
    Number.parseInt(color.slice(5, 7), 16),
  ]
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((value) => {
    const scaled = value / 255
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const [first, second] = [luminance(a), luminance(b)]
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

/**
 * Port of t3code's graphicColorOn (packages/shared/src/htmlRender.ts:197 @66526def):
 * nudges an agent-supplied hex color toward white or black until it reaches WCAG 3:1 against the live ground.
 */
export function graphicColorOn(color: string, background: string): string {
  const ink = parseHexColor(color)
  const paper = parseHexColor(background)
  if (ink === undefined || paper === undefined || contrastRatio(ink, paper) >= 3) return color
  const target = contrastRatio([255, 255, 255], paper) >= contrastRatio([0, 0, 0], paper) ? 255 : 0
  let mixed: Rgb = ink
  for (let step = 1; step <= 20 && contrastRatio(mixed, paper) < 3; step += 1) {
    const toward = (value: number) => Math.round(value + ((target - value) * step) / 20)
    mixed = [toward(ink[0]), toward(ink[1]), toward(ink[2])]
  }
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`
}

export function resolveVizPalette(
  palette: SurfacePalette | undefined,
  scheme: "light" | "dark",
  fallback: readonly string[],
  backgroundHex?: string,
): readonly string[] {
  if (Array.isArray(palette) && palette.length > 0) {
    return backgroundHex ? palette.map((hex) => graphicColorOn(hex, backgroundHex)) : palette
  }
  if (typeof palette === "string") {
    const slug = palette.trim().toLowerCase()
    if (Object.hasOwn(VIZ_PALETTE_PRESETS, slug)) {
      const preset = VIZ_PALETTE_PRESETS[slug]
      if (preset) return preset[scheme]
    }
  }
  return fallback.length > 0 ? fallback : VIZ_PALETTE_PRESETS.gruvbox![scheme]
}
