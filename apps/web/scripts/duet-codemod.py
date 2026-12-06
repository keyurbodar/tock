"""
One-shot codemod: move apps/web/src from Tock's old token names onto Duet's (the vocabulary tokens.css now exposes).
Classes are rewritten by prefix (bg-, text-, border-, ring-…), CSS var() references onto --cds-* tokens, and the type,
radius, shadow and motion scales onto Duet's names. Run from apps/web: python3 scripts/duet-codemod.py src
"""
import pathlib
import re
import sys

BG = {
    "accent": "fill-accent", "accent-fg": "fill-primary", "accent-hover": "fill-accent-hover", "accent-tint": "accent",
    "accent-wash": "accent-layer", "avatar": "fill-warning", "border": "line", "border-strong": "line-strong",
    "brand": "fill-brand", "brand-hover": "fill-brand-hover", "bubble-human": "bubble", "bubble-human-hover": "bubble",
    "card": "fill-card", "code-block": "code", "composer": "surface-popover", "control": "fill-control",
    "control-hover": "fill-fill-control-hover".replace("fill-fill", "fill"), "danger": "danger", "danger-emphasis": "fill-danger",
    "danger-emphasis-hover": "fill-danger-hover", "danger-solid": "fill-danger", "danger-tint": "tint-red", "fg": "ink",
    "fg-faint": "ink-muted", "fg-muted": "ink-secondary", "field": "fill-field", "hue-blue-solid": "tint-blue",
    "hue-orange": "tint-orange", "hue-orange-solid": "tint-orange", "hue-purple-solid": "tint-violet",
    "hue-yellow-solid": "tint-yellow", "info-solid": "fill-accent", "overlay": "backdrop", "paper": "paper",
    "popover": "surface-popover", "primary": "fill-primary", "primary-hover": "fill-primary-hover", "scrim": "scrim",
    "scrim-control": "scrim-control", "scrim-control-hover": "scrim-control-hover", "scrim-veil": "scrim-veil",
    "scrim-wash": "scrim-wash", "on-scrim-wash": "on-scrim-wash", "sidebar": "page", "sidebar-row-active": "fill-ghost-selected",
    "sidebar-row-hover": "fill-ghost-hover", "sidebar-rule": "hairline", "success": "success", "success-tint": "tint-green",
    "surface": "page", "surface-hover": "fill-ghost-hover", "surface-pressed": "fill-secondary", "surface-raised": "surface-panel",
    "surface-selected": "fill-ghost-selected", "surface-sunken": "neutral", "surface-tint": "fill-card", "surface-veil": "backdrop",
    "switch-track": "switch-track", "task-done": "task-done", "warning": "warning", "warning-tint": "tint-yellow",
    "warning-tint-hover": "warning", "wash": "fill-ghost-hover", "wash-faint": "neutral", "wash-strong": "fill-secondary",
    "context-chip-accent-wash": "context-chip",
}
TEXT = {
    "accent": "accent", "accent-fg": "on-accent", "accent-ink": "accent", "avatar-fg": "on-warning", "bubble-human-fg": "primary",
    "control-fg": "primary", "danger": "danger", "danger-emphasis": "danger", "fg": "primary", "fg-faint": "muted",
    "fg-muted": "secondary", "fg-soft": "primary", "fg-strong": "primary", "fg-subtle": "secondary", "hue-blue": "tint-blue",
    "hue-orange": "tint-orange", "hue-purple": "tint-violet", "hue-yellow": "tint-yellow", "hue-red": "tint-red",
    "hue-green": "tint-green", "hue-teal": "tint-aqua", "info": "accent", "link": "accent", "on-scrim": "on-scrim",
    "on-scrim-muted": "on-scrim-muted", "primary-fg": "on-primary", "scrim": "scrim", "success": "success",
    "success-solid": "success", "warning": "warning", "warning-emphasis": "warning",
}
LINE = {
    "accent": "fill-accent", "accent-ink": "fill-accent", "border": "line", "border-faint": "hairline", "border-strong": "strong",
    "danger-solid": "fill-danger", "fg-faint": "stronger", "fg-muted": "stronger", "fg-subtle": "strong", "focus": "fill-accent",
    "hue-purple-solid": "tint-violet", "info-solid": "fill-accent", "on-scrim": "on-scrim", "sidebar-branch": "strong",
    "sidebar-rule": "hairline", "success-solid": "fill-success", "warning-solid": "fill-warning",
}
# Ink-coloured utilities (caret, decoration, fill, stroke, accent, placeholder, gradient stops) take a var directly.
VAR = {
    "fg": "--cds-text-primary", "fg-muted": "--cds-text-secondary", "fg-faint": "--cds-text-muted", "fg-strong": "--cds-text-primary",
    "fg-soft": "--cds-text-primary", "fg-subtle": "--cds-text-secondary", "surface": "--cds-page-bg",
    "surface-raised": "--cds-surface-panel", "surface-sunken": "--cds-surface-0", "surface-hover": "--cds-fill-ghost-hover",
    "surface-pressed": "--cds-fill-secondary", "surface-selected": "--cds-fill-ghost-selected", "border": "--cds-border-line",
    "border-strong": "--cds-border-strong", "accent": "--cds-fill-accent", "link": "--cds-text-accent",
    "popover": "--cds-surface-popover", "overlay": "--cds-backdrop", "scrim": "--cds-surface-0", "code-block": "--cds-bg-neutral",
    "control": "--cds-fill-control", "control-hover": "--cds-fill-control-hover", "danger": "--cds-text-danger",
    "danger-tint": "--cds-bg-tint-red", "danger-solid": "--cds-fill-danger", "warning-tint": "--cds-bg-tint-yellow",
    "focus": "--cds-fill-accent", "wash": "--cds-fill-ghost-hover", "wash-strong": "--cds-fill-secondary",
    "composer": "--cds-surface-popover", "selection-bg": "--cds-bg-accent", "selection-text": "--cds-text-primary",
    "scrollbar-thumb": "--cds-fill-secondary", "scrollbar-thumb-hover": "--cds-fill-secondary-hover",
    "scrollbar-thumb-active": "--cds-border-stronger", "scrollbar-track": "--cds-alpha-0", "find-match": "--cds-bg-highlight",
    "find-match-active": "--cds-fill-warning", "find-match-fg": "--cds-on-warning", "bubble-human-fg": "--cds-text-primary",
    "bubble-agent": "--cds-fill-control", "bubble-agent-fg": "--cds-text-primary", "on-scrim": "--cds-neutral-900",
    "hue-purple": "--cds-text-tint-violet", "hue-yellow": "--cds-text-tint-yellow", "hue-green": "--cds-text-tint-green",
    "hue-blue": "--cds-text-tint-blue", "hue-orange": "--cds-text-tint-orange", "hue-teal": "--cds-text-tint-aqua",
    "hue-red": "--cds-text-tint-red", "hue-yellow-solid": "--cds-bg-tint-yellow", "hue-orange-solid": "--cds-bg-tint-orange",
    "scrim-wash": "--background-color-scrim-wash", "scrim-veil": "--cds-backdrop", "on-scrim-wash": "--background-color-on-scrim-wash",
    "context-chip-accent-wash": "--background-color-context-chip",
}
VAR.update({"viz-%d" % i: "--cds-chart-categorical-%d" % i for i in range(1, 9)})
TEXT_SIZE = {"xs": "caption", "ui": "footnote", "sm": "body", "lg": "heading", "xl": "title", "2xl": "page-title", "3xl": "display", "nav": "body", "mark": "title"}
RADIUS = {"2": "xs", "4": "sm", "6": "md", "8": "lg", "10": "lg", "12": "xl", "14": "composer", "16": "2xl", "18": "bubble", "24": "3xl", "32": "4xl", "rounded": "full", "circle": "full"}
SHADOW = {"xs": "sm", "low": "sm", "medium": "md", "high": "lg", "inset": "card-ring", "composer-dark": "composer"}
SPEED = {"fast": "fast", "feedback": "snap", "base": "base", "sheet": "sheet", "slow": "slow", "stream": "sheet", "flourish": "slow"}
EASE = {"out-quint": "out", "in-out-quad": "in-out", "in-out-quart": "in-out", "snap": "snap", "overshoot": "overshoot", "fade": "fade"}
ANIMATE = {"shim": "skeleton", "dot": "typing-dot", "stream-in": "fade-in"}

