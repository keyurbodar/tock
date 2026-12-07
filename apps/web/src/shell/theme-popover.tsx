import { createMemo, For } from "solid-js"
import {
  CHART_PALETTES,
  DEFAULT_PALETTE_ID,
  FONT_PRESETS,
  resolveThemeVars,
  type ThemeAppearance,
} from "@tock/artifacts"
import type { ArtifactTheme, ArtifactThemePatch } from "@tock/protocol"
import { Button, buttonClass } from "~/components/ui/button"
import { Choice, ChoiceGroup } from "~/components/ui/choice"
import { Icon } from "~/components/ui/icon"
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover"
import { SegmentedControl, SegmentedControlItem } from "~/components/ui/segmented-control"
import { Slider } from "~/components/ui/slider"
import { cn } from "~/lib/utils"

export const PALETTE_ORDER = [
  "sunset",
  "grove",
  "vivid",
  "ocean",
  "editorial",
  "monochrome",
] as const

const FONT_ORDER = ["default", "sans", "editorial", "serif", "mono"] as const

const SWATCH_KEYS = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const

const DENSITY_PADDING: Readonly<Record<NonNullable<ArtifactTheme["density"]>, string>> = {
  compact: "14px",
  comfortable: "22px",
  spacious: "32px",
}

export function resolveAppearance(mode: ArtifactTheme["mode"]): ThemeAppearance {
  if (mode === "light" || mode === "dark") return mode
  if (typeof document !== "undefined" && document.documentElement.classList.contains("light")) {
    return "light"
  }
  return "dark"
}

function parseRadiusPx(radius: string | undefined): number {
  if (!radius) return 8
  const parsed = Number.parseInt(radius, 10)
  return Number.isFinite(parsed) ? Math.max(0, Math.min(20, parsed)) : 8
}

function detectFontId(theme: ArtifactTheme): string {
  if (!theme.fontSans) return "default"
  for (const id of FONT_ORDER) {
    if (FONT_PRESETS[id]?.sans === theme.fontSans) return id
  }
  return "default"
}

export function mergeArtifactTheme(base: ArtifactTheme, patch: ArtifactThemePatch): ArtifactTheme {
  const next: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (value === null) {
      delete next[key]
    } else if (key === "customVars" && typeof value === "object" && !Array.isArray(value)) {
      next.customVars = {
        ...base.customVars,
        ...(value as Record<string, string>),
      }
    } else {
      next[key] = value
    }
  }
  const palette = typeof next.palette === "string" && next.palette.trim() ? next.palette : DEFAULT_PALETTE_ID
  return { ...(next as unknown as ArtifactTheme), palette }
}

export function buildLiveThemeVars(theme: ArtifactTheme): {
  readonly vars: Record<string, string>
  readonly appearance: ThemeAppearance
} {
  const appearance = resolveAppearance(theme.mode)
  const density = theme.density ?? "comfortable"
  const corners = parseRadiusPx(theme.radius)
  const fontId = detectFontId(theme)
  const coreVars = resolveThemeVars(
    {
      designSystem: "default",
      palette: theme.palette || DEFAULT_PALETTE_ID,
      pageColor: "default",
      font: fontId,
      corners,
      textSize: density === "compact" ? "sm" : density === "spacious" ? "lg" : "md",
    },
    appearance,
  )

  const radiusValue = `${corners}px`
  const fontSans = theme.fontSans || coreVars["--art-font"]!
  const fontMono = theme.fontMono || coreVars["--art-mono"]!
  const accent = theme.accent || coreVars["--art-chart-1"]!
  const fg = theme.foreground || coreVars["--art-text"]!
  const bg = theme.background || coreVars["--art-bg"]!
  const surface = theme.surface || coreVars["--art-surface"]!

  const vars: Record<string, string> = {
    ...coreVars,
    "--art-bg": bg,
    "--art-surface": surface,
    "--art-text": fg,
    "--art-fg": fg,
    "--art-fg-muted": coreVars["--art-muted"]!,
    "--art-accent": accent,
    "--art-ring": accent,
    "--art-radius": radiusValue,
    "--art-radius-sm": `${Math.max(0, Math.round(corners * 0.6))}px`,
    "--art-font-sans": fontSans,
    "--art-font-mono": fontMono,
    "--artifact-bg": bg,
    "--artifact-surface": surface,
    "--artifact-fg": fg,
    "--artifact-fg-muted": coreVars["--art-muted"]!,
    "--artifact-border": coreVars["--art-border"]!,
    "--artifact-accent": accent,
    "--artifact-radius": radiusValue,
    "--artifact-font-sans": fontSans,
    "--artifact-font-mono": fontMono,
    "--artifact-chart-1": coreVars["--art-chart-1"]!,
    "--artifact-chart-2": coreVars["--art-chart-2"]!,
    "--artifact-chart-3": coreVars["--art-chart-3"]!,
    "--artifact-chart-4": coreVars["--art-chart-4"]!,
    "--artifact-chart-5": coreVars["--art-chart-5"]!,
    "--artifact-pad": DENSITY_PADDING[density],
    ...theme.customVars,
  }

  return { vars, appearance }
}

