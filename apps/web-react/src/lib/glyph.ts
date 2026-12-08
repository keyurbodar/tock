import { isChannelIcon, MAIN_THREAD_ID, type ChannelIcon, type ChannelTone, type ThreadMeta } from "@tock/protocol"
import { DuetoIcon, type DuetoIconName, type DuetoTintName } from "duetoicons/react"
import { createElement, type ComponentType, type SVGProps } from "react"

export const DUET_COLOR = {
  sky: "cornflower",
  rose: "rose",
  sage: "cactus",
  lilac: "heather",
  sand: "jade",
  ochre: "ochre",
  teal: "mineral",
  slate: "plum",
  plum: "clover",
} as const satisfies Record<ChannelTone, string>
export type DuetColor = (typeof DUET_COLOR)[ChannelTone] | "clay"

const INK: Record<DuetColor, string> = {
  rose: "text-channel-rose-ink",
  clover: "text-channel-clover-ink",
  jade: "text-channel-jade-ink",
  clay: "text-channel-clay-ink",
  ochre: "text-channel-ochre-ink",
  cactus: "text-channel-cactus-ink",
  mineral: "text-channel-mineral-ink",
  plum: "text-channel-plum-ink",
  cornflower: "text-channel-cornflower-ink",
  heather: "text-channel-heather-ink",
}

export const CHANNEL_TONE_CLASSES: Readonly<Record<ChannelTone | "clay", string>> = {
  clay: INK.clay,
  sky: INK.cornflower,
  rose: INK.rose,
  sage: INK.cactus,
  lilac: INK.heather,
  sand: INK.jade,
  ochre: INK.ochre,
  teal: INK.mineral,
  slate: INK.plum,
  plum: INK.clover,
}

export const CHANNEL_DUETO_TINT: Readonly<Record<ChannelTone | "clay", DuetoTintName>> = {
  clay: "clay",
  sky: "cornflower",
  rose: "rose",
  sage: "matcha",
  lilac: "heather",
  sand: "terracotta",
  ochre: "amber",
  teal: "lagoon",
  slate: "slate",
  plum: "plum",
}

export const CHANNEL_PIN_TINT_VAR: Readonly<Record<ChannelTone | "clay", string>> = {
  clay: "var(--yk-tint-clay)",
  sky: "var(--yk-tint-cornflower)",
  rose: "var(--yk-tint-rose)",
  sage: "var(--yk-tint-matcha)",
  lilac: "var(--yk-tint-heather)",
  sand: "var(--yk-tint-terracotta)",
  ochre: "var(--yk-tint-amber)",
  teal: "var(--yk-tint-lagoon)",
  slate: "var(--yk-tint-cornflower)",
  plum: "var(--yk-tint-rose)",
}

export const inkOf = (color: DuetColor) => INK[color]

const DUETO_SLUG_MAP: Readonly<Record<ChannelIcon, DuetoIconName>> = {
  code: "duet-code-window",
  "calendar-check": "duet-calendar",
  "chart-line-up": "duet-trending-up",
  hash: "duet-hashtag",
  globe: "duet-globe",
  broom: "duet-broom",
  "currency-dollar": "duet-dollar-sign",
  "airplane-tilt": "duet-plane",
  palette: "duet-palette",
  sparkle: "duet-sparkle",
  "git-pull-request": "duet-pull-request",
  flask: "duet-flask",
  "note-pencil": "duet-edit",
  "cloud-rain": "duet-cloud",
  "calendar-blank": "duet-calendar",
  "magnifying-glass": "duet-search",
  bug: "duet-bug",
  "rocket-launch": "duet-rocket-launch",
  lightbulb: "duet-smart-bulb",
  "chat-circle": "duet-chat",
  "list-checks": "duet-checklist",
  "file-text": "duet-file-text",
  image: "duet-file-image",
  "pencil-simple": "duet-pen-tool",
  "check-circle": "duet-check-circle",
  lightning: "duet-bolt",
  "arrow-clockwise": "duet-refresh",
  play: "duet-play-circle",
  "map-trifold": "duet-map-folded",
  "suitcase-rolling": "duet-suitcase",
  "chart-bar": "duet-bar-chart-h",
  "envelope-simple": "duet-email",
  "lock-simple": "duet-lock",
  trash: "duet-trash-bin",
  wrench: "duet-wrench-spanner",
  question: "duet-help-circle",
  "book-open": "duet-book",
  "terminal-window": "duet-terminal",
  "shopping-cart": "duet-shopping-cart",
  heart: "duet-heart",
  star: "duet-star",
  clock: "duet-clock",
  users: "duet-people",
}

