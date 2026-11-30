/**
 * Tock's design tokens: Capy's token system (CDS canvas, getTokens: the 151 tokens Capy's app defines, names and
 * structure unchanged) with Tock's colour theme. Capy defines most shades as mixes over a few base colours; the same mixes
 * run here over Tock's bases, so every level Capy has exists in Tock's palette. Additions where CDS has no slot are named
 * by role and listed under `additions`.
 */

const base = {
  background: "#080806",
  foreground: "#EDEDEB",
  primary: "#E58AAE",
  link: "#7FA9F5",
  destructive: "#E8908A",
  warning: "#EBC07E",
  success: "#9DC7A6",
  info: "#8FC2EC",
  complete: "#B9A6F2",
} as const

/** white N% over the background, as Capy writes its grounds. */
const over = (percent: number) => `color-mix(in oklab, white ${percent}%, var(--color-background))`
/** the foreground N% of the way from the background, as Capy writes its text levels. */
const ink = (percent: number) => `color-mix(in oklch, var(--color-foreground) ${percent}%, var(--color-background))`
const alpha = (color: string, percent: number) => `color-mix(in oklch, ${color} ${percent}%, transparent)`

export const color = {
  white: "#ffffff",
  black: "#000000",
  background: base.background,
  chrome: base.background,
  panel: over(5),
  card: over(7),
  "card-hover": over(10),
  popover: over(11),
  "popover-hover": alpha("white", 6.7),
  input: over(7),
  button: over(8.5),
  "button-hover": over(11.5),
  secondary: alpha("white", 8),
  "secondary-hover": alpha("white", 11),
  section: alpha("white", 3.5),
  muted: over(21.5),
  "composer-ground": "color-mix(in oklab, var(--color-card) 95%, var(--color-foreground))",
  foreground: base.foreground,
  "muted-foreground-1": ink(62),
  "muted-foreground-2": ink(47),
  "muted-foreground-3": ink(34),
  "tab-inactive-foreground": ink(64),
  "tab-hover-foreground": ink(80),
  "segmented-foreground": alpha("var(--color-foreground)", 60),
  "icon-muted": ink(36),
  "text-link": base.link,
  "border-1": alpha("white", 8),
  "border-2": alpha("white", 12),
  "border-3": alpha("white", 16),
  "card-hairline": alpha("white", 8),
  "highlight-top": alpha("white", 4),
  inverse: base.foreground,
  "inverse-hover": ink(86),
  "inverse-text": base.background,
  overlay: alpha("black", 55),
  "overlay-media": alpha("black", 92),
  "overlay-fg": "#ffffff",
  primary: base.primary,
  "primary-ink": base.primary,
  "primary-soft": alpha("var(--color-primary)", 20),
  "primary-soft-hover": alpha("var(--color-primary)", 24),
  "primary-foreground": "#2A0F1C",
  ring: base.primary,
  "shader-ink": base.link,
  destructive: base.destructive,
  "destructive-soft": alpha("var(--color-destructive)", 22),
  "destructive-soft-hover": alpha("var(--color-destructive)", 28),
  "destructive-foreground": "#2A0F0C",
  warning: base.warning,
  "warning-fg": base.warning,
  "warning-subtle": alpha("var(--color-warning)", 11),
  success: base.success,
  info: base.info,
  complete: base.complete,
  attention: base.warning,
  progress: base.info,
  purple: "#A9A4D6",
  pink: "#E3A7C2",
  orange: "#D6B48A",
  lime: "#A3C8AC",
  "diff-add": base.success,
  "diff-del": base.destructive,
  "diff-add-wash": "color-mix(in oklab, var(--color-diff-add) 9%, var(--color-background))",
  "diff-del-wash": "color-mix(in oklab, var(--color-diff-del) 9%, var(--color-background))",
  "diff-add-emphasis": alpha("var(--color-diff-add)", 32),
  "diff-del-emphasis": alpha("var(--color-diff-del)", 32),
  "chart-1": "#EDEDEB",
  "chart-2": "#C9C9C6",
  "chart-3": "#A6A6A3",
  "chart-4": "#858582",
  "chart-5": "#686865",
  "chart-6": "#9FB6DC",
  "chart-7": "#E3A7C2",
  "chart-8": "#A3C8AC",
  "chart-other": ink(34),
  // additions: Tock's own message ground (your bubble wears the accent, as Tock always has)
  "primary-ground": "color-mix(in oklab, var(--color-primary) 13%, var(--color-background))",
  "primary-ground-foreground": "#EEE9EB",
  // additions: syntax colours for code (CDS has none; these are Tock's)
  "code-keyword": "#FF678D",
  "code-string": "#5ECC71",
  "code-number": "#68CDF2",
  "code-type": "#D568EA",
  "code-entity": "#9D6AFB",
  "code-property": "#FFA359",
  "code-jsx": "#FF855E",
  "code-comment": "#767674",
  "code-sign": "#7A7A77",
} as const

export const radius = { xs: "2px", sm: "3px", md: "6px", lg: "8px", xl: "12px", full: "9999px" } as const

