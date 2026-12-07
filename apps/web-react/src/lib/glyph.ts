import { MAIN_THREAD_ID, type ChannelIcon, type ChannelTone } from "@tock/protocol"
import {
  Activity,
  BookOpen,
  Briefcase,
  Calendar,
  Code2,
  Compass,
  FileText,
  Flame,
  Folder,
  Globe,
  Hash,
  Heart,
  Home,
  Inbox,
  Layers,
  Lightbulb,
  MessageSquare,
  Music,
  Palette,
  Rocket,
  Sparkles,
  Star,
  Terminal,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react"

export const CHANNEL_TONE_CLASSES: Readonly<Record<ChannelTone | "clay", string>> = {
  clay: "text-channel-clay-ink",
  sky: "text-channel-cornflower-ink",
  rose: "text-channel-rose-ink",
  sage: "text-channel-cactus-ink",
  lilac: "text-channel-heather-ink",
  sand: "text-channel-jade-ink",
  ochre: "text-channel-ochre-ink",
  teal: "text-channel-mineral-ink",
  slate: "text-channel-plum-ink",
  plum: "text-channel-clover-ink",
}

const ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  chat: MessageSquare,
  hash: Hash,
  code: Code2,
  terminal: Terminal,
  sparkle: Sparkles,
  sparkles: Sparkles,
  star: Star,
  rocket: Rocket,
  flame: Flame,
  zap: Zap,
  bolt: Zap,
  heart: Heart,
  home: Home,
  inbox: Inbox,
  folder: Folder,
  file: FileText,
  book: BookOpen,
  briefcase: Briefcase,
  calendar: Calendar,
  compass: Compass,
  globe: Globe,
  lightbulb: Lightbulb,
  music: Music,
  palette: Palette,
  wrench: Wrench,
  activity: Activity,
  layers: Layers,
}

export function channelIconComponent(icon: ChannelIcon | string | null | undefined, id?: string): LucideIcon {
  if (id === MAIN_THREAD_ID) return Layers
  if (icon && ICON_MAP[icon]) return ICON_MAP[icon]!
  return Hash
}

export function channelToneClass(tone: ChannelTone | null | undefined, id?: string): string {
  if (id === MAIN_THREAD_ID) return CHANNEL_TONE_CLASSES.clay
  return tone && CHANNEL_TONE_CLASSES[tone] ? CHANNEL_TONE_CLASSES[tone] : CHANNEL_TONE_CLASSES.clay
}

export function channelToneName(tone: ChannelTone | null | undefined, id?: string): ChannelTone | "clay" {
  if (id === MAIN_THREAD_ID) return "clay"
  return tone ?? "clay"
}
