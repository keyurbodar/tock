import type { CustomPaletteColors, TextSize, ThemeSpec } from "./schema";

export type ThemeAppearance = "dark" | "light";

export interface ChartPalettePreset {
  readonly id: string;
  readonly label: string;
  readonly light: CustomPaletteColors;
  readonly dark: CustomPaletteColors;
}

export interface PageColorPreset {
  readonly id: string;
  readonly label: string;
  readonly light: {
    readonly bg: string;
    readonly surface: string;
    readonly border: string;
    readonly text: string;
    readonly muted: string;
  };
  readonly dark: {
    readonly bg: string;
    readonly surface: string;
    readonly border: string;
    readonly text: string;
    readonly muted: string;
  };
}

export interface FontPreset {
  readonly id: string;
  readonly label: string;
  readonly sans: string;
  readonly mono: string;
}

export interface DesignSystemPreset {
  readonly id: string;
  readonly label: string;
  readonly defaultFont: string;
  readonly defaultCorners: number;
  readonly light: {
    readonly positive: string;
    readonly negative: string;
  };
  readonly dark: {
    readonly positive: string;
    readonly negative: string;
  };
}

export const DEFAULT_PALETTE_ID = "sunset" as const;

export const DEFAULT_ARTIFACT_THEME: ThemeSpec = {
  designSystem: "default",
  palette: DEFAULT_PALETTE_ID,
  pageColor: "default",
  font: "default",
  corners: 8,
  textSize: "md",
};

export const CHART_PALETTES: Readonly<Record<string, ChartPalettePreset>> = {
  sunset: {
    id: "sunset",
    label: "Sunset",
    dark: {
      "chart-1": "oklch(0.75 0.183 55.934)",
      "chart-2": "oklch(0.712 0.194 13.428)",
      "chart-3": "oklch(0.879 0.169 91.605)",
      "chart-4": "oklch(0.714 0.203 305.504)",
      "chart-5": "oklch(0.899 0.061 343.231)",
    },
    light: {
      "chart-1": "oklch(0.705 0.213 47.604)",
      "chart-2": "oklch(0.645 0.246 16.439)",
      "chart-3": "oklch(0.828 0.189 84.429)",
      "chart-4": "oklch(0.627 0.265 303.9)",
      "chart-5": "oklch(0.823 0.12 346.018)",
    },
  },
  grove: {
    id: "grove",
    label: "Grove",
    dark: {
      "chart-1": "oklch(0.765 0.177 163.223)",
      "chart-2": "oklch(0.841 0.174 114.6)",
      "chart-3": "oklch(0.789 0.154 211.53)",
      "chart-4": "oklch(0.828 0.165 84.429)",
      "chart-5": "oklch(0.742 0.132 142.495)",
    },
    light: {
      "chart-1": "oklch(0.596 0.145 163.225)",
      "chart-2": "oklch(0.648 0.17 128.4)",
      "chart-3": "oklch(0.609 0.126 221.723)",
      "chart-4": "oklch(0.681 0.162 75.834)",
      "chart-5": "oklch(0.527 0.154 150.069)",
    },
  },
  vivid: {
    id: "vivid",
    label: "Vivid",
    dark: {
      "chart-1": "oklch(0.707 0.165 254.624)",
      "chart-2": "oklch(0.777 0.152 181.912)",
      "chart-3": "oklch(0.74 0.205 303.9)",
      "chart-4": "oklch(0.769 0.188 70.08)",
      "chart-5": "oklch(0.712 0.194 13.428)",
    },
    light: {
      "chart-1": "oklch(0.546 0.245 262.881)",
      "chart-2": "oklch(0.6 0.118 184.704)",
      "chart-3": "oklch(0.558 0.288 302.321)",
      "chart-4": "oklch(0.646 0.222 41.116)",
      "chart-5": "oklch(0.586 0.253 17.585)",
    },
  },
  ocean: {
    id: "ocean",
    label: "Ocean",
    dark: {
      "chart-1": "oklch(0.789 0.154 211.53)",
      "chart-2": "oklch(0.707 0.165 254.624)",
      "chart-3": "oklch(0.777 0.152 181.912)",
      "chart-4": "oklch(0.673 0.182 276.935)",
      "chart-5": "oklch(0.865 0.127 207.078)",
    },
    light: {
      "chart-1": "oklch(0.609 0.126 221.723)",
      "chart-2": "oklch(0.488 0.243 264.376)",
      "chart-3": "oklch(0.6 0.118 184.704)",
      "chart-4": "oklch(0.511 0.262 276.966)",
      "chart-5": "oklch(0.715 0.143 215.221)",
    },
  },
  editorial: {
    id: "editorial",
    label: "Editorial",
    dark: {
      "chart-1": "oklch(0.768 0.128 45.2)",
      "chart-2": "oklch(0.725 0.105 225.4)",
      "chart-3": "oklch(0.785 0.12 88.6)",
      "chart-4": "oklch(0.698 0.118 14.8)",
      "chart-5": "oklch(0.732 0.088 158.2)",
    },
    light: {
      "chart-1": "oklch(0.562 0.156 38.4)",
      "chart-2": "oklch(0.478 0.115 232.6)",
      "chart-3": "oklch(0.642 0.138 82.1)",
      "chart-4": "oklch(0.524 0.148 16.2)",
      "chart-5": "oklch(0.515 0.105 162.4)",
    },
  },
  monochrome: {
    id: "monochrome",
    label: "Monochrome",
    dark: {
      "chart-1": "oklch(0.92 0.004 286.32)",
      "chart-2": "oklch(0.76 0.008 286.2)",
      "chart-3": "oklch(0.62 0.01 286.1)",
      "chart-4": "oklch(0.48 0.01 286.0)",
      "chart-5": "oklch(0.36 0.008 285.9)",
    },
    light: {
      "chart-1": "oklch(0.21 0.006 285.885)",
      "chart-2": "oklch(0.37 0.013 285.805)",
      "chart-3": "oklch(0.552 0.016 285.938)",
      "chart-4": "oklch(0.705 0.015 286.067)",
      "chart-5": "oklch(0.84 0.008 286.2)",
    },
  },
};

