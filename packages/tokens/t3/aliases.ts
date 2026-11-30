/**
 * Bridge while @tock/ui moves onto t3code's own class names: the CDS names Tock's components still use, each pointing at
 * a t3code value, so everything already renders in t3code's theme. t3code and Tailwind own every name they define; this
 * table never redefines one (build.ts drops any that collide, check.ts fails on them). A name leaves this table when no
 * code uses it any more.
 */
const mix = (color: string, percent: number) => "color-mix(in srgb, var(--color-" + color + ") " + percent + "%, transparent)"

export const colorAliases: Record<string, string> = {
  chrome: "var(--color-background)",
  panel: "var(--color-card)",
  "card-hover": "var(--color-accent)",
  "popover-hover": "var(--color-accent)",
  button: "var(--color-secondary)",
  "button-hover": "var(--color-accent)",
  "secondary-hover": "var(--color-accent)",
  section: "var(--color-muted)",
  "composer-ground": "var(--color-card)",
  "muted-foreground-1": "var(--color-muted-foreground)",
  "muted-foreground-2": mix("muted-foreground", 72),
  "muted-foreground-3": mix("muted-foreground", 50),
  "tab-inactive-foreground": "var(--color-muted-foreground)",
  "tab-hover-foreground": "var(--color-foreground)",
  "segmented-foreground": "var(--color-muted-foreground)",
  "text-link": "var(--color-primary)",
  "border-1": "var(--color-border)",
  "border-2": "var(--color-border)",
  "border-3": "var(--color-input)",
  "card-hairline": "var(--color-border)",
  "highlight-top": "rgb(255 255 255 / 4%)",
  inverse: "var(--color-foreground)",
  "inverse-hover": mix("foreground", 86),
  "inverse-text": "var(--color-background)",
  overlay: mix("background", 64),
  "overlay-media": "rgb(0 0 0 / 75%)",
  "overlay-fg": "#fff",
  "primary-ink": "var(--color-primary)",
  "primary-soft": mix("primary", 16),
  "primary-soft-hover": mix("primary", 22),
  "shader-ink": "var(--color-primary)",
  "destructive-soft": mix("destructive", 12),
  "destructive-soft-hover": mix("destructive", 18),
  "warning-fg": "var(--color-warning-foreground)",
  "warning-subtle": "var(--color-warning-surface)",
  complete: "var(--color-violet-400)",
  attention: "var(--color-warning)",
  progress: "var(--color-info)",
  purple: "var(--color-violet-300)",
  pink: "var(--color-pink-300)",
  orange: "var(--color-orange-300)",
  lime: "var(--color-lime-300)",
  "diff-add": "var(--color-diff-addition-foreground)",
  "diff-del": "var(--color-diff-deletion-foreground)",
  "diff-add-wash": "var(--color-diff-addition)",
  "diff-del-wash": "var(--color-diff-deletion)",
  "diff-add-emphasis": mix("diff-addition-foreground", 24),
  "diff-del-emphasis": mix("diff-deletion-foreground", 24),
  "title-foreground": "var(--color-foreground)",
  "foreground-soft": "var(--color-foreground)",
  "border-soft": "var(--color-border)",
  "row-hover": "var(--color-accent)",
  select: "var(--color-accent)",
  "peek-line": "var(--color-muted)",
  "peek-line-me": "var(--color-message)",
  "primary-ground": "var(--color-message)",
  "primary-ground-foreground": "var(--color-message-foreground)",
}

/** Tock's legacy --tds-* colour variables (still read by the app stylesheets) pointed at t3code's variables by role. */
export const legacyColorAliases: Record<string, string> = {
  "duet-bg": "var(--background)", "duet-raised": "var(--card)", "duet-select": "var(--accent)", "duet-hover": "var(--accent)",
  "duet-card": "var(--card)", "duet-card-top": "var(--card)", "duet-tile": "var(--card)", "duet-mine": "var(--message-surface)",
  "duet-mine-text": "var(--foreground)", "duet-t1": "var(--foreground)", "duet-t2": "var(--muted-foreground)", "duet-sys": "var(--muted-foreground)",
  "duet-t3": "var(--muted-foreground)", "duet-t-hover": "var(--foreground)", "duet-t-row": "var(--muted-foreground)", "duet-t-row-hover": "var(--foreground)",
  "duet-link": "var(--primary)", "duet-accent": "var(--primary)", "duet-edge": "var(--border)", "duet-edge-focus": "var(--input)", "duet-line": "var(--border)",
  "duet-avatar": "var(--muted)", "duet-avatar-text": "var(--foreground)", "duet-edge-lit": "var(--muted-foreground)",
  "surface-backdrop": "var(--app-chrome-background)", "surface-rail": "var(--background)", "surface-main": "var(--background)", "surface-side": "var(--background)",
  "surface-well": "var(--muted)", "surface-code": "var(--code-background)", "surface-row-hover": "var(--accent)", "surface-card": "var(--card)",
  "surface-bubble": "var(--message-surface)", "surface-cap": "var(--accent)", "surface-field": "var(--card)", "surface-raise": "var(--card)",
  "surface-note": "var(--card)", "surface-note-hover": "var(--accent)", "surface-key": "var(--muted)",
  "text-tx": "var(--foreground)", "text-tx2": "var(--foreground)", "text-title": "var(--foreground)", "text-muted": "var(--muted-foreground)",
  "text-faint": "var(--muted-foreground)", "text-placeholder": "var(--placeholder)", "text-bubble": "var(--foreground)", "text-me": "var(--foreground)",
  "over-fill": "var(--popover)", "glass-fill": "var(--secondary)", "overlay-hairline": "var(--border)", "overlay-hover": "var(--accent)",
  "overlay-item-on": "var(--accent)", "overlay-chip": "var(--secondary)", "font-sans": "var(--font-sans)", "font-mono": "var(--font-mono)",
}

/** Tock's material utilities, now t3code's glass utilities. */
export const materialAliases: Record<string, string> = {
  over: "dropdown-glass", tip: "dropdown-glass", glass: "surface-glass", backdrop: "dialog-backdrop", "backdrop-media": "dialog-backdrop",
}