export const spacing = {
  "": "4px",
  hairline: "0.5px",
  "composer-ground-inset": "4px",
  "icon-xs": "12px",
  "icon-sm": "14px",
  "icon-base": "16px",
  "icon-lg": "18px",
  "badge-count": "16px",
  "badge-xs": "18px",
  "badge-sm": "20px",
  "badge-base": "24px",
  "control-xs": "24px",
  "control-sm": "28px",
  "menu-row": "28px",
  "control-base": "32px",
  "palette-row": "40px",
  "control-lg": "44px",
  "page-padding": "48px",
  "sidebar-section-gap": "12px",
  "sidebar-section-header": "28px",
  "sidebar-pin-face": "48px",
  "sidebar-pin-cell": "64px",
  sidebar: "240px",
} as const

export const container = {
  xs: "320px", sm: "384px", md: "448px", lg: "512px", xl: "576px", "2xl": "672px", "3xl": "768px", "4xl": "896px", "5xl": "1024px", "6xl": "1152px", "media-box-w": "544px",
} as const

export const breakpoint = { sm: "640px", md: "768px", lg: "1024px", xl: "1280px", "2xl": "1536px" } as const

export const font = {
  sans: 'Allo, "Allo Fallback", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  mono: '"Paper Mono", "Paper Mono Fallback", ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace',
  terminal: '"Paper Mono", "Paper Mono Fallback", ui-monospace, monospace',
} as const

/** Allo's weights for Capy's four steps. */
export const fontWeight = { normal: "430", medium: "470", semibold: "520", bold: "600" } as const

export const text = {
  "plan-chip": "10px", "2xs": "11px", "count-chip": "11px", xs: "12px", sm: "13px", markdown: "13px", "code-block": "13px", base: "14px", lg: "18px", xl: "22px", "2xl": "26px", "3xl": "30px", "4xl": "36px", "7xl": "72px",
} as const

export const leading = { none: "1", tight: "1.25", xs: "1.3", snug: "1.375", normal: "1.5", relaxed: "1.625", markdown: "20px" } as const
export const tracking = { tighter: "-0.05em", tight: "-0.02em", snug: "-0.01em", normal: "0em" } as const

/** Motion, measured on Capy's live app (CDS 07 Motion: 228 transitions across 75 interactions). */
export const ease = { "in-out": "cubic-bezier(0.4, 0, 0.2, 1)", "out-quint": "cubic-bezier(0.23, 1, 0.32, 1)", linear: "linear" } as const
export const duration = { instant: "0ms", color: "100ms", fade: "120ms", reveal: "140ms", move: "150ms", expand: "227ms", slow: "500ms" } as const

/** Elevation and stacking (Capy vars --shadow-card, --sh-sheet, --z-*). */
export const shadow = {
  card: "0 0 0 1px oklch(0% 0 0 / 0.3)",
  raised: "inset 0 1px 0 oklch(100% 0 0 / 0.04), 0 0.5px 1px 1px oklch(0% 0 0 / 0.3)",
  sheet: "0 3px 8px oklch(0% 0 0 / 0.13), 0 2px 5px oklch(0% 0 0 / 0.13), 0 1px 1px oklch(0% 0 0 / 0.13)",
} as const
export const z = { base: "0", raised: "10", sticky: "100", popover: "400", dialog: "500", toast: "600", tooltip: "700" } as const

export const additions = ["color-primary-ground", "color-primary-ground-foreground", "color-code-*", "leading-markdown", "ease-*", "duration-*", "shadow-*", "z-*"] as const

/**
 * Behaviour values: numbers code needs that are not drawn by CSS (drag bounds, timers, list sizes). Apps import these
 * from @tock/tokens/cds instead of writing literals or computing from the design tokens.
 */
export const behavior = {
  sidebar: { width: 260, min: 232, max: 420, step: 8, bigStep: 40 },
  skeletonRows: 8,
  ackMs: 1200,
  reconnectGraceMs: 2000,
  backOnlineMs: 1920,
  finishedToastMs: 6000,
  askUndoMs: 4000,
  codeCache: 200,
  ackHoldMs: 1400,
  ackSettleMs: 650,
  readMinMs: 900,
  filesStaleMs: 30000,
  idleFallbackMs: 80,
  submenuRestMs: 100,
  narrowPx: 720,
  fileTilePx: 40,
  centrePx: 380,
  fold: { clamp: 320, fade: 72, more: 22 },
  columnBottomPx: 112,
  lightboxDocPx: 760,
  submenuOffsetPx: 4,
  composer: { height: 41, max: 140, attachTray: 132, header: 52, sheetTop: 12, hoverCard: 280, menuOffset: 4, dragSlop: 6, cardGap: 8, draftSaveMs: 250, noteMs: 5000, noteErrorMs: 7000, previewOpenMs: 450, strokeCrisp: 1.3333 },
  lightbox: { w: 1080, h: 700, min: 160, pixelated: 64, nav: 40, navX: 28 },
  peek: { restMs: 600, swapMs: 80, leaveMs: 160, coolMs: 450 },
  linger: { undo: 6000, delete: 10000, error: 7000 },
} as const