export type ChannelIconComponent = ComponentType<
  Omit<SVGProps<SVGSVGElement>, "ref" | "strokeWidth"> & {
    readonly size?: number | string
    readonly strokeWidth?: number
  }
>

const componentCache = new Map<string, ChannelIconComponent>()

function getDuetoComponent(slug: DuetoIconName, tint?: DuetoTintName): ChannelIconComponent {
  const key = `${slug}:${tint ?? "default"}`
  const cached = componentCache.get(key)
  if (cached) return cached
  const Comp: ChannelIconComponent = ({ size, className, ...rest }) =>
    createElement(DuetoIcon, {
      icon: slug,
      ...(tint ? { tint } : {}),
      theme: "dark",
      size: size ?? 18,
      className,
      ...rest,
    })
  Comp.displayName = `Dueto(${slug})`
  componentCache.set(key, Comp)
  return Comp
}

const FALLBACK_GLYPHS: readonly { readonly icon: ChannelIcon; readonly tone: ChannelTone }[] = [
  { icon: "code", tone: "sky" },
  { icon: "calendar-check", tone: "rose" },
  { icon: "chart-line-up", tone: "sage" },
  { icon: "hash", tone: "lilac" },
  { icon: "globe", tone: "sand" },
  { icon: "broom", tone: "ochre" },
  { icon: "currency-dollar", tone: "teal" },
  { icon: "airplane-tilt", tone: "slate" },
  { icon: "palette", tone: "plum" },
]

export interface ChannelGlyph {
  readonly icon: ChannelIcon
  readonly slug: DuetoIconName
  readonly duetoTint: DuetoTintName
  readonly pinTintVar: string
  readonly Icon: ChannelIconComponent
  readonly tone: ChannelTone | "clay"
  readonly hue: string
}

function buildGlyph(icon: ChannelIcon, tone: ChannelTone | null): ChannelGlyph {
  const resolvedTone: ChannelTone | "clay" = tone ?? "clay"
  const slug = DUETO_SLUG_MAP[icon]
  const duetoTint = CHANNEL_DUETO_TINT[resolvedTone]
  return {
    icon,
    slug,
    duetoTint,
    pinTintVar: CHANNEL_PIN_TINT_VAR[resolvedTone],
    Icon: getDuetoComponent(slug, duetoTint),
    tone: resolvedTone,
    hue: CHANNEL_TONE_CLASSES[resolvedTone],
  }
}

export function glyphFor(id: string): ChannelGlyph {
  const idx = [...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % FALLBACK_GLYPHS.length
  const picked = FALLBACK_GLYPHS[idx]!
  return buildGlyph(picked.icon, picked.tone)
}

export function glyphOf(session: {
  readonly id: string
  readonly meta?: Pick<ThreadMeta, "icon" | "tone"> | null
}): ChannelGlyph {
  if (session.id === MAIN_THREAD_ID) {
    return {
      icon: "hash",
      slug: "duet-layers",
      duetoTint: "rose",
      pinTintVar: "var(--yk-tint-rose)",
      Icon: getDuetoComponent("duet-layers", "rose"),
      tone: "clay",
      hue: INK.clay,
    }
  }
  if (session.meta?.icon && isChannelIcon(session.meta.icon)) {
    return buildGlyph(session.meta.icon, session.meta.tone ?? null)
  }
  return glyphFor(session.id)
}

export function channelIconComponent(
  icon: ChannelIcon | string | null | undefined,
  id?: string,
): ChannelIconComponent {
  if (id === MAIN_THREAD_ID) return getDuetoComponent("duet-layers", "rose")
  if (icon && isChannelIcon(icon)) return getDuetoComponent(DUETO_SLUG_MAP[icon])
  return id ? glyphFor(id).Icon : getDuetoComponent("duet-hashtag")
}

export function channelToneClass(tone: ChannelTone | null | undefined, id?: string): string {
  if (id === MAIN_THREAD_ID) return INK.clay
  if (tone) return CHANNEL_TONE_CLASSES[tone]
  return id ? glyphFor(id).hue : INK.clay
}

export function channelToneName(
  tone: ChannelTone | null | undefined,
  id?: string,
): ChannelTone | "clay" {
  if (id === MAIN_THREAD_ID) return "clay"
  if (tone) return tone
  return id ? glyphFor(id).tone : "clay"
}
