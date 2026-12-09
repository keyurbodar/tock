import type { VisualSpec } from "../visual/patch"

export type SurfaceTone = "neutral" | "good" | "warn" | "bad"

export type ChartVariant =
  | "bar"
  | "stacked-bar"
  | "horizontal-bar"
  | "line"
  | "area"
  | "stacked-area"
  | "pie"
  | "donut"
  | "radial-bar"
  | "radar"
  | "scatter"
  | "funnel"
  | "gauge"
  | "treemap"
  | "sparkline"

export type SketchFillStyle = "hachure" | "solid" | "zigzag" | "cross-hatch" | "dots" | "dashed" | "zigzag-line"

/** Palette index (0..7) or #rrggbb hex color (auto-contrast-guarded against the live surface). */
export type SketchColor = number | string

interface SketchStyle {
  readonly stroke?: SketchColor
  readonly fill?: SketchColor
  readonly fillStyle?: SketchFillStyle
  readonly strokeWidth?: number
  readonly roughness?: number
}

export type SketchElement =
  | (SketchStyle & { readonly kind: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly label?: string })
  | (SketchStyle & { readonly kind: "circle"; readonly x: number; readonly y: number; readonly d: number; readonly label?: string })
  | (SketchStyle & { readonly kind: "ellipse"; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly label?: string })
  | (SketchStyle & { readonly kind: "line"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly dashed?: boolean })
  | (SketchStyle & { readonly kind: "arrow"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly dashed?: boolean; readonly label?: string })
  | (SketchStyle & { readonly kind: "polygon"; readonly points: readonly (readonly [number, number])[]; readonly label?: string })
  | (SketchStyle & { readonly kind: "curve"; readonly points: readonly (readonly [number, number])[]; readonly closed?: boolean })
  | (SketchStyle & { readonly kind: "path"; readonly d: string })
  | {
      readonly kind: "text"
      readonly x: number
      readonly y: number
      readonly text: string
      readonly size?: number
      readonly align?: "start" | "middle" | "end"
      readonly weight?: "normal" | "medium" | "bold"
      readonly color?: SketchColor
    }

/** Either a named viz palette ("gruvbox", "rose-pine", "catppuccin", "vivid", "nord", "tokyo-night", "dracula") or an array of #rrggbb hex colors generated on demand by the agent. */
export type SurfacePalette = string | readonly string[]

export interface SurfaceBinding {
  readonly $bind: string
}

export type Bindable<T> = T | SurfaceBinding

export interface SurfaceCondition {
  readonly path: string
  readonly equals?: unknown
  readonly notEquals?: unknown
  readonly truthy?: boolean
}

export type SurfaceAction =
  | { readonly kind: "say"; readonly text: string }
  | { readonly kind: "event"; readonly event: string; readonly fields?: readonly string[]; readonly confirm?: string }
  | { readonly kind: "link"; readonly url: string }
  | { readonly kind: "set"; readonly path: string; readonly value: unknown }
  | { readonly kind: "toggle"; readonly path: string }
  | { readonly kind: "copy"; readonly text: string }

export type SurfaceEventAction = Extract<SurfaceAction, { readonly kind: "event" }>

export interface StatItem {
  readonly label: string
  readonly value: Bindable<string>
  readonly detail?: Bindable<string>
  readonly hint?: string
  readonly tone?: SurfaceTone
}

export interface ChartSeries {
  readonly name: string
  readonly values: readonly number[]
}

export interface BreakdownItem {
  readonly label: string
  readonly value: number
  readonly note?: string
  readonly field?: string
}

export interface ListItem {
  readonly label: string
  readonly value?: string
  readonly detail?: string
  readonly url?: string
  readonly tag?: string
  readonly tone?: SurfaceTone
  readonly image?: string
  readonly action?: SurfaceAction
}

export interface TabItem {
  readonly id: string
  readonly label: string
  readonly badge?: string
  readonly children: readonly SurfaceNode[]
}

export interface TableColumn {
  readonly label: string
  readonly align?: "start" | "end"
}

export type TableCell = string | { readonly text: string; readonly url?: string; readonly tone?: SurfaceTone }

export type StepState = "pending" | "active" | "done" | "failed" | "skipped"

export interface StepItem {
  readonly label: string
  readonly state: StepState
  readonly detail?: string
}

export interface ChoiceOption {
  readonly label: string
  readonly value: string
  readonly detail?: string
}

export interface ActionButton {
  readonly label: string
  readonly action: SurfaceAction
  readonly emphasis?: "primary" | "quiet"
}

interface NodeBase {
  readonly id: string
  readonly visibleWhen?: SurfaceCondition
}