export const DESIGN_SYSTEM_PRESETS: Readonly<Record<string, DesignSystemPreset>> = {
  default: {
    id: "default",
    label: "Default",
    defaultFont: "default",
    defaultCorners: 8,
    dark: {
      positive: "oklch(0.765 0.177 163.223)",
      negative: "oklch(0.704 0.191 22.216)",
    },
    light: {
      positive: "oklch(0.596 0.145 163.225)",
      negative: "oklch(0.577 0.245 27.325)",
    },
  },
  editorial: {
    id: "editorial",
    label: "Editorial",
    defaultFont: "editorial",
    defaultCorners: 4,
    dark: {
      positive: "oklch(0.742 0.142 156.4)",
      negative: "oklch(0.698 0.165 20.5)",
    },
    light: {
      positive: "oklch(0.527 0.135 156.4)",
      negative: "oklch(0.548 0.196 22.4)",
    },
  },
  technical: {
    id: "technical",
    label: "Technical",
    defaultFont: "mono",
    defaultCorners: 4,
    dark: {
      positive: "oklch(0.792 0.182 151.711)",
      negative: "oklch(0.712 0.194 13.428)",
    },
    light: {
      positive: "oklch(0.55 0.165 151.711)",
      negative: "oklch(0.586 0.235 17.585)",
    },
  },
  minimal: {
    id: "minimal",
    label: "Minimal",
    defaultFont: "sans",
    defaultCorners: 12,
    dark: {
      positive: "oklch(0.765 0.155 163.223)",
      negative: "oklch(0.704 0.17 22.216)",
    },
    light: {
      positive: "oklch(0.575 0.14 163.225)",
      negative: "oklch(0.565 0.215 27.325)",
    },
  },
  brutalist: {
    id: "brutalist",
    label: "Brutalist",
    defaultFont: "mono",
    defaultCorners: 0,
    dark: {
      positive: "oklch(0.841 0.21 142.495)",
      negative: "oklch(0.675 0.235 25.331)",
    },
    light: {
      positive: "oklch(0.527 0.19 142.495)",
      negative: "oklch(0.577 0.245 27.325)",
    },
  },
};

