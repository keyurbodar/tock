import type { DuetName } from "~/components/ui/icon"
import { isChannelIcon, type ChannelTone, type ThreadMeta } from "@tock/protocol"

/** Each Tock tone's text hue class. */
const HUE: Record<ChannelTone, string> = {
  sky: "text-hue-blue",
  rose: "text-hue-red",
  sage: "text-hue-green",
  lilac: "text-hue-purple",
  sand: "text-hue-orange",
  ochre: "text-hue-yellow",
  teal: "text-hue-teal",
  slate: "text-fg-muted",
  plum: "text-hue-purple-solid",
}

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

const withHue = (glyph: { icon: DuetName; tone: ChannelTone }) => ({ icon: glyph.icon, tone: glyph.tone as string, hue: HUE[glyph.tone] })

/** A channel's icon, its text hue class, and the matching Tock palette key for its animated duet icon: a hash of the id, only as a placeholder. */
export const glyphFor = (id: string) => withHue(glyphs[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % glyphs.length]!)

/** The glyph the server picked for this chat (icon and tone from the shared catalog), or the placeholder until it arrives. */
export const glyphOf = (session: { readonly id: string; readonly meta?: Pick<ThreadMeta, "icon" | "tone"> }) =>
  session.meta?.icon && session.meta.tone && isChannelIcon(session.meta.icon) ? withHue({ icon: session.meta.icon as DuetName, tone: session.meta.tone }) : glyphFor(session.id)
