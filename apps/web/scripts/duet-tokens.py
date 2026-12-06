"""
Generate apps/web/src/tokens.css from the Claude Duet extract: Duet's own CDS tokens (dark theme), named as Duet names
them (--cds-*), split into the three layers packages/lint/check.ts enforces.

    python3 apps/web/scripts/duet-tokens.py <extract>/tokens/live-cssom-tokens.json > apps/web/src/tokens.css

Primitives hold every literal: Duet's ramps, plus the alphas and in-between greys its semantic tokens write inline, each
lifted into a named ramp step. Semantic tokens keep Duet's var() structure. Tailwind's theme maps Duet's utility names
(bg-fill-ghost-hover, text-secondary, border-strong, p-sm, gap-xs, h-control, rounded-card, duration-snap, ease-out…)
onto them, so a class in Tock reads the same as the class in Duet.
"""
import collections
import json
import re
import sys

HUES = ["gray", "red", "orange", "yellow", "green", "aqua", "blue", "violet", "magenta"]
# The families Tock uses, and everything they reference.
SEED = re.compile(
    r"--cds-(surface|page-bg|alpha|bg-|text-|border|fill-|on-|role-|solid-|focus-|ring-|shadow-|dur-|ease-|radius|h-control|icon$|pad-|gap-|avatar-|font-|leading-|opacity-disabled|z-|message-bubble-|message-actions-|switch-|checkbox|scroll-fade-size|dialog-|chart-|wash-ink|clay|backdrop|black)"
)
SKIP = re.compile(r"git|editor|diff|-os-|wrap-style|link-color|icon-rotate|page-header|scroll-margin|font-grad|font-axis-wght$|-mix$")
# Tock's typefaces stand in for Anthropic's: Allo for anthropic-sans, Source Serif 4 for anthropic-serif.
FONTS = {
    "--cds-font-system": 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    "--cds-font-sans": '"Allo", var(--cds-font-system)',
    "--cds-font-sans-display": "var(--cds-font-sans)",
    "--cds-font-voice": '"Source Serif 4 Variable", "Source Serif 4", ui-serif, Georgia, "Times New Roman", serif',
    "--cds-font-mono": 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace',
    "--cds-font-mono-ui": "var(--cds-font-mono)",
}


def pick(decls):
    """The declaration Duet's dark theme uses for a name."""

    def score(t):
        s, c = t["selector"], t["context"]
        if c.startswith("@media (hover: hover)"):
            return -6
        if "prefers-contrast" in c or ('"light"' in s and "dark" not in s):
            return -5
        if '[data-mode="dark"] .cds-root:not(:is' in s:
            return 9
        if '[data-mode="dark"] .cds-root' in s:
            return 8
        if ".cds-dark-scope" in s:
            return 7
        if s in (".cds-root", "html.cds-root"):
            return 6
        if s.startswith(".cds-root:not(:is"):
            return 5
        if ":where(:root" in s:
            return 4
        if s in (":root", ":root, :host"):
            return 3
        return 1

    return max(decls, key=score)


def hexnorm(h):
    h = h.lower().lstrip("#")
    if len(h) in (3, 4):
        h = "".join(c * 2 for c in h)
    return h