export type SurfaceNode =
  | (NodeBase & { readonly type: "Stats"; readonly items: Bindable<readonly StatItem[]> })
  | (NodeBase & {
      readonly type: "Chart"
      readonly title?: string
      readonly variant: ChartVariant
      readonly labels: Bindable<readonly string[]>
      readonly series: Bindable<readonly ChartSeries[]>
      readonly unit?: string
      readonly palette?: Bindable<SurfacePalette>
    })
  | (NodeBase & {
      readonly type: "Breakdown"
      readonly title?: string
      readonly unit?: string
      readonly items: Bindable<readonly BreakdownItem[]>
      readonly palette?: Bindable<SurfacePalette>
    })
  | (NodeBase & {
      readonly type: "Diagram"
      readonly title?: string
      readonly source: Bindable<string>
      readonly palette?: Bindable<SurfacePalette>
      readonly handDrawn?: Bindable<boolean>
    })
  | (NodeBase & {
      readonly type: "Sketch"
      readonly title?: string
      readonly width?: number
      readonly height?: number
      readonly roughness?: number
      readonly bowing?: number
      readonly seed?: number
      readonly palette?: Bindable<SurfacePalette>
      readonly elements: Bindable<readonly SketchElement[]>
    })
  | (NodeBase & { readonly type: "List"; readonly title?: string; readonly searchable?: boolean; readonly items: Bindable<readonly ListItem[]> })
  | (NodeBase & {
      readonly type: "Table"
      readonly title?: string
      readonly searchable?: boolean
      readonly columns: readonly TableColumn[]
      readonly rows: Bindable<readonly (readonly TableCell[])[]>
    })
  | (NodeBase & { readonly type: "Steps"; readonly tick?: string; readonly items: Bindable<readonly StepItem[]> })
  | (NodeBase & {
      readonly type: "Progress"
      readonly label: string
      readonly value?: Bindable<number>
      readonly detail?: Bindable<string>
      readonly state?: Bindable<"active" | "done" | "failed">
    })
  | (NodeBase & { readonly type: "Callout"; readonly title?: string; readonly text: Bindable<string>; readonly tone: SurfaceTone })
  | (NodeBase & { readonly type: "Code"; readonly language?: string; readonly code: Bindable<string> })
  | (NodeBase & { readonly type: "Text"; readonly text: Bindable<string>; readonly role?: "body" | "subtle" | "label" })
  | (NodeBase & { readonly type: "Media"; readonly src: Bindable<string>; readonly alt: string; readonly caption?: string })
  | (NodeBase & { readonly type: "Section"; readonly title?: string; readonly children: readonly SurfaceNode[] })
  | (NodeBase & { readonly type: "Split"; readonly children: readonly [SurfaceNode, SurfaceNode] })
  | (NodeBase & { readonly type: "Tabs"; readonly field?: string; readonly items: readonly TabItem[] })
  | (NodeBase & {
      readonly type: "Disclosure"
      readonly title: string
      readonly subtitle?: string
      readonly defaultOpen?: boolean
      readonly children: readonly SurfaceNode[]
    })
  | (NodeBase & {
      readonly type: "Modal"
      readonly triggerLabel: string
      readonly title: string
      readonly description?: string
      readonly emphasis?: "primary" | "quiet"
      readonly children: readonly SurfaceNode[]
    })
  | (NodeBase & {
      readonly type: "Form"
      readonly title?: string
      readonly children: readonly SurfaceNode[]
      readonly submit: { readonly label: string; readonly action: SurfaceEventAction }
      readonly secondary?: { readonly label: string; readonly action: SurfaceAction }
    })
  | (NodeBase & {
      readonly type: "TextField"
      readonly label: string
      readonly field: string
      readonly placeholder?: string
      readonly inputKind?: "text" | "email" | "number" | "url"
      readonly multiline?: boolean
      readonly required?: boolean
      readonly max?: number
    })
  | (NodeBase & {
      readonly type: "Choice"
      readonly label: string
      readonly field: string
      readonly options: Bindable<readonly ChoiceOption[]>
      readonly multiple?: boolean
      readonly required?: boolean
    })
  | (NodeBase & {
      readonly type: "Select"
      readonly label: string
      readonly field: string
      readonly options: Bindable<readonly ChoiceOption[]>
      readonly placeholder?: string
      readonly required?: boolean
    })
  | (NodeBase & { readonly type: "Toggle"; readonly label: string; readonly field: string; readonly detail?: string })
  | (NodeBase & {
      readonly type: "Slider"
      readonly label: string
      readonly field: string
      readonly min: number
      readonly max: number
      readonly step?: number
      readonly unit?: string
    })
  | (NodeBase & { readonly type: "DateField"; readonly label: string; readonly field: string; readonly time?: boolean; readonly required?: boolean })
  | (NodeBase & { readonly type: "Actions"; readonly items: readonly ActionButton[] })

export type SurfaceNodeType = SurfaceNode["type"]

export interface SurfaceDataPatch {
  readonly path: string
  readonly value: unknown
}

export interface SurfaceDocument {
  readonly id: string
  readonly version: number
  readonly title?: string
  readonly palette?: SurfacePalette
  readonly layout: readonly SurfaceNode[]
  readonly data: Readonly<Record<string, unknown>>
  /** Present when backed by Kiko's OpenUI Lang visual catalog. */
  readonly openui?: string
  /** Historical JSON visual spec (read-only fallback for pre-OpenUI threads). */
  readonly visualSpec?: VisualSpec
  readonly status: "open" | "closed"
  readonly updatedAt: number
  /** True while the assistant is still streaming this surface's tool arguments. */
  readonly streaming?: boolean
  /** Trailing node type still streaming mid-token, rendered as a shaped skullet blueprint. */
  readonly pendingTail?: SurfaceNodeType
}

export interface SurfaceProblem {
  readonly path: string
  readonly message: string
}

export interface SurfaceValidationResult {
  readonly ok: boolean
  readonly layout: readonly SurfaceNode[]
  readonly data: Readonly<Record<string, unknown>>
  readonly problems: readonly SurfaceProblem[]
  readonly warnings: readonly string[]
}
