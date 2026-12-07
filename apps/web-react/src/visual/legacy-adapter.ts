import {
  resolveBindable,
  type SurfaceDocument,
  type SurfaceNode,
  type SurfaceTone,
} from "@tock/protocol/surface"
import type { VisualElement, VisualSpec } from "@tock/protocol/visual"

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
  if (surface.visualSpec) return surface.visualSpec

  const elements: Record<string, VisualElement> = {}
  const data = surface.data ?? {}
  let counter = 0
  const nextKey = (prefix: string) => `${prefix}-${++counter}`

  const convertNode = (node: SurfaceNode): string | null => {
    switch (node.type) {
      case "Stats": {
        const items = resolveBindable(node.items, data) ?? []
        const k = nextKey("stats")
        elements[k] = {
          type: "StatGrid",
          props: {
            columns: items.length <= 2 ? 2 : items.length >= 4 ? 4 : 3,
            items: items.map((item) => ({
              label: item.label,
              value: String(resolveBindable(item.value, data) ?? "—"),
              delta: resolveBindable(item.detail, data),
              deltaTone: mapDeltaTone(item.tone),
              caption: item.hint,
            })),
          },
          children: [],
        }
        return k
      }

      case "Chart": {
        const labels = resolveBindable(node.labels, data) ?? []
        const series = resolveBindable(node.series, data) ?? []
        const k = nextKey("chart")
        const variant = node.variant

        if (variant === "pie" || variant === "donut") {
          const vals = series[0]?.values ?? []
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
              series: series.map((s) => ({ name: s.name, values: [...s.values] })),
            },
            children: [],
          }
          return k
        }
        if (variant === "funnel") {
          const vals = series[0]?.values ?? []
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
              value: series[0]?.values[0] ?? 0,
              unit: node.unit,
            },
            children: [],
          }
          return k
        }
        if (variant === "radial-bar") {
          const vals = series[0]?.values ?? []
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
          const vals = series[0]?.values ?? []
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
              data: [...(series[0]?.values ?? [0, 0])],
            },
            children: [],
          }
          return k
        }

        const rows = labels.map((label, idx) => {
          const row: Record<string, unknown> = { label }
          series.forEach((s, sIdx) => {
            row[`s${sIdx}`] = s.values[idx] ?? 0
          })
          return row
        })
        const mappedSeries = series.map((s, sIdx) => ({ key: `s${sIdx}`, label: s.name }))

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
        const items = resolveBindable(node.items, data) ?? []
        const k = nextKey("meter")
        elements[k] = {
          type: "Meter",
          props: {
            label: node.title ?? "Breakdown",
            unit: node.unit,
            segments: items.map((i) => ({ label: i.label, value: i.value })),
          },
          children: [],
        }
        return k
      }

      case "Table": {
        const rows = resolveBindable(node.rows, data) ?? []
        const k = nextKey("table")
        elements[k] = {
          type: "DataTable",
          props: {
            title: node.title,
            searchable: node.searchable,
            columns: node.columns.map((c, idx) => ({
              key: `c${idx}`,
              label: c.label,
              align: c.align === "end" ? "right" : "left",
            })),
            rows: rows.map((r) => {
              const out: Record<string, unknown> = {}
              r.forEach((cell, idx) => {
                out[`c${idx}`] = typeof cell === "string" ? cell : cell.text
              })
              return out
            }),
          },
          children: [],
        }
        return k
      }

      case "List": {
        const items = resolveBindable(node.items, data) ?? []
        const k = nextKey("kv")
        elements[k] = {
          type: "KeyValueList",
          props: {
            title: node.title,
            items: items.map((item) => ({
              label: item.label,
              value: item.value ?? item.detail ?? item.tag ?? "",
              tone: mapTone(item.tone),
              href: item.url,
            })),
          },
          children: [],
        }
        return k
      }

      case "Steps": {
        const items = resolveBindable(node.items, data) ?? []
        const k = nextKey("steps")
        elements[k] = {
          type: "StepPipeline",
          props: {
            steps: items.map((s) => ({
              label: s.label,
              detail: s.detail,
              status:
                s.state === "active"
                  ? "running"
                  : s.state === "done"
                    ? "completed"
                    : s.state,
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
        const children = node.children.map(convertNode).filter((x): x is string => x !== null)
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
        const children = node.children.map(convertNode).filter((x): x is string => x !== null)
        const k = nextKey("split")
        elements[k] = { type: "Split", props: { ratio: "50/50" }, children }
        return k
      }

      case "Tabs": {
        const panelKeys = node.items.map((tab) => {
          const pk = nextKey("panel")
          elements[pk] = {
            type: "TabPanel",
            props: { tabId: tab.id },
            children: tab.children.map(convertNode).filter((x): x is string => x !== null),
          }
          return pk
        })
        const k = nextKey("tabs")
        elements[k] = {
          type: "Tabs",
          props: {
            tabs: node.items.map((t) => ({ id: t.id, label: t.label, badge: t.badge })),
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
          children: node.children.map(convertNode).filter((x): x is string => x !== null),
        }
        return k
      }

      case "Actions": {
        const btnKeys = node.items.map((btn) => {
          const bk = nextKey("btn")
          const onPress =
            btn.action.kind === "say"
              ? { action: "send_message", params: { text: btn.action.text } }
              : btn.action.kind === "copy"
                ? { action: "copy", params: { text: btn.action.text } }
                : btn.action.kind === "set"
                  ? { action: "set_state", params: { path: btn.action.path, value: btn.action.value } }
                  : undefined
          elements[bk] = {
            type: "Button",
            props: {
              label: btn.label,
              variant: btn.emphasis === "primary" ? "primary" : "secondary",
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
        const children = node.children.map(convertNode).filter((x): x is string => x !== null)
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
            value: { $bindState: node.field.startsWith("/") ? node.field : `/${node.field}` },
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
            checked: { $bindState: node.field.startsWith("/") ? node.field : `/${node.field}` },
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
            value: { $bindState: node.field.startsWith("/") ? node.field : `/${node.field}` },
          },
          children: [],
        }
        return k
      }

      case "Select":
      case "Choice": {
        const options = resolveBindable(node.options, data) ?? []
        const k = nextKey("select")
        elements[k] = {
          type: "Select",
          props: {
            label: node.label,
            options: options.map((o) => ({ label: o.label, value: o.value, description: o.detail })),
            value: { $bindState: node.field.startsWith("/") ? node.field : `/${node.field}` },
          },
          children: [],
        }
        return k
      }

      default:
        return null
    }
  }

  const topChildren = surface.layout.map(convertNode).filter((x): x is string => x !== null)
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
