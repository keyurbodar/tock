/** Every icon the client can draw as a channel glyph (the vendored Kiko icons); the namer picks from these only. */
export const CHANNEL_ICONS = [
  "code", "calendar-check", "chart-line-up", "hash", "globe", "broom", "currency-dollar", "airplane-tilt", "palette",
  "sparkle", "git-pull-request", "flask", "note-pencil", "cloud-rain", "calendar-blank", "magnifying-glass", "bug",
  "rocket-launch", "lightbulb", "chat-circle", "list-checks", "file-text", "image", "pencil-simple", "check-circle",
  "lightning", "arrow-clockwise", "play", "map-trifold", "suitcase-rolling", "chart-bar", "envelope-simple", "lock-simple",
  "trash", "wrench", "question", "book-open", "terminal-window", "shopping-cart", "heart", "star", "clock", "users",
  "megaphone", "brain",
] as const

/** The Kiko palette a channel glyph is tinted with. */
export const CHANNEL_TONES = ["sky", "rose", "sage", "lilac", "sand", "ochre", "teal", "slate", "plum"] as const

export const isChannelIcon = (value: unknown): value is (typeof CHANNEL_ICONS)[number] => typeof value === "string" && (CHANNEL_ICONS as readonly string[]).includes(value)
export const isChannelTone = (value: unknown): value is (typeof CHANNEL_TONES)[number] => typeof value === "string" && (CHANNEL_TONES as readonly string[]).includes(value)