export const PAGE_COLOR_PRESETS: Readonly<Record<string, PageColorPreset>> = {
  default: {
    id: "default",
    label: "Default",
    dark: {
      bg: "oklch(0.141 0.005 285.823)",
      surface: "oklch(0.185 0.006 285.885)",
      border: "oklch(0.274 0.006 286.033)",
      text: "oklch(0.967 0.003 286.375)",
      muted: "oklch(0.705 0.015 286.067)",
    },
    light: {
      bg: "oklch(0.99 0.002 95.0)",
      surface: "oklch(0.965 0.004 95.0)",
      border: "oklch(0.895 0.008 95.0)",
      text: "oklch(0.195 0.008 285.885)",
      muted: "oklch(0.525 0.014 285.938)",
    },
  },
  warm: {
    id: "warm",
    label: "Warm Stone",
    dark: {
      bg: "oklch(0.155 0.008 55.0)",
      surface: "oklch(0.205 0.01 55.0)",
      border: "oklch(0.295 0.012 55.0)",
      text: "oklch(0.962 0.008 75.0)",
      muted: "oklch(0.71 0.018 65.0)",
    },
    light: {
      bg: "oklch(0.978 0.008 78.0)",
      surface: "oklch(0.948 0.011 75.0)",
      border: "oklch(0.875 0.015 72.0)",
      text: "oklch(0.215 0.014 55.0)",
      muted: "oklch(0.515 0.018 60.0)",
    },
  },
  obsidian: {
    id: "obsidian",
    label: "Obsidian",
    dark: {
      bg: "oklch(0.115 0.004 265.0)",
      surface: "oklch(0.16 0.006 265.0)",
      border: "oklch(0.25 0.008 265.0)",
      text: "oklch(0.975 0.002 265.0)",
      muted: "oklch(0.68 0.014 265.0)",
    },
    light: {
      bg: "oklch(0.985 0.002 265.0)",
      surface: "oklch(0.955 0.004 265.0)",
      border: "oklch(0.885 0.008 265.0)",
      text: "oklch(0.17 0.008 265.0)",
      muted: "oklch(0.5 0.015 265.0)",
    },
  },
  paper: {
    id: "paper",
    label: "Paper",
    dark: {
      bg: "oklch(0.168 0.006 85.0)",
      surface: "oklch(0.215 0.008 85.0)",
      border: "oklch(0.305 0.01 85.0)",
      text: "oklch(0.955 0.006 85.0)",
      muted: "oklch(0.7 0.014 85.0)",
    },
    light: {
      bg: "oklch(0.992 0.006 90.0)",
      surface: "oklch(0.968 0.009 88.0)",
      border: "oklch(0.892 0.012 86.0)",
      text: "oklch(0.205 0.01 80.0)",
      muted: "oklch(0.52 0.014 82.0)",
    },
  },
  slate: {
    id: "slate",
    label: "Slate",
    dark: {
      bg: "oklch(0.155 0.016 258.0)",
      surface: "oklch(0.205 0.02 258.0)",
      border: "oklch(0.305 0.022 258.0)",
      text: "oklch(0.968 0.006 250.0)",
      muted: "oklch(0.704 0.022 256.0)",
    },
    light: {
      bg: "oklch(0.984 0.004 252.0)",
      surface: "oklch(0.956 0.008 254.0)",
      border: "oklch(0.882 0.014 256.0)",
      text: "oklch(0.208 0.026 260.0)",
      muted: "oklch(0.51 0.024 258.0)",
    },
  },
};

export const FONT_PRESETS: Readonly<Record<string, FontPreset>> = {
  default: {
    id: "default",
    label: "System Sans",
    sans: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  sans: {
    id: "sans",
    label: "Geometric Sans",
    sans: '"Plus Jakarta Sans", Inter, ui-sans-serif, system-ui, sans-serif',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  },
  editorial: {
    id: "editorial",
    label: "Editorial Serif",
    sans: '"Newsreader", Georgia, Cambria, "Times New Roman", Times, serif',
    mono: '"IBM Plex Mono", ui-monospace, SFMono-Regular, monospace',
  },
  serif: {
    id: "serif",
    label: "Classic Serif",
    sans: 'Georgia, Cambria, "Times New Roman", Times, serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  mono: {
    id: "mono",
    label: "Monospace",
    sans: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
};

const TEXT_SIZE_SCALES: Readonly<Record<TextSize, string>> = {
  sm: "0.875",
  md: "1",
  lg: "1.125",
};

const CSS_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,24}|(?:oklch|oklab|lch|lab|rgb|rgba|hsl|hsla)\([^()]{1,120}\))$/i;

