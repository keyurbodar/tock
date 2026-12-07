import { isChannelIcon, MAIN_THREAD_ID, type ChannelIcon, type ChannelTone, type ThreadMeta } from "@tock/protocol"
import {
  BookOpen,
  Brush,
  Bug,
  Calendar,
  CalendarCheck,
  ChartBar,
  CheckCircle2,
  Clock,
  CloudRain,
  Code2,
  DollarSign,
  FileText,
  FlaskConical,
  GitPullRequest,
  Globe,
  Hash,
  Heart,
  HelpCircle,
  Image,
  Layers,
  Lightbulb,
  ListChecks,
  Lock,
  Luggage,
  Mail,
  Map as MapIcon,
  MessageCircle,
  Palette,
  Pencil,
  Plane,
  Play,
  RefreshCw,
  Rocket,
  Search,
  ShoppingCart,
  Sparkles,
  SquarePen,
  Star,
  Terminal,
  Trash2,
  TrendingUp,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react"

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

export const inkOf = (color: DuetColor) => INK[color]

const ICON_MAP: Readonly<Record<ChannelIcon, LucideIcon>> = {
  code: Code2,
  "calendar-check": CalendarCheck,
  "chart-line-up": TrendingUp,
  hash: Hash,
  globe: Globe,
  broom: Brush,
  "currency-dollar": DollarSign,
  "airplane-tilt": Plane,
  palette: Palette,
  sparkle: Sparkles,
  "git-pull-request": GitPullRequest,
  flask: FlaskConical,
  "note-pencil": SquarePen,
  "cloud-rain": CloudRain,
  "calendar-blank": Calendar,
  "magnifying-glass": Search,
  bug: Bug,
  "rocket-launch": Rocket,
  lightbulb: Lightbulb,
  "chat-circle": MessageCircle,
  "list-checks": ListChecks,
  "file-text": FileText,
  image: Image,
  "pencil-simple": Pencil,
  "check-circle": CheckCircle2,
  lightning: Zap,
  "arrow-clockwise": RefreshCw,
  play: Play,
  "map-trifold": MapIcon,
  "suitcase-rolling": Luggage,
  "chart-bar": ChartBar,
  "envelope-simple": Mail,
  "lock-simple": Lock,
  trash: Trash2,
  wrench: Wrench,
  question: HelpCircle,
  "book-open": BookOpen,
  "terminal-window": Terminal,
  "shopping-cart": ShoppingCart,
  heart: Heart,
  star: Star,
  clock: Clock,
  users: Users,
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
  readonly Icon: LucideIcon
  readonly tone: ChannelTone | "clay"
  readonly hue: string
}

function buildGlyph(icon: ChannelIcon, tone: ChannelTone | null): ChannelGlyph {
  const resolvedTone: ChannelTone | "clay" = tone ?? "clay"
  return {
    icon,
    Icon: ICON_MAP[icon],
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
      Icon: Layers,
      tone: "clay",
      hue: INK.clay,
    }
  }
  if (session.meta?.icon && isChannelIcon(session.meta.icon)) {
    return buildGlyph(session.meta.icon, session.meta.tone ?? null)
  }
  return glyphFor(session.id)
}

export function channelIconComponent(icon: ChannelIcon | string | null | undefined, id?: string): LucideIcon {
  if (id === MAIN_THREAD_ID) return Layers
  if (icon && isChannelIcon(icon)) return ICON_MAP[icon]
  return id ? glyphFor(id).Icon : Hash
}

export function channelToneClass(tone: ChannelTone | null | undefined, id?: string): string {
  if (id === MAIN_THREAD_ID) return INK.clay
  if (tone) return CHANNEL_TONE_CLASSES[tone]
  return id ? glyphFor(id).hue : INK.clay
}

export function channelToneName(tone: ChannelTone | null | undefined, id?: string): ChannelTone | "clay" {
  if (id === MAIN_THREAD_ID) return "clay"
  if (tone) return tone
  return id ? glyphFor(id).tone : "clay"
}
