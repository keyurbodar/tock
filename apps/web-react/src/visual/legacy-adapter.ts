import {
  resolveBindable,
  type Bindable,
  type SurfaceDocument,
  type SurfaceNode,
  type SurfaceTone,
} from "@tock/protocol/surface"
import type { VisualElement, VisualSpec } from "@tock/protocol/visual"

export const MAX_DEPTH = 32

function resolveBindableArray<T>(
  value: Bindable<readonly T[]> | undefined,
  data: Readonly<Record<string, unknown>>,
): readonly T[] {
  const resolved: unknown = resolveBindable(value, data)
  return Array.isArray(resolved) ? (resolved as readonly T[]) : []
}

function fieldBindState(node: { readonly field?: unknown }): { $bindState: string } {
  const field =
    typeof node.field === "string" && node.field.length > 0 ? node.field : "/field"
  return { $bindState: field.startsWith("/") ? field : `/${field}` }
}

function mapTone(tone: SurfaceTone | undefined): "neutral" | "success" | "warning" | "danger" {
  if (tone === "good") return "success"
  if (tone === "warn") return "warning"
  if (tone === "bad") return "danger"
  return "neutral"
}

function mapDeltaTone(tone: SurfaceTone | undefined): "up" | "down" | "neutral" {
  if (tone === "good") return "up"
  if (tone === "bad") return "down"
  return "neutral"
}

/**
 * Converts any legacy stored `SurfaceDocument` (`layout: SurfaceNode[]`) into a first-class
 * `@tock/protocol/visual` `VisualSpec` so historical conversations render cleanly with zero crashes.
 */
