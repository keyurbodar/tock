import type { JSX } from "@solidjs/web"
import type { ElementNode, StateField } from "@tock/protocol/openui"
import type { SurfacePalette } from "@tock/protocol/surface"

export type OpenUITone = "neutral" | "good" | "warn" | "bad"

export interface OpenUIRenderContext {
  /** Root card palette (inherited by charts, diagrams, sketches unless overridden). */
  readonly palette: () => SurfacePalette | undefined
  /** True while the enclosing ```openui fence is still streaming. */
  readonly streaming: () => boolean
  /** True when rendering inside a unified Card container so children render flush without nested grey boxes. */
  readonly inCard: () => boolean
  /** Stable per-card persistence key (used for Steps checklist tick persistence). */
  readonly storageKey: () => string | null
  /** True while an @Run(mutation) request is in flight (prevents duplicate submissions). */
  readonly isMutationPending: () => boolean
  /** Reports local Steps checklist progress so Tock sees checked items on the user's next turn. */
  readonly reportStepsProgress: (stepsTitle: string, done: number, total: number) => void
  /** Reactive read/write helper for any reactive prop (`$var` or local fallback). */
  readonly resolveField: <T>(nodeId: string, propName: string, rawValue: unknown, fallback: T) => StateField<T>
  /** Executes @Set, @Reset, @Copy, @OpenUrl, @ToAssistant, or chained Action([...]) in 0ms. */
  readonly runAction: (rawAction: unknown, targetKey?: string) => void
  /** Sends a user message directly into the chat (used by FollowUpItem and @ToAssistant). */
  readonly onSend: (text: string) => void
  /** Target key that just completed a @Copy action (for inline check ack without toasts). */
  readonly copiedTarget: () => string | null
  /** Recursively renders any child ElementNode, array of nodes, or primitive. */
  readonly renderValue: (value: unknown) => JSX.Element
}

export { safeHref } from "~/lib/safe-href"

export function asString(raw: unknown, fallback = ""): string {
  if (typeof raw === "string") return raw
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw)
  if (typeof raw === "boolean") return String(raw)
  return fallback
}

export function asNumber(raw: unknown, fallback = 0): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw
  if (typeof raw === "string" && raw.trim() !== "") {
    const n = Number(raw)
    if (Number.isFinite(n)) return n
  }
  return fallback
}

export function asElements(raw: unknown, fallbackType = "Item"): readonly ElementNode[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry, idx): ElementNode[] => {
    if (typeof entry !== "object" || entry === null) return []
    const rec = entry as Record<string, unknown>
    if (rec.type === "element" && typeof rec.typeName === "string") return [entry as ElementNode]
    // Plain record produced by @Each/@Filter over raw data arrays — wrap as a synthetic ElementNode so display blocks never drop it.
    return [{ type: "element", typeName: fallbackType, componentId: `${fallbackType}.${idx}`, props: rec, partial: false }]
  })
}

export function normalizeTone(raw: unknown): OpenUITone {
  return raw === "good" || raw === "warn" || raw === "bad" ? raw : "neutral"
}

export function toneText(tone?: OpenUITone): string {
  if (tone === "good") return "text-success"
  if (tone === "warn") return "text-warning"
  if (tone === "bad") return "text-danger"
  return "text-primary"
}

export function toneChip(tone?: OpenUITone): string {
  if (tone === "good") return "bg-tint-green text-success"
  if (tone === "warn") return "bg-tint-yellow text-warning"
  if (tone === "bad") return "bg-tint-red text-danger"
  return "bg-fill-ghost-hover text-secondary"
}

export function toneSurface(tone?: OpenUITone): string {
  if (tone === "good") return "bg-tint-green text-success"
  if (tone === "warn") return "bg-tint-yellow text-warning"
  if (tone === "bad") return "bg-tint-red text-danger"
  return "bg-surface-panel text-primary"
}
