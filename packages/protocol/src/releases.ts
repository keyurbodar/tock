export interface ReleaseHighlight {
  readonly title: string
  readonly detail: string
  readonly icon: "sparkles" | "flash" | "tick"
}

export interface ReleaseNote {
  readonly version: string
  readonly releasedAt: string
  readonly headline: string
  readonly summary: string
  readonly unwrappedTitle: string
  readonly highlights: readonly ReleaseHighlight[]
}

/**
 * Single source of truth for Kiko / Yuki release notes.
 * Read by the sidebar Release Peek (Option 1 + Option 4), the control plane,
 * and Yuki's runtime context so Yuki always knows what changed in the current release.
 */
export const RELEASE_CHANGELOG: readonly ReleaseNote[] = [
  {
    version: "0.2.0",
    releasedAt: "2026-12-10",
    headline: "Lighter with Dusk, faster routines",
    summary: "Plus direct pi-ai provider sync and 1-click Cloudflare updates.",
    unwrappedTitle: "Three things for you",
    highlights: [
      {
        title: "Lighter with Dusk",
        detail: "Calm pure-grey canvas, Telegram bubbles, smooth composer",
        icon: "sparkles",
      },
      {
        title: "Direct pi-ai sync",
        detail: "OAuth, BYOK, and live key validation in Settings",
        icon: "flash",
      },
      {
        title: "Zero-surprise updates",
        detail: "1-click Cloudflare Worker upgrades without losing state",
        icon: "tick",
      },
    ],
  },
]

export const CURRENT_RELEASE: ReleaseNote = RELEASE_CHANGELOG[0]!

/** Compact plain-text summary injected into Yuki's context when asked "What's new". */
export function formatReleaseSummaryForAgent(release: ReleaseNote = CURRENT_RELEASE): string {
  const bullets = release.highlights.map((h) => `- ${h.title}: ${h.detail}`).join("\n")
  return `Yuki v${release.version} (${release.releasedAt}) — ${release.headline}\n${bullets}`
}