export function surfaceToVisualSpec(surface: SurfaceDocument): VisualSpec {
  if (!surface || typeof surface !== "object") {
    return {
      root: "root",
      elements: {
        root: { type: "Card", props: {}, children: [] },
      },
      state: {},
    }
  }
  if (surface.visualSpec) return surface.visualSpec

  const elements: Record<string, VisualElement> = {}
  const data: Readonly<Record<string, unknown>> =
    surface.data && typeof surface.data === "object" && !Array.isArray(surface.data)
      ? surface.data
      : {}
  let counter = 0
  const nextKey = (prefix: string) => `${prefix}-${++counter}`

  const convertNode = (node: SurfaceNode, depth = 0): string | null => {
    if (!node || typeof node !== "object" || depth > MAX_DEPTH) return null
    switch (node.type) {
      case "Stats": {
        const items = resolveBindableArray(node.items, data)
        const k = nextKey("stats")
        elements[k] = {
          type: "StatGrid",
          props: {
            columns: items.length <= 2 ? 2 : items.length >= 4 ? 4 : 3,
            items: items.map((item) => ({
              label: item?.label ?? "",
              value: String(resolveBindable(item?.value, data) ?? "—"),
              delta: resolveBindable(item?.detail, data),
              deltaTone: mapDeltaTone(item?.tone),
              caption: item?.hint,
            })),
          },
          children: [],
        }
        return k
      }

      case "Chart": {
        const labels = resolveBindableArray(node.labels, data)
        const series = resolveBindableArray(node.series, data)
        const k = nextKey("chart")
        const variant = node.variant
        const firstValues: readonly number[] = Array.isArray(series[0]?.values)
          ? series[0]!.values
          : []

        if (variant === "pie" || variant === "donut") {
          const vals = firstValues
          elements[k] = {
            type: variant === "donut" ? "DonutChart" : "PieChart",
            props: {
              title: node.title,
              unit: node.unit,
              data: labels.map((label, i) => ({ label, value: vals[i] ?? 0 })),
            },
            children: [],
          }
          return k
        }
        if (variant === "radar") {
          elements[k] = {
            type: "RadarChart",
            props: {
              title: node.title,
              axes: [...labels],
              series: series.map((s) => ({
                name: s?.name,
                values: Array.isArray(s?.values) ? [...s.values] : [],
              })),
            },
            children: [],
          }
          return k
        }
        if (variant === "funnel") {
          const vals = firstValues
          elements[k] = {
            type: "FunnelChart",
            props: {
              title: node.title,
              unit: node.unit,
              data: labels.map((label, i) => ({ label, value: vals[i] ?? 0 })),
            },
            children: [],
          }
          return k
        }
        if (variant === "gauge") {
          elements[k] = {
            type: "Gauge",
            props: {
              title: node.title,
              label: labels[0],
              value: firstValues[0] ?? 0,
              unit: node.unit,
            },
            children: [],
          }
          return k
        }
        if (variant === "radial-bar") {
          const vals = firstValues
          elements[k] = {
            type: "RadialChart",
            props: {
              title: node.title,
              unit: node.unit,
              data: labels.map((label, i) => ({ label, value: vals[i] ?? 0 })),
            },
            children: [],
          }
          return k
        }
        if (variant === "scatter") {
          const vals = firstValues
          elements[k] = {
            type: "ScatterChart",
            props: {
              title: node.title,
              data: vals.map((y, i) => ({ x: i + 1, y, label: labels[i] })),
            },
            children: [],
          }
          return k
        }
        if (variant === "sparkline") {
          elements[k] = {
            type: "Sparkline",
            props: {
              data: firstValues.length > 0 ? [...firstValues] : [0, 0],
            },
            children: [],
          }
          return k
        }

        const rows = labels.map((label, idx) => {
          const row: Record<string, unknown> = { label }
          series.forEach((s, sIdx) => {
            const values: readonly number[] = Array.isArray(s?.values) ? s.values : []
            row[`s${sIdx}`] = values[idx] ?? 0
          })
          return row
        })
        const mappedSeries = series.map((s, sIdx) => ({ key: `s${sIdx}`, label: s?.name }))

        if (variant === "area" || variant === "stacked-area") {
          elements[k] = {
            type: "AreaChart",
            props: {
              title: node.title,
              unit: node.unit,
              data: rows,
              xKey: "label",
              series: mappedSeries,
              stacked: variant === "stacked-area",
            },
            children: [],
          }
          return k
        }
        if (variant === "line") {
          elements[k] = {
            type: "LineChart",
            props: {
              title: node.title,
              unit: node.unit,
              data: rows,
              xKey: "label",
              series: mappedSeries,
            },
            children: [],
          }
          return k
        }
        elements[k] = {
          type: "BarChart",
          props: {
            title: node.title,
            unit: node.unit,
            data: rows,
            xKey: "label",
            series: mappedSeries,
            orientation: variant === "horizontal-bar" ? "horizontal" : "vertical",
            stacked: variant === "stacked-bar",
          },
          children: [],
        }
        return k
      }

      case "Breakdown": {
        const items = resolveBindableArray(node.items, data)
        const k = nextKey("meter")
        elements[k] = {
          type: "Meter",
          props: {
            label: node.title ?? "Breakdown",
            unit: node.unit,
            segments: items.map((i) => ({ label: i?.label ?? "", value: i?.value ?? 0 })),
          },
          children: [],
        }
        return k
      }

      case "Table": {
        const rows = resolveBindableArray(node.rows, data)
        const k = nextKey("table")
        elements[k] = {
          type: "DataTable",
          props: {
            title: node.title,
            searchable: node.searchable,
            columns: (Array.isArray(node.columns) ? node.columns : []).map((c, idx) => ({
              key: `c${idx}`,
              label: c?.label ?? "",
              align: c?.align === "end" ? "right" : "left",
            })),
            rows: rows.map((r) => {
              const out: Record<string, unknown> = {}
              const cells = Array.isArray(r) ? r : []
              cells.forEach((cell, idx) => {
                out[`c${idx}`] =
                  typeof cell === "string" ? cell : ((cell as { readonly text?: unknown } | null)?.text ?? "")
              })
              return out
            }),
          },
          children: [],
        }
        return k
      }

      case "List": {
        const items = resolveBindableArray(node.items, data)
        const k = nextKey("kv")
        elements[k] = {
          type: "KeyValueList",
          props: {
            title: node.title,
            items: items.map((item) => ({
              label: item?.label ?? "",
              value: item?.value ?? item?.detail ?? item?.tag ?? "",
              tone: mapTone(item?.tone),
              href: item?.url,
            })),
          },
          children: [],
        }
        return k
      }

      case "Steps": {
        const items = resolveBindableArray(node.items, data)
        const k = nextKey("steps")
        elements[k] = {
          type: "StepPipeline",
          props: {
            steps: items.map((s) => ({
              label: s?.label ?? "",
              detail: s?.detail,
              status:
                s?.state === "active"
                  ? "running"
                  : s?.state === "done"
                    ? "completed"
                    : s?.state,
            })),
          },
          children: [],
        }
        return k
      }

      case "Progress": {
        const val = resolveBindable(node.value, data) ?? 0
        const detail = resolveBindable(node.detail, data)
        const state = resolveBindable(node.state, data)
        const k = nextKey("progress")
        elements[k] = {
          type: "ProgressBar",
          props: {
            label: node.label,
            value: typeof val === "number" ? val : 0,
            detail: typeof detail === "string" ? detail : undefined,
            tone: state === "done" ? "success" : state === "failed" ? "danger" : "accent",
          },
          children: [],
        }
        return k
      }

      case "Callout": {
        const k = nextKey("callout")
        elements[k] = {
          type: "Callout",
          props: {
            title: node.title,
            text: String(resolveBindable(node.text, data) ?? ""),
            tone:
              node.tone === "good"
                ? "success"
                : node.tone === "warn"
                  ? "warning"
                  : node.tone === "bad"
                    ? "danger"
                    : "info",
          },
          children: [],
        }
        return k
      }

      case "Code": {
        const k = nextKey("code")
        elements[k] = {
          type: "CodeSnippet",
          props: {
            language: node.language,
            code: String(resolveBindable(node.code, data) ?? ""),
          },
          children: [],
        }
        return k
      }

      case "Text": {
        const k = nextKey("text")
        elements[k] = {
          type: "Text",
          props: {
            text: String(resolveBindable(node.text, data) ?? ""),
            variant: node.role === "subtle" ? "muted" : node.role === "label" ? "caption" : "body",
          },
          children: [],
        }
        return k
      }

      case "Section": {
        const children = (Array.isArray(node.children) ? node.children : [])
          .map((child) => convertNode(child, depth + 1))
          .filter((x): x is string => x !== null)
        const k = nextKey("section")
        elements[k] = {
          type: "Stack",
          props: { direction: "vertical", gap: "sm" },
          children: node.title
            ? [
                (() => {
                  const hk = nextKey("hdr")
                  elements[hk] = { type: "SectionHeader", props: { title: node.title }, children: [] }
                  return hk
                })(),
                ...children,
              ]
            : children,
        }
        return k
      }

      case "Split": {
        const children = (Array.isArray(node.children) ? node.children : [])
          .map((child) => convertNode(child, depth + 1))
          .filter((x): x is string => x !== null)
        const k = nextKey("split")
        elements[k] = { type: "Split", props: { ratio: "50/50" }, children }
        return k
      }

      case "Tabs": {
        const tabItems = Array.isArray(node.items) ? node.items : []
        const panelKeys = tabItems.map((tab) => {
          const pk = nextKey("panel")
          const tabChildren: readonly SurfaceNode[] = Array.isArray(tab?.children)
            ? tab!.children
            : []
          elements[pk] = {
            type: "TabPanel",
            props: { tabId: tab?.id },
            children: tabChildren
              .map((child) => convertNode(child, depth + 1))
              .filter((x): x is string => x !== null),
          }
          return pk
        })
        const k = nextKey("tabs")
        elements[k] = {
          type: "Tabs",
          props: {
            tabs: tabItems.map((t) => ({ id: t?.id, label: t?.label, badge: t?.badge })),
          },
          children: panelKeys,
        }
        return k
      }

      case "Disclosure": {
        const k = nextKey("acc")
        elements[k] = {
          type: "Accordion",
          props: { title: node.title, subtitle: node.subtitle, defaultOpen: node.defaultOpen },
          children: (Array.isArray(node.children) ? node.children : [])
            .map((child) => convertNode(child, depth + 1))
            .filter((x): x is string => x !== null),
        }
        return k
      }

      case "Actions": {
        const btnItems = Array.isArray(node.items) ? node.items : []
        const btnKeys = btnItems.map((btn) => {
          const bk = nextKey("btn")
          const action = btn?.action
          const onPress =
            btn?.action?.kind === "say" && action?.kind === "say"
              ? { action: "send_message", params: { text: action.text } }
              : btn?.action?.kind === "copy" && action?.kind === "copy"
                ? { action: "copy", params: { text: action.text } }
                : btn?.action?.kind === "set" && action?.kind === "set"
                  ? { action: "set_state", params: { path: action.path, value: action.value } }
                  : undefined
          elements[bk] = {
            type: "Button",
            props: {
              label: btn?.label ?? "",
              variant: btn?.emphasis === "primary" ? "primary" : "secondary",
            },
            ...(onPress ? { on: { press: onPress } } : {}),
            children: [],
          }
          return bk
        })
        const k = nextKey("actions")
        elements[k] = { type: "ActionBar", props: {}, children: btnKeys }
        return k
      }

      case "Form": {
        const children = (Array.isArray(node.children) ? node.children : [])
          .map((child) => convertNode(child, depth + 1))
          .filter((x): x is string => x !== null)
        const k = nextKey("form")
        elements[k] = {
          type: "Stack",
          props: { direction: "vertical", gap: "sm" },
          children,
        }
        return k
      }

      case "TextField": {
        const k = nextKey("input")
        elements[k] = {
          type: "TextInput",
          props: {
            label: node.label,
            placeholder: node.placeholder,
            multiline: node.multiline,
            value: fieldBindState(node),
          },
          children: [],
        }
        return k
      }

      case "Toggle": {
        const k = nextKey("switch")
        elements[k] = {
          type: "Switch",
          props: {
            label: node.label,
            description: node.detail,
            checked: fieldBindState(node),
          },
          children: [],
        }
        return k
      }

      case "Slider": {
        const k = nextKey("slider")
        elements[k] = {
          type: "Slider",
          props: {
            label: node.label,
            min: node.min,
            max: node.max,
            step: node.step,
            unit: node.unit,
            value: fieldBindState(node),
          },
          children: [],
        }
        return k
      }

      case "Select":
      case "Choice": {
        const options = resolveBindableArray(node.options, data)
        const k = nextKey("select")
        elements[k] = {
          type: "Select",
          props: {
            label: node.label,
            options: options.map((o) => ({
              label: o?.label ?? "",
              value: o?.value ?? "",
              description: o?.detail,
            })),
            value: fieldBindState(node),
          },
          children: [],
        }
        return k
      }

      default:
        return null
    }
  }

  const layout = Array.isArray(surface.layout) ? surface.layout : []
  const topChildren = layout
    .map((node) => convertNode(node, 0))
    .filter((x): x is string => x !== null)
  elements.root = {
    type: "Card",
    props: {
      title: surface.title,
      badge: surface.status === "closed" ? "Closed" : undefined,
    },
    children: topChildren,
  }

  return {
    root: "root",
    elements,
    state: { ...data },
  }
}