def main(path):
    data = json.load(open(path))
    decls = collections.defaultdict(list)
    for t in data["tokens"]:
        if t["name"].startswith("--cds-"):
            decls[t["name"]].append(t)
    raw = {}
    for n, d in decls.items():
        t = pick(d)
        v, r = t["value"].strip(), (d[0].get("resolved") or "").strip()
        # A literal the live page resolved differently (a theme override the picker missed): trust the live value.
        raw[n] = r if re.fullmatch(r"#[0-9a-fA-F]{3,8}", v) and re.fullmatch(r"#[0-9a-fA-F]{3,8}", r) else v
    raw["--cds-rem-scale"] = "1"
    # Duet's page sets this on html.cds-root: the page is surface-1, not surface-0.
    raw["--cds-page-bg"] = "var(--cds-surface-1)"
    raw.update(FONTS)

    # Primitives: the ramps as Duet writes them.
    prims = {}
    ramp_hex = {}
    for hue in HUES:
        for n, v in raw.items():
            m = re.fullmatch(r"--cds-%s-(\d+)" % hue, n)
            if m and re.fullmatch(r"#[0-9a-fA-F]{3,8}", v):
                prims[n] = v
                ramp_hex.setdefault(hexnorm(v)[:6], n)
    prims["--cds-black-a100"] = "#000"
    ramp_hex["000000"] = "--cds-black-a100"
    # Duet's ten channel colours (its picker): the swatch, and the icon ink where it is not a tint token.
    for name, hexv in CHANNEL_SWATCH.items():
        prims["--cds-swatch-" + name] = hexv
        ramp_hex.setdefault(hexnorm(hexv), "--cds-swatch-" + name)
    for name, hexv in CHANNEL_INK.items():
        prims["--cds-swatch-%s-ink" % name] = hexv
    prims["--cds-swatch-clay-bubble"] = "#562412"
    prims["--cds-clay-500"] = raw["--cds-clay"]
    prims["--cds-clay-600"] = raw["--cds-clay-emphasized"]
    ramp_hex.setdefault(hexnorm(raw["--cds-clay"]), "--cds-clay-500")
    ramp_hex.setdefault(hexnorm(raw["--cds-clay-emphasized"]), "--cds-clay-600")

    def lum(h):
        r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b

    def place(base):
        """A colour Duet writes inline: the step it falls at on the nearest ramp, by lightness."""
        rgb = lambda h: [int(h[i:i + 2], 16) for i in (0, 2, 4)]
        ramps = [(n, hexnorm(v)[:6]) for n, v in prims.items() if re.fullmatch(r"--cds-(%s)-\d+" % "|".join(HUES), n)]
        if base[0:2] == base[2:4] == base[4:6]:
            hue = "gray"
        else:
            near = min((n for n in ramps if not n[0].startswith("--cds-gray")), key=lambda n: sum((a - b) ** 2 for a, b in zip(rgb(n[1]), rgb(base))))
            hue = near[0].split("-")[3]
        steps = sorted(((lum(h), int(n.rsplit("-", 1)[1])) for n, h in ramps if n.startswith("--cds-%s-" % hue)), reverse=True)
        level = lum(base)
        step = steps[0][1] if level >= steps[0][0] else steps[-1][1]
        for (l1, s1), (l2, s2) in zip(steps, steps[1:]):
            if l1 >= level >= l2:
                step = round(s1 + (s2 - s1) * (l1 - level) / max(1e-9, l1 - l2))
                break
        name = "--cds-%s-%d" % (hue, step)
        while name in prims and hexnorm(prims[name])[:6] != base:
            name += "5"
        return name

    def lift(hexv):
        """Name a literal: a ramp step, an in-between grey, or an alpha of white, black or a ramp step."""
        h = hexnorm(hexv)
        base, alpha = h[:6], h[6:]
        if not alpha or alpha == "ff":
            if base in ramp_hex:
                return ramp_hex[base]
            name = place(base)
            prims.setdefault(name, "#" + base)
            ramp_hex[base] = name
            return name
        pct = round(int(alpha, 16) / 255 * 100)
        owner = "--cds-white" if base == "ffffff" else "--cds-black" if base == "000000" else ramp_hex.get(base)
        if not owner:
            owner = lift("#" + base)
        name = "%s-a%d" % (owner, pct)
        prims.setdefault(name, "#" + h)
        return name

    def clean(value):
        value = re.sub(r"hsl\(from (var\([^()]*\)|#[0-9a-fA-F]+) h s l / ([\d.]+%)\)", r"color-mix(in srgb, \1 \2, transparent)", value)
        value = re.sub(r"#[0-9a-fA-F]{3,8}\b", lambda m: "var(%s)" % lift(m.group(0)), value)
        value = re.sub(r"var\(--cds-rem-scale,1\)", "var(--cds-rem-scale)", value)
        return value

    # Semantic: the seed families and everything they reach, in Duet's structure.
    keep, todo = {}, [n for n in raw if SEED.match(n) and not SKIP.search(n) and not re.fullmatch(r"--cds-(%s)-\d+" % "|".join(HUES), n)]
    while todo:
        n = todo.pop()
        if n in keep or n in prims or n not in raw:
            continue
        v = raw[n]
        if v in ("", "initial") or re.search(r"var\(--(?!cds-)", v) and n not in FONTS:
            continue
        keep[n] = v
        todo += re.findall(r"var\((--cds-[\w-]+)", v)
    keep.pop("--cds-clay", None)
    keep.pop("--cds-clay-emphasized", None)
    keep["--cds-clay"] = "var(--cds-clay-500)"
    keep["--cds-clay-emphasized"] = "var(--cds-clay-600)"
    sem = {n: clean(v) for n, v in sorted(keep.items())}
    sem["--cds-black"] = "var(--cds-black-a100)"
    sem.update(CHANNELS)
    # Make's item kinds: a deep chip behind the kind's tint ink (Duet writes bg-<hue>-820 for these).
    for hue in ("orange", "violet", "yellow", "blue"):
        sem["--cds-kind-%s" % hue] = "var(--cds-%s-820)" % hue
    # Tock's visible scrollbar thumb tokens (>= 3:1 contrast against page and surface-1).
    sem["--cds-scrollbar-thumb"] = "var(--cds-gray-500)"
    sem["--cds-scrollbar-thumb-hover"] = "var(--cds-gray-450)"
    sem["--cds-scrollbar-thumb-active"] = "var(--cds-gray-400)"
    # Drop any semantic token that names something missing, until none does.
    while True:
        gone = [n for n, v in sem.items() if any(r not in sem and r not in prims for r in re.findall(r"var\((--cds-[\w-]+)", v))]
        if not gone:
            break
        for n in gone:
            sem.pop(n)

    # A fine pointer (a mouse or trackpad) gets Duet's denser controls: 28px rows and buttons instead of 32px.
    fine = {}
    for n, d in decls.items():
        for t in d:
            if t["selector"] == ".cds-root" and t["context"].startswith("@media (hover: hover) and (pointer: fine)") and n in sem:
                fine[n] = clean(t["value"].strip())
    # Duet's density scopes: [data-size] on a control (or any box) restates the sizing tokens inside it; .cds-size-* is
    # the same scope as a class, for an element that takes classes but no attributes (buttonClass on a link).
    sizes, sizes_fine = collections.defaultdict(dict), collections.defaultdict(dict)
    for n, d in decls.items():
        for t in d:
            m = re.fullmatch(r'\.cds-root \[data-size="(\w+)"\]', t["selector"])
            if m and n in sem:
                (sizes_fine if t["context"].startswith("@media (hover: hover)") else sizes)[m.group(1)][n] = clean(t["value"].strip())
    order = lambda n: [(int(p) if p.isdigit() else p) for p in re.split(r"(\d+)", n)]
    out = [HEADER, "/* @layer primitives */", ":root {"]
    out += ["  %s: %s;" % (n, prims[n]) for n in sorted(prims, key=order)]
    out += ["}", "", "/* @layer semantic */", ":root {", "  color-scheme: dark;"]
    out += ["  %s: %s;" % (n, sem[n]) for n in sorted(sem, key=order)]
    out += ["}"]
    SIZE_ORDER = ["xxs", "xs", "sm", "base", "lg"]
    for size in SIZE_ORDER:
        out += [':is([data-size="%s"], .cds-size-%s) {' % (size, size)] + ["  %s: %s;" % (n, v) for n, v in sorted(sizes[size].items(), key=lambda x: order(x[0]))] + ["}"]
    out += ["@media (hover: hover) and (pointer: fine) {", "  :root {"]
    out += ["    %s: %s;" % (n, fine[n]) for n in sorted(fine, key=order)]
    out += ["  }"]
    for size in SIZE_ORDER:
        if sizes_fine[size]:
            out += ['  :is([data-size="%s"], .cds-size-%s) {' % (size, size)] + ["    %s: %s;" % (n, v) for n, v in sorted(sizes_fine[size].items(), key=lambda x: order(x[0]))] + ["  }"]
    out += ["}", ""]
    sys.stdout.write("\n".join(out) + THEME)
    missing = [n for n in re.findall(r"var\((--cds-[\w-]+)", THEME) if n not in sem and n not in prims]
    if missing:
        raise SystemExit("theme names tokens Duet does not have: " + ", ".join(sorted(set(missing))))


