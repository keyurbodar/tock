# Builds a runnable gen.ts from t3code's own contextChipVariables (apps/web/src/themePalette.ts) and its standard theme
# colours, so the chip accents Tock applies are the ones t3code computes. Usage:
#   python3 context-chip-palette.py <t3code checkout> <out dir> && (cd <out dir> && bun add culori@4 && bun gen.ts)
# and paste the printed JSON into packages/client/src/contextChipPalette.ts.
import re, sys, os
T3, OUT = sys.argv[1], sys.argv[2]
pal = open(os.path.join(T3, "apps/web/src/themePalette.ts")).read()
shared = open(os.path.join(T3, "packages/shared/src/themePalettes.ts")).read()
acc = open(os.path.join(T3, "apps/web/src/lib/contextChipAccents.ts")).read()
def block(src, start, end_marker="\n}\n"):
    i = src.index(start)
    j = src.index(end_marker, i) + len(end_marker)
    return src[i:j]
# shared: roles, ThemeColors, the two standard palettes
roles = block(shared, "export const THEME_COLOR_ROLES", "] as const;\n")
light = block(shared, "export const T3_CODE_LIGHT_THEME_COLORS", "\n};\n")
dark = block(shared, "export const T3_CODE_DARK_THEME_COLORS", "\n};\n")
# palette: everything from getStandardThemeColors through applyContextChipVariables' predecessor
a = pal.index("export function getStandardThemeColors")
b = pal.index("function applyContextChipVariables")
core = pal[a:b]
# helpers defined later in the file that the core uses
extra = block(pal, "function themeContrastRatio")
core = core.replace("canonicalizeThemeDefinition", "_unused_canonicalize")
core = re.sub(r"m\(\s*msg\(\s*('[^']*'|\"[^\"]*\")[\s\S]*?\)\s*,?\s*\)", r"\1", core)
out = '''import "culori/css";
import { converter, parse } from "culori/fn";
type ThemeAppearance = "light" | "dark";
''' + roles + "\ntype ThemeColorRole = (typeof THEME_COLOR_ROLES)[number];\ntype ThemeColors = Readonly<Record<ThemeColorRole, string>>;\ntype ThemeDefinition = { colors: ThemeColors };\n" + light + "\n" + dark + "\n" + acc + "\n" + core + "\n" + extra + '''
const out = { light: contextChipVariables(getStandardPaintedThemeColors("light")), dark: contextChipVariables(getStandardPaintedThemeColors("dark")) };
console.log(JSON.stringify(out, null, 2));
'''
out = out.replace("export const CONTEXT_CHIP_ACCENTS", "const CONTEXT_CHIP_ACCENTS")
os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, "gen.ts"), "w").write(out)
print(len(out))