export function ThemePopover(props: {
  theme: ArtifactTheme
  onChange: (patch: ArtifactThemePatch) => void
  disabled?: boolean
}) {
  const appearance = createMemo(() => resolveAppearance(props.theme.mode))
  const activePalette = () => props.theme.palette || DEFAULT_PALETTE_ID
  const activeMode = () => props.theme.mode ?? "auto"
  const activeDensity = () => props.theme.density ?? "comfortable"
  const radiusPx = () => parseRadiusPx(props.theme.radius)
  const activeFont = () => detectFontId(props.theme)

  const handleReset = () => {
    props.onChange({
      palette: DEFAULT_PALETTE_ID,
      mode: "auto",
      density: "comfortable",
      radius: "8px",
      fontSans: null,
      fontMono: null,
      accent: null,
      background: null,
      surface: null,
      foreground: null,
    })
  }

  return (
    <Popover>
      <PopoverTrigger
        disabled={props.disabled}
        aria-label="Customize theme"
        title="Customize theme"
        class={buttonClass(
          "ghost-muted",
          "icon-xs",
          "aria-expanded:bg-fill-ghost-selected aria-expanded:text-primary",
        )}
      >
        <Icon name="palette" class="size-4" />
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" width="md" padding="compact">
        <div class="flex flex-col gap-3.5 py-1">
          <div class="flex items-center justify-between gap-2">
            <span class="text-footnote font-medium text-primary">Theme</span>
            <Button size="xxs" variant="ghost-muted" onClick={handleReset}>
              Reset
            </Button>
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-secondary">Palette</span>
            <ChoiceGroup
              aria-label="Chart palette"
              value={[activePalette()]}
              onValueChange={(next) => {
                const chosen = next[0]
                if (chosen) props.onChange({ palette: chosen })
              }}
              class="grid grid-cols-2 gap-1.5"
            >
              <For each={PALETTE_ORDER}>
                {(id) => {
                  const preset = () => CHART_PALETTES[id]
                  const selected = () => activePalette() === id
                  const colors = () => preset()?.[appearance()]
                  return (
                    <Choice
                      value={id}
                      class={cn(
                        "flex cursor-pointer flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-start outline-none transition-[background-color,border-color] duration-fast focus-visible:shadow-focus",
                        selected()
                          ? "border-accent bg-fill-ghost-selected"
                          : "border-hairline bg-surface-1 hover:bg-fill-ghost-hover",
                      )}
                    >
                      <span class="flex items-center justify-between gap-1">
                        <span class="truncate text-caption font-control text-primary">
                          {preset()?.label ?? id}
                        </span>
                        {selected() && <Icon name="check" class="size-3 shrink-0 text-accent" />}
                      </span>
                      <span class="flex items-center gap-1" aria-hidden="true">
                        <For each={SWATCH_KEYS}>
                          {(key) => (
                            <span
                              class="h-2.5 flex-1 rounded-xs"
                              style={{ background: colors()?.[key] }}
                            />
                          )}
                        </For>
                      </span>
                    </Choice>
                  )
                }}
              </For>
            </ChoiceGroup>
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-secondary">Appearance</span>
            <SegmentedControl<"auto" | "dark" | "light">
              aria-label="Appearance"
              value={activeMode()}
              onValueChange={(value) => {
                if (value === "auto" || value === "dark" || value === "light") {
                  props.onChange({ mode: value })
                }
              }}
              class="w-full"
            >
              <SegmentedControlItem value="auto" class="flex-1 justify-center">
                Auto
              </SegmentedControlItem>
              <SegmentedControlItem value="dark" class="flex-1 justify-center">
                Dark
              </SegmentedControlItem>
              <SegmentedControlItem value="light" class="flex-1 justify-center">
                Light
              </SegmentedControlItem>
            </SegmentedControl>
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-secondary">Density</span>
            <SegmentedControl<"compact" | "comfortable" | "spacious">
              aria-label="Density"
              value={activeDensity()}
              onValueChange={(value) => {
                if (value === "compact" || value === "comfortable" || value === "spacious") {
                  props.onChange({ density: value })
                }
              }}
              class="w-full"
            >
              <SegmentedControlItem value="compact" class="flex-1 justify-center">
                Compact
              </SegmentedControlItem>
              <SegmentedControlItem value="comfortable" class="flex-1 justify-center">
                Default
              </SegmentedControlItem>
              <SegmentedControlItem value="spacious" class="flex-1 justify-center">
                Spacious
              </SegmentedControlItem>
            </SegmentedControl>
          </div>

          <div class="flex flex-col gap-1">
            <div class="flex items-center justify-between gap-2">
              <span class="text-caption font-medium text-secondary">Corners</span>
              <span class="text-caption text-muted tabular-nums">{radiusPx()}px</span>
            </div>
            <Slider
              label="Corner radius"
              min={0}
              max={20}
              step={1}
              value={radiusPx()}
              onValueChange={(value) => props.onChange({ radius: `${Math.round(value)}px` })}
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <span class="text-caption font-medium text-secondary">Typography</span>
            <ChoiceGroup
              aria-label="Font preset"
              value={[activeFont()]}
              onValueChange={(next) => {
                const id = next[0]
                if (!id) return
                const chosen = FONT_PRESETS[id]
                if (!chosen) return
                props.onChange(
                  id === "default"
                    ? { fontSans: null, fontMono: null }
                    : { fontSans: chosen.sans, fontMono: chosen.mono },
                )
              }}
              class="flex flex-wrap gap-1"
            >
              <For each={FONT_ORDER}>
                {(id) => {
                  const preset = () => FONT_PRESETS[id]
                  const selected = () => activeFont() === id
                  return (
                    <Choice
                      value={id}
                      class={cn(
                        "cursor-pointer rounded-md border px-2 py-1 text-caption font-control outline-none transition-[background-color,border-color,color] duration-fast focus-visible:shadow-focus",
                        selected()
                          ? "border-accent bg-fill-ghost-selected text-primary"
                          : "border-hairline bg-surface-1 text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                      )}
                    >
                      {preset()?.label ?? id}
                    </Choice>
                  )
                }}
              </For>
            </ChoiceGroup>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
