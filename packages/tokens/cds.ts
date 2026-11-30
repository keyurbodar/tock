/**
 * Tock's design tokens: Capy's token system (CDS canvas, getTokens: the 151 tokens Capy's app defines, names and
 * structure unchanged) holding Tock's own values. Additions where CDS has no slot are named by role and listed under
 * `additions`.
 */

/**
 * Colour: every CDS slot (names and structure unchanged, so @tock/ui reads Capy's class strings as they are) holds
 * Tock's own value, as it was in tokens.json before the CDS move (2b01d8a). Each slot names the Tock token it came from.
 * Tock has more levels than CDS in places (text, edges, materials); those are additions, named by role.
 */
export const color = {
  white: "#ffffff",
  black: "#000000",
  background: "#080806", // duet.bg
  chrome: "#080806", // surface.side
  panel: "#11120E", // duet.card-top (code and tile ground)
  card: "#181815", // duet.raised (surface.card, bubble, field)
  "card-hover": "#1E1E1B", // duet.select
  popover: "rgba(24,24,21,.86)", // material.over.fill: glass, worn with material-over
  "popover-hover": "rgba(255,255,248,.085)", // overlay.item-on
  input: "#181815", // surface.field
  button: "#181815", // duet.raised
  "button-hover": "#1E1E1B", // duet.select
  secondary: "rgba(255,255,248,.06)", // overlay.chip
  "secondary-hover": "rgba(255,255,248,.1)", // overlay.fill-10
  section: "rgba(255,255,248,.035)", // overlay.hover
  muted: "#262622", // surface.raise / key
  "composer-ground": "#181815", // surface.field
  foreground: "#EDEDEB", // duet.t1
  "muted-foreground-1": "#9E9E9B", // duet.t-row
  "muted-foreground-2": "#767674", // duet.t3 (text.faint)
  "muted-foreground-3": "#5A5A55", // duet.edge-lit
  "tab-inactive-foreground": "#888886", // duet.t2
  "tab-hover-foreground": "#C8C8C6", // duet.t-hover
  "segmented-foreground": "#888886", // duet.t2
  "icon-muted": "#767674", // duet.t3
  "text-link": "#7FA9F5", // duet.link
  "border-1": "rgba(255,255,248,.05)", // overlay.hairline
  "border-2": "rgba(255,255,255,.09)", // duet.edge-focus
  "border-3": "rgba(255,255,248,.14)", // overlay.fill-14
  "card-hairline": "rgba(255,255,248,.07)", // material.over hairline
  "highlight-top": "rgba(255,255,255,.04)", // material.lift.worklog sheen
  inverse: "#EDEDEB", // duet.t1
  "inverse-hover": "#C8C8C6", // duet.t-hover
  "inverse-text": "#080806", // duet.bg
  overlay: "rgba(8,8,6,.64)", // material.backdrop.scrim, worn with material-backdrop
  "overlay-media": "rgba(8,8,6,.8)", // material.backdrop.scrim-media
  "overlay-fg": "#ffffff",
  primary: "#E58AAE", // duet.accent
  "primary-ink": "#E58AAE", // duet.accent
  "primary-soft": "rgba(229,138,174,.15)", // wash.rose
  "primary-soft-hover": "rgba(229,138,174,.22)", // accent.rose-22
  "primary-foreground": "#2A0F1C", // text.on-rose
  ring: "rgba(240,156,192,.9)", // material.focus.outline
  "shader-ink": "#7FA9F5", // duet.link
  destructive: "#E8908A", // status.failed
  "destructive-soft": "rgba(232,144,138,.15)", // wash.failed
  "destructive-soft-hover": "rgba(232,144,138,.16)", // wash.failed-16
  "destructive-foreground": "#2A0F0C",
  warning: "#EBC07E", // status.needs
  "warning-fg": "#EBC07E", // status.needs
  "warning-subtle": "rgba(235,192,126,.1)", // wash.needs-10
  success: "#9DC7A6", // status.done
  info: "#8FC2EC", // status.working
  complete: "#B9A6F2", // status.thinking
  attention: "#EBC07E", // status.needs
  progress: "#8FC2EC", // status.working
  purple: "#A9A4D6", // hue.violet
  pink: "#E3A7C2", // hue.pink
  orange: "#D6B48A", // hue.sand
  lime: "#A3C8AC", // hue.sage
  "diff-add": "#9DC7A6", // status.done
  "diff-del": "#E8908A", // status.failed
  "diff-add-wash": "rgba(157,199,166,.08)", // wash.diff-add
  "diff-del-wash": "rgba(232,144,138,.1)", // wash.diff-del
  "diff-add-emphasis": "rgba(157,199,166,.16)", // wash.done-16
  "diff-del-emphasis": "rgba(232,144,138,.16)", // wash.failed-16
  "chart-1": "#EDEDEB",
  "chart-2": "#C9C9C6",
  "chart-3": "#A6A6A3",
  "chart-4": "#858582",
  "chart-5": "#686865",
  "chart-6": "#9FB6DC",
  "chart-7": "#E3A7C2",
  "chart-8": "#A3C8AC",
  "chart-other": "#5A5A55", // duet.edge-lit
  // additions: Tock levels CDS has no slot for
  "muted-foreground": "#888886", // duet.t2: Tock's secondary text, between muted-foreground-1 and -2
  "title-foreground": "#C8C8C6", // duet.t-hover: titles and hovered rows
  "foreground-soft": "#E9E9E8", // text.tx2
  placeholder: "#8C8D8B", // duet.sys
  "border-soft": "rgba(255,255,255,.035)", // duet.edge: Tock's faintest edge
  "row-hover": "#151513", // duet.hover
  "select": "#1E1E1B", // duet.select
  // additions: the sidebar peek (Tock's own surface): message lines on the glass
  "peek-line": "rgba(255,255,248,.08)", // overlay.fill-8
  "peek-line-me": "rgba(60,28,42,.8)", // accent.me-peek
  // additions: Tock's own message ground (your bubble wears the accent, as Tock always has)
  "primary-ground": "#24151C", // duet.mine
  "primary-ground-foreground": "#EEE9EB", // duet.mine-text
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

/**
 * Materials: Tock's see-through surfaces (tokens.json material.*), each emitted as one utility (material-<name>) that
 * sets fill, blur and edge together, with an opaque fallback under reduced transparency or more contrast.
 */
export const material = {
  over: { fill: "rgba(24,24,21,.86)", blur: "16px", saturate: "1.08", shadow: "inset 0 0 0 1px rgba(255,255,248,.07), 0 16px 48px -8px rgba(0,0,0,.55)", solid: "#181815", keepBlur: false },
  tip: { fill: "rgba(32,32,29,.97)", blur: "16px", saturate: "1", shadow: "inset 0 0 0 1px rgba(255,255,248,.06), 0 6px 16px rgba(0,0,0,.4)", solid: "#20201D", keepBlur: false },
  glass: { fill: "rgba(255,255,248,.05)", blur: "20px", saturate: "1.4", shadow: "inset 0 0 0 1px rgba(255,255,255,.035)", solid: "#181815", keepBlur: false },
  // The backdrop is T3Code's dialog-backdrop (Tock's since 0a617ee): the page tinted at 64% with a light 4px blur, a small
  // radius that keeps the full-screen blur cheap while the tint does most of the work.
  // A modal backdrop keeps its blur under Reduce Transparency (as Tock's did): blurring what sits behind a dialog only
  // makes the dialog easier to read. Its fill falls back to overlay.scrim.
  backdrop: { fill: "rgba(8,8,6,.64)", blur: "4px", saturate: "1", shadow: "none", solid: "rgba(8,8,6,.5)", keepBlur: true },
  "backdrop-media": { fill: "rgba(8,8,6,.8)", blur: "4px", saturate: "1", shadow: "none", solid: "rgba(8,8,6,.8)", keepBlur: true },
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
  peek: "330px", // size.peek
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
  // Tailwind's own scale is t3code's (text-2xs..text-7xl come from Tailwind and t3/index.css). These two stay only until
  // the markdown port (port/worklog) moves prose and code blocks onto t3code's ChatMarkdown sizes.
  markdown: "13px", "code-block": "13px",
} as const

export const leading = { none: "1", tight: "1.25", xs: "1.3", snug: "1.375", normal: "1.5", relaxed: "1.625", markdown: "20px" } as const
export const tracking = { tighter: "-0.05em", tight: "-0.02em", snug: "-0.01em", normal: "0em" } as const

/** Motion, measured on Capy's live app (CDS 07 Motion: 228 transitions across 75 interactions). */
export const ease = { "in-out": "cubic-bezier(0.4, 0, 0.2, 1)", "out-quint": "cubic-bezier(0.23, 1, 0.32, 1)", linear: "linear", sheet: "cubic-bezier(.32,.72,0,1)" } as const
export const duration = { instant: "0ms", color: "100ms", fade: "120ms", reveal: "140ms", move: "150ms", expand: "227ms", slow: "500ms", swap: "220ms" } as const

/** Elevation and stacking (Capy vars --shadow-card, --sh-sheet, --z-*). */
export const shadow = {
  card: "0 0 0 1px oklch(0% 0 0 / 0.3)",
  raised: "inset 0 1px 0 oklch(100% 0 0 / 0.04), 0 0.5px 1px 1px oklch(0% 0 0 / 0.3)",
  sheet: "0 3px 8px oklch(0% 0 0 / 0.13), 0 2px 5px oklch(0% 0 0 / 0.13), 0 1px 1px oklch(0% 0 0 / 0.13)",
} as const
export const z = { base: "0", raised: "10", sticky: "100", popover: "400", dialog: "500", toast: "600", tooltip: "700" } as const

export const additions = ["color-muted-foreground", "color-title-foreground", "color-foreground-soft", "color-placeholder", "color-border-soft", "color-row-hover", "color-select", "color-peek-line*", "spacing-peek", "text-micro", "leading-preview", "color-primary-ground", "color-primary-ground-foreground", "color-code-*", "material-*", "leading-markdown", "ease-*", "duration-*", "shadow-*", "z-*"] as const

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