END = r"(?=$|[\s\"'`/\]!):,;}>)])"
START = r"(?<![\w-])"


def sub_prefix(s, prefixes, table, fmt="{}"):
    names = "|".join(sorted(map(re.escape, table), key=len, reverse=True))
    pat = re.compile(START + r"(" + prefixes + r")-(" + names + r")" + END)
    return pat.sub(lambda m: m.group(1) + "-" + fmt.format(table[m.group(2)]), s)


def migrate(s, css):
    s = sub_prefix(s, r"bg", BG)
    s = sub_prefix(s, r"text", TEXT)
    s = sub_prefix(s, r"border(?:-[xytrblse])?|divide|ring|inset-ring|outline", LINE)
    inks = {k: v for k, v in VAR.items()}
    s = sub_prefix(s, r"caret|decoration|fill|stroke|accent|placeholder|from|via|to", inks, "({})")
    s = re.sub(START + r"shadow-composer" + END, "shadow-composer", s)
    s = re.sub(START + r"shadow-popover" + END, "shadow-popover", s)
    s = sub_prefix(s, r"shadow", SHADOW)
    s = sub_prefix(s, r"text", TEXT_SIZE)
    s = sub_prefix(s, r"rounded(?:-[a-z]{1,2})?", RADIUS)
    s = sub_prefix(s, r"animate", ANIMATE)
    s = sub_prefix(s, r"ease", EASE)
    # duration-(--speed-x), delay-(--delay-x)
    s = re.sub(r"duration-\(--speed-(\w+)\)", lambda m: "duration-" + SPEED[m.group(1)] if m.group(1) in SPEED else "duration-(--tock-dur-" + m.group(1) + ")", s)
    s = re.sub(r"--delay-(reveal|stagger)\b", r"--tock-delay-\1", s)
    s = re.sub(r"--scale-press\b", "--tock-scale-press", s)
    # Duet's spacing names: p-pad-md → p-md, gap-gap-xs → gap-xs.
    s = re.sub(START + r"((?:-?(?:p|px|py|ps|pe|pt|pb|m|mx|my|ms|me|mt|mb)))-pad-(xs|sm|md|lg|xl)" + END, r"\1-\2", s)
    s = re.sub(START + r"(gap(?:-[xy])?)-gap-(xs|sm|md|lg|xl)" + END, r"\1-\2", s)
    # var() references.
    s = re.sub(r"var\(--color-([\w-]+)", lambda m: "var(" + VAR.get(m.group(1), "--color-" + m.group(1)), s)
    s = re.sub(r"--speed-(\w+)", lambda m: "--cds-dur-" + SPEED[m.group(1)] if m.group(1) in SPEED else "--tock-dur-" + m.group(1), s)
    s = re.sub(r"--ease-(out-quint|snap|overshoot|fade)\b", lambda m: "--cds-ease-" + EASE[m.group(1)], s)
    s = re.sub(r"--ease-in-out-(?:quad|quart)\b", "--ease-in-out", s)
    s = re.sub(r"--text-(xs|ui|sm|lg|xl|2xl|3xl|nav)(--line-height|--letter-spacing)?\b", lambda m: "--text-" + TEXT_SIZE[m.group(1)] + (m.group(2) or ""), s)
    s = re.sub(r"--radius-(\d+|rounded|circle)\b", lambda m: "--radius-" + RADIUS.get(m.group(1), m.group(1)), s)
    s = re.sub(r"--shadow-(xs|low|medium|high|inset|composer-dark)\b", lambda m: "--shadow-" + SHADOW[m.group(1)], s)
    s = re.sub(r"--spacing-(pad|gap)-(xs|sm|md|lg|xl)\b", lambda m: "--cds-" + m.group(1) + "-" + m.group(2), s)
    s = re.sub(r"--spacing-control\b", "--cds-h-control", s)
    s = re.sub(r"--spacing-icon\b", "--cds-icon", s)
    s = re.sub(r"--font-weight-(\w+)", lambda m: "--font-weight-" + m.group(1), s)
    return s


root = pathlib.Path(sys.argv[1])
changed = 0
for path in sorted(root.rglob("*")):
    if path.suffix not in (".ts", ".tsx", ".css") or path.name in ("tokens.css", "icons.gen.ts"):
        continue
    old = path.read_text()
    new = migrate(old, path.suffix == ".css")
    if new != old:
        path.write_text(new)
        changed += 1
print("files changed:", changed)
