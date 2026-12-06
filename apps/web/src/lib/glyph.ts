import type { DuetName } from "~/components/ui/icon"
import { isChannelIcon, type ChannelTone, type ThreadMeta } from "@tock/protocol"

/** Tock's tones are Duet's ten channel colours under other names; clay is the colour of a channel with none. */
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

/** Each colour's icon ink, as a class (static strings, so Tailwind sees them). */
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
const HUE: Record<ChannelTone, string> = Object.fromEntries(Object.entries(DUET_COLOR).map(([tone, color]) => [tone, INK[color]])) as Record<ChannelTone, string>
export const inkOf = (color: DuetColor) => INK[color]

/** Placeholder glyphs while the server's namer has not answered yet. */
const glyphs: readonly { icon: DuetName; tone: ChannelTone }[] = [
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

const withHue = (glyph: { icon: DuetName; tone: ChannelTone | null }) => ({
  icon: glyph.icon,
  tone: (glyph.tone ?? "clay") as string,
  hue: glyph.tone ? HUE[glyph.tone] : INK.clay,
})

/** A channel's icon, its text hue class, and the matching Tock palette key for its animated duet icon: a hash of the id, only as a placeholder. */
export const glyphFor = (id: string) => withHue(glyphs[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % glyphs.length]!)

/** The glyph the server picked for this chat (icon and tone from the shared catalog), or the placeholder until it arrives. */
export const glyphOf = (session: { readonly id: string; readonly meta?: Pick<ThreadMeta, "icon" | "tone"> }) =>
  session.meta?.icon && isChannelIcon(session.meta.icon) ? withHue({ icon: session.meta.icon as DuetName, tone: session.meta.tone ?? null }) : glyphFor(session.id)