function resolvePaletteColors(
  theme: ThemeSpec,
  appearance: ThemeAppearance,
): CustomPaletteColors {
  const fallbackPreset =
    CHART_PALETTES[DEFAULT_PALETTE_ID]![appearance];
  if (theme.palette === "custom" && theme.customPalette) {
    const custom = theme.customPalette[appearance];
    // Validate every custom color against the CSS color allowlist; styling
    // values that don't match (e.g. CSS injection attempts) fall back to
    // the default preset slot.
    const sanitized = {} as Record<string, string>;
    for (const key of ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const) {
      const candidate = custom?.[key];
      sanitized[key] =
        typeof candidate === "string" && CSS_COLOR_RE.test(candidate.trim())
          ? candidate.trim()
          : fallbackPreset[key];
    }
    return sanitized as CustomPaletteColors;
  }
  const preset =
    CHART_PALETTES[theme.palette] ?? CHART_PALETTES[DEFAULT_PALETTE_ID]!;
  return preset[appearance];
}

function resolvePageTokens(
  pageColor: string,
  appearance: ThemeAppearance,
): PageColorPreset["dark"] {
  const preset = PAGE_COLOR_PRESETS[pageColor];
  if (preset) return preset[appearance];
  const fallback = PAGE_COLOR_PRESETS.default![appearance];
  if (CSS_COLOR_RE.test(pageColor.trim())) {
    return { ...fallback, bg: pageColor.trim() };
  }
  return fallback;
}

export function resolveThemeVars(
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
  appearance: ThemeAppearance = "dark",
): Record<string, string> {
  const ds =
    DESIGN_SYSTEM_PRESETS[theme.designSystem] ?? DESIGN_SYSTEM_PRESETS.default!;
  const page = resolvePageTokens(theme.pageColor, appearance);
  const fontKey =
    theme.font === "default" && ds.defaultFont !== "default"
      ? ds.defaultFont
      : theme.font;
  const font = FONT_PRESETS[fontKey] ?? FONT_PRESETS.default!;
  const palette = resolvePaletteColors(theme, appearance);
  const corners = Number.isFinite(theme.corners)
    ? Math.max(0, Math.min(32, theme.corners))
    : ds.defaultCorners;
  const scale = TEXT_SIZE_SCALES[theme.textSize] ?? "1";
  const semantic = ds[appearance];

  return {
    "--art-bg": page.bg,
    "--art-surface": page.surface,
    "--art-border": page.border,
    "--art-text": page.text,
    "--art-fg": page.text,
    "--art-muted": page.muted,
    "--art-fg-muted": page.muted,
    "--art-font": font.sans,
    "--art-font-sans": font.sans,
    "--art-mono": font.mono,
    "--art-font-mono": font.mono,
    "--art-radius": `${corners}px`,
    "--art-scale": scale,
    "--art-accent": palette["chart-1"],
    "--art-chart-1": palette["chart-1"],
    "--art-chart-2": palette["chart-2"],
    "--art-chart-3": palette["chart-3"],
    "--art-chart-4": palette["chart-4"],
    "--art-chart-5": palette["chart-5"],
    "--art-positive": semantic.positive,
    "--art-negative": semantic.negative,
  };
}

function formatCssBlock(selector: string, vars: Readonly<Record<string, string>>): string {
  const lines = Object.entries(vars).map(([key, value]) => `  ${key}: ${value};`);
  return `${selector} {\n${lines.join("\n")}\n}`;
}

export function buildArtifactThemeCss(
  theme: ThemeSpec = DEFAULT_ARTIFACT_THEME,
): string {
  const darkVars = resolveThemeVars(theme, "dark");
  const lightVars = resolveThemeVars(theme, "light");
  return [
    formatCssBlock(":root", darkVars),
    formatCssBlock(':root[data-art-appearance="light"], .light, [data-theme="light"]', lightVars),
  ].join("\n\n");
}