# Duet's picker colours (its JS: swatch, ink, and bubble per colour; dark mode).
CHANNEL_SWATCH = {"rose": "#c46686", "clover": "#ebcccc", "jade": "#ebc9b7", "clay": "#d97757", "ochre": "#f0ac54", "cactus": "#ced6bf", "mineral": "#629987", "plum": "#c5d3e0", "cornflower": "#6a9bcc", "heather": "#cbcadb"}
CHANNEL_INK = {"clover": "#f4b0b1", "jade": "#efb596", "plum": "#a5c9e9"}
_INK = {"rose": "var(--cds-text-tint-magenta)", "clover": "var(--cds-swatch-clover-ink)", "jade": "var(--cds-swatch-jade-ink)", "clay": "var(--cds-text-tint-orange)", "ochre": "var(--cds-text-tint-yellow)", "cactus": "var(--cds-text-tint-green)", "mineral": "var(--cds-text-tint-aqua)", "plum": "var(--cds-swatch-plum-ink)", "cornflower": "var(--cds-text-tint-blue)", "heather": "var(--cds-text-tint-violet)"}
_BUBBLE = {"rose": "magenta-750", "clover": "red-750", "jade": "orange-750", "clay": "swatch-clay-bubble", "ochre": "yellow-750", "cactus": "green-750", "mineral": "aqua-750", "plum": "blue-800", "cornflower": "blue-750", "heather": "violet-750"}
CHANNELS = {}
for _n in CHANNEL_SWATCH:
    CHANNELS["--cds-channel-" + _n] = "var(--cds-swatch-%s)" % _n
    CHANNELS["--cds-channel-%s-ink" % _n] = _INK[_n]
    CHANNELS["--cds-channel-%s-bubble" % _n] = "var(--cds-%s)" % _BUBBLE[_n]

HEADER = """/*
 * Tock's design tokens: Claude Duet's design system (CDS), generated from the Duet extract by scripts/duet-tokens.py.
 * Do not edit the primitives or semantic layers by hand; change the script and run it again. This is the only file that
 * may hold a literal colour, duration or easing; packages/lint/check.ts fails `bun run check` on one anywhere else.
 *
 *   1. Primitives   Duet's ramps (--cds-<hue>-<step>), clay, and the alphas and greys its semantic tokens write inline,
 *                   each lifted into a named step (--cds-white-a93, --cds-gray-835, --cds-blue-450-a12).
 *   2. Semantic     Duet's tokens as Duet names them: surfaces, text, borders, fills, roles, focus, shadows, sizing,
 *                   type and motion, in Duet's own var() structure.
 *   3. Component    Tailwind's theme, mapping Duet's utility names onto the semantic layer, and the few values only a
 *                   Tock component needs.
 *
 * Tock is dark only, like Duet's dark theme, so there is one set of values. Typefaces: Allo stands in for
 * anthropic-sans and Source Serif 4 for anthropic-serif.
 */

"""

THEME = open(__file__.replace("duet-tokens.py", "duet-theme.css")).read()

if __name__ == "__main__":
    main(sys.argv[1])
