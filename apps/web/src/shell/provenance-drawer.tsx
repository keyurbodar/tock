import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { ArtifactInspectMessage } from "@tock/artifact-runtime"
import type { ArtifactRecord, ArtifactRefreshPolicy } from "@tock/protocol"
import { Button, buttonClass, IconButton, Pressable } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { Menu, MenuContent, MenuItem, MenuItemLabel, MenuSeparator, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { cn } from "~/lib/utils"

interface SourceEntry {
  readonly id: string
  readonly name: string
  readonly kind: "source" | "formula"
  readonly subtitle: string
  readonly code?: string
  readonly description?: string
  readonly columns: readonly string[]
  readonly rows: readonly Record<string, unknown>[]
  readonly rawResult?: unknown
  readonly rowCount?: number
  readonly durationMs?: number
  readonly cached?: boolean
  readonly error?: string
}

const REFRESH_OPTIONS: readonly { readonly value: ArtifactRefreshPolicy; readonly label: string }[] = [
  { value: "on-visit", label: "On each visit" },
  { value: "5m", label: "After 5 minutes" },
  { value: "1h", label: "After an hour" },
  { value: "1d", label: "After a day" },
  { value: "1w", label: "After a week" },
  { value: "manual", label: "Manual only" },
]

const MAX_PREVIEW_ROWS = 8
const MAX_JSON_PREVIEW_CHARS = 1800

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeRows(value: unknown): {
  readonly columns: readonly string[]
  readonly rows: readonly Record<string, unknown>[]
  readonly rawResult: unknown
} {
  if (isRecord(value) && Array.isArray(value.rows)) {
    const rows = value.rows.filter(isRecord)
    const columns = Array.isArray(value.columns)
      ? value.columns.filter((c): c is string => typeof c === "string")
      : [...new Set(rows.flatMap((row) => Object.keys(row)))]
    return { columns, rows, rawResult: value }
  }
  if (Array.isArray(value) && value.length > 0 && value.every(isRecord)) {
    const columns = [...new Set(value.flatMap((row) => Object.keys(row)))]
    return { columns, rows: value, rawResult: value }
  }
  return { columns: [], rows: [], rawResult: value }
}

function formatPreviewJson(value: unknown): string {
  try {
    const text = JSON.stringify(value, null, 2) ?? String(value)
    return text.length > MAX_JSON_PREVIEW_CHARS ? `${text.slice(0, MAX_JSON_PREVIEW_CHARS)}\n…` : text
  } catch {
    return String(value)
  }
}

function extractEntries(artifact: ArtifactRecord | null): readonly SourceEntry[] {
  if (!artifact) return []
  const manifest = isRecord(artifact.manifest) ? artifact.manifest : {}
  const provenance = isRecord(artifact.provenance) ? artifact.provenance : {}
  const data = isRecord(manifest.data) ? manifest.data : {}
  const entries: SourceEntry[] = []
  const seen = new Set<string>()

  const lookupResult = (id: string) => {
    const prov = provenance[id]
    const raw = prov !== undefined ? prov : data[id]
    const table = normalizeRows(raw)
    const meta = isRecord(prov) ? prov : {}
    return {
      columns: table.columns,
      rows: table.rows,
      rawResult: table.rawResult,
      rowCount: typeof meta.rowCount === "number" ? meta.rowCount : table.rows.length > 0 ? table.rows.length : undefined,
      durationMs: typeof meta.durationMs === "number" ? meta.durationMs : undefined,
      cached: typeof meta.cached === "boolean" ? meta.cached : undefined,
      error: typeof meta.error === "string" ? meta.error : undefined,
    }
  }

  const rawSources = Array.isArray(manifest.sources) ? manifest.sources : []
  for (const raw of rawSources) {
    if (!isRecord(raw) || typeof raw.id !== "string") continue
    seen.add(raw.id)
    const sourceKind = typeof raw.kind === "string" ? raw.kind : "inline"
    const detail =
      typeof raw.url === "string"
        ? raw.url
        : typeof raw.path === "string"
          ? raw.path
          : typeof raw.server === "string" && typeof raw.tool === "string"
            ? `${raw.server}.${raw.tool}`
            : sourceKind
    entries.push({
      id: raw.id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name : raw.id,
      kind: "source",
      subtitle: `${sourceKind} · ${detail}`,
      code:
        typeof raw.url === "string"
          ? `GET ${raw.url}`
          : typeof raw.path === "string"
            ? `workspace:${raw.path}`
            : typeof raw.server === "string"
              ? `${raw.server}.${String(raw.tool ?? "")}(${raw.args ? JSON.stringify(raw.args) : ""})`
              : undefined,
      description: typeof raw.description === "string" ? raw.description : undefined,
      ...lookupResult(raw.id),
    })
  }

  const rawFormulas = Array.isArray(manifest.formulas) ? manifest.formulas : []
  for (const raw of rawFormulas) {
    if (!isRecord(raw) || typeof raw.id !== "string") continue
    seen.add(raw.id)
    const inputs = Array.isArray(raw.inputs) ? raw.inputs.filter((item): item is string => typeof item === "string") : []
    entries.push({
      id: raw.id,
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name : raw.id,
      kind: "formula",
      subtitle: inputs.length > 0 ? `Formula ← ${inputs.join(", ")}` : "Formula",
      code: typeof raw.code === "string" ? raw.code : undefined,
      description: typeof raw.description === "string" ? raw.description : undefined,
      ...lookupResult(raw.id),
    })
  }

  for (const key of Object.keys({ ...provenance, ...data })) {
    if (seen.has(key)) continue
    seen.add(key)
    const result = lookupResult(key)
    const prov = provenance[key]
    const meta = isRecord(prov) ? prov : {}
    entries.push({
      id: key,
      name: typeof meta.name === "string" && meta.name.trim() ? meta.name : key,
      kind: meta.kind === "formula" ? "formula" : "source",
      subtitle: meta.kind === "formula" ? "Formula" : "Dataset",
      ...result,
    })
  }

  return entries
}

function CopyCodeButton(props: { text: string }) {
  const { copied, copy } = createCopy({
    timeout: behavior.ackMs,
    onError: (err) => toast.error(err.message),
  })
  return (
    <IconButton
      size="icon-xs"
      variant="ghost-muted"
      label={copied() ? "Copied" : "Copy formula"}
      onClick={() => copy(props.text)}
    >
      <Icon name={copied() ? "check" : "copy"} class="size-3.5" />
    </IconButton>
  )
}

export interface ProvenanceDrawerProps {
  open: boolean
  onClose: () => void
  artifact: ArtifactRecord | null
  inspected: ArtifactInspectMessage | null
  onClearInspect?: () => void
  onSelectSource?: (sourceId: string) => void
  refreshPolicy: ArtifactRefreshPolicy
  onRefreshPolicyChange?: (policy: ArtifactRefreshPolicy) => void
  onRefreshNow?: () => void
  refreshing?: boolean
}

export function ProvenanceDrawer(props: ProvenanceDrawerProps) {
  const entries = createMemo(() => extractEntries(props.artifact))
  const [expandedId, setExpandedId] = createSignal<string | null>(null)

  createEffect(
    () => props.inspected?.source ?? null,
    (sourceId) => {
      if (sourceId) setExpandedId(sourceId)
    },
  )

  createEffect(
    () => [props.open, entries()] as const,
    ([isOpen, list]) => {
      if (!isOpen || expandedId() !== null) return
      const first = list[0]
      if (first) setExpandedId(first.id)
    },
  )

  const refreshLabel = () =>
    REFRESH_OPTIONS.find((opt) => opt.value === props.refreshPolicy)?.label ?? "On each visit"

  return (
    <Show when={props.open}>
      <section
        aria-label="Artifact sources and formulas"
        class="flex max-h-[46%] min-h-48 flex-none flex-col border-t border-line bg-surface-1"
      >
        <div class="flex h-9 flex-none items-center justify-between gap-2 border-b border-hairline px-3">
          <div class="flex min-w-0 items-center gap-2">
            <Icon name="layers" class="size-3.5 shrink-0 text-secondary" />
            <span class="text-footnote font-medium text-primary">Sources</span>
            <span class="rounded-full bg-neutral px-1.5 py-0.5 text-2xs font-control text-secondary tabular-nums">
              {entries().length}
            </span>
            <Show when={props.inspected}>
              {(hit) => (
                <span class="flex min-w-0 items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 text-2xs font-mono text-accent">
                  <span class="truncate">
                    {hit().source}[{hit().row}].{hit().col}
                  </span>
                  <Show when={props.onClearInspect}>
                    <Pressable
                      aria-label="Clear inspected cell"
                      onClick={() => props.onClearInspect?.()}
                      class="grid size-3.5 cursor-pointer place-items-center rounded-xs hover:bg-fill-ghost-hover"
                    >
                      <Icon name="x" class="size-2.5" />
                    </Pressable>
                  </Show>
                </span>
              )}
            </Show>
          </div>

          <div class="flex shrink-0 items-center gap-1">
            <Menu
              onAction={(value) => {
                if (value === "refresh-now") {
                  props.onRefreshNow?.()
                  return
                }
                const match = REFRESH_OPTIONS.find((opt) => opt.value === value)
                if (match) props.onRefreshPolicyChange?.(match.value)
              }}
            >
              <MenuTrigger
                aria-label="Load new data cadence"
                class={buttonClass("ghost-muted", "xs", "gap-1 text-caption")}
              >
                <Icon name="clock" class="size-3.5" />
                <span class="truncate">{refreshLabel()}</span>
                <Icon name="caret-down" class="size-3" />
              </MenuTrigger>
              <MenuContent side="top" align="end">
                <For each={REFRESH_OPTIONS}>
                  {(option) => (
                    <MenuItem value={option.value}>
                      <span class="grid size-4 place-items-center">
                        <Show when={props.refreshPolicy === option.value}>
                          <Icon name="check" class="size-3.5 text-accent" />
                        </Show>
                      </span>
                      <MenuItemLabel>{option.label}</MenuItemLabel>
                    </MenuItem>
                  )}
                </For>
                <Show when={props.onRefreshNow}>
                  <MenuSeparator />
                  <MenuItem value="refresh-now" disabled={props.refreshing}>
                    <Icon name="arrow-clockwise" class={cn("size-3.5", props.refreshing && "animate-spin")} />
                    <MenuItemLabel>Refresh now</MenuItemLabel>
                  </MenuItem>
                </Show>
              </MenuContent>
            </Menu>

            <IconButton
              size="icon-xs"
              variant="ghost-muted"
              label="Close sources"
              onClick={() => props.onClose()}
            >
              <Icon name="x" class="size-3.5" />
            </IconButton>
          </div>
        </div>

        <ScrollArea class="min-h-0 flex-1">
          <div class="flex flex-col gap-1.5 p-2.5">
            <Show when={props.inspected}>
              {(hit) => (
                <div class="flex items-center justify-between gap-2 rounded-lg border border-accent bg-surface-2 px-3 py-2">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 text-caption text-secondary">
                      <span class="font-mono text-accent">{hit().source}</span>
                      <span>·</span>
                      <span class="tabular-nums">row {hit().row}</span>
                      <span>·</span>
                      <span class="font-mono">{hit().col}</span>
                    </div>
                    <div class="mt-0.5 truncate text-body font-medium text-primary tabular-nums">
                      {hit().formatted || String(hit().value ?? "—")}
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      setExpandedId(hit().source)
                      props.onSelectSource?.(hit().source)
                    }}
                  >
                    Inspect
                  </Button>
                </div>
              )}
            </Show>

            <Show
              when={entries().length > 0}
              fallback={
                <div class="flex flex-col items-center justify-center gap-1 px-4 py-6 text-center">
                  <span class="text-footnote font-control text-secondary">No sources recorded</span>
                  <span class="text-caption text-muted">
                    Data sources and formulas backing this artifact will appear here.
                  </span>
                </div>
              }
            >
              <For each={entries()}>
                {(entry) => {
                  const isOpen = () => expandedId() === entry.id
                  const isInspectedSource = () => props.inspected?.source === entry.id
                  return (
                    <Collapsible
                      open={isOpen()}
                      onOpenChange={(nextOpen) => {
                        setExpandedId(nextOpen ? entry.id : null)
                        if (nextOpen) props.onSelectSource?.(entry.id)
                      }}
                      class={cn(
                        "overflow-hidden rounded-lg border transition-[border-color,background-color] duration-fast",
                        isInspectedSource() ? "border-accent bg-surface-2" : "border-hairline bg-surface-0",
                      )}
                    >
                      <CollapsibleTrigger class="flex w-full cursor-pointer items-center gap-2 px-2.5 py-2 text-start outline-none hover:bg-fill-ghost-hover focus-visible:shadow-focus">
                        <Icon
                          name={isOpen() ? "caret-down" : "caret-right"}
                          class="size-3.5 shrink-0 text-secondary"
                        />
                        <Icon
                          name={entry.kind === "formula" ? "code" : "layers"}
                          class="size-3.5 shrink-0 text-secondary"
                        />
                        <span class="min-w-0 flex-1 truncate text-footnote font-control text-primary">
                          {entry.name}
                        </span>
                        <span class="hidden truncate text-caption text-muted sm:inline">
                          {entry.subtitle}
                        </span>
                        <Show when={entry.error}>
                          <span class="rounded-sm bg-danger px-1.5 py-0.5 text-2xs font-control text-danger">
                            Error
                          </span>
                        </Show>
                        <Show when={!entry.error && entry.rowCount !== undefined}>
                          <span class="shrink-0 text-caption text-muted tabular-nums">
                            {entry.rowCount} {entry.rowCount === 1 ? "row" : "rows"}
                          </span>
                        </Show>
                      </CollapsibleTrigger>

                      <CollapsiblePanel>
                        <div class="flex flex-col gap-2.5 border-t border-hairline bg-surface-1 px-3 py-2.5">
                          <Show when={entry.description}>
                            <p class="m-0 text-caption text-secondary">{entry.description}</p>
                          </Show>

                          <Show when={entry.code}>
                            {(code) => (
                              <div class="flex flex-col gap-1">
                                <div class="flex items-center justify-between gap-2">
                                  <span class="text-2xs font-medium tracking-wide text-muted uppercase">
                                    {entry.kind === "formula" ? "Formula" : "Source"}
                                  </span>
                                  <CopyCodeButton text={code()} />
                                </div>
                                <pre class="m-0 overflow-x-auto rounded-md border border-hairline bg-code p-2 font-mono text-caption text-primary">
                                  <code>{code()}</code>
                                </pre>
                              </div>
                            )}
                          </Show>

                          <Show when={entry.error}>
                            {(err) => (
                              <div class="flex items-start gap-2 rounded-md border border-danger bg-danger px-2.5 py-2 text-caption text-danger">
                                <Icon name="warning-circle" class="mt-0.5 size-3.5 shrink-0" />
                                <span class="min-w-0 wrap-anywhere">{err()}</span>
                              </div>
                            )}
                          </Show>

                          <div class="flex flex-col gap-1">
                            <div class="flex items-center justify-between gap-2">
                              <span class="text-2xs font-medium tracking-wide text-muted uppercase">
                                Result
                              </span>
                              <Show when={entry.durationMs !== undefined}>
                                <span class="text-2xs text-muted tabular-nums">
                                  {entry.durationMs}ms{entry.cached ? " · cached" : ""}
                                </span>
                              </Show>
                            </div>

                            <Show
                              when={entry.columns.length > 0 && entry.rows.length > 0}
                              fallback={
                                <Show
                                  when={entry.rawResult !== undefined}
                                  fallback={<span class="text-caption text-muted">No result data yet.</span>}
                                >
                                  <pre class="m-0 max-h-40 overflow-auto rounded-md border border-hairline bg-code p-2 font-mono text-caption text-primary">
                                    <code>{formatPreviewJson(entry.rawResult)}</code>
                                  </pre>
                                </Show>
                              }
                            >
                              <div class="overflow-x-auto rounded-md border border-hairline bg-surface-0">
                                <table class="w-full border-collapse text-caption">
                                  <thead>
                                    <tr class="border-b border-hairline bg-surface-2">
                                      <For each={entry.columns}>
                                        {(col) => (
                                          <th class="px-2 py-1 text-start font-medium text-secondary whitespace-nowrap">
                                            {col}
                                          </th>
                                        )}
                                      </For>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    <For each={entry.rows.slice(0, MAX_PREVIEW_ROWS)}>
                                      {(row, rowIndex) => {
                                        const hitRow = () =>
                                          isInspectedSource() && props.inspected?.row === rowIndex()
                                        return (
                                          <tr
                                            class={cn(
                                              "border-b border-hairline last:border-b-0",
                                              hitRow() && "bg-accent",
                                            )}
                                          >
                                            <For each={entry.columns}>
                                              {(col) => {
                                                const hitCell = () =>
                                                  hitRow() && props.inspected?.col === col
                                                const rawVal = () => row[col]
                                                return (
                                                  <td
                                                    class={cn(
                                                      "max-w-44 truncate px-2 py-1 text-primary tabular-nums",
                                                      hitCell() && "font-medium text-accent",
                                                    )}
                                                  >
                                                    {rawVal() === null || rawVal() === undefined
                                                      ? "—"
                                                      : typeof rawVal() === "object"
                                                        ? JSON.stringify(rawVal())
                                                        : String(rawVal())}
                                                  </td>
                                                )
                                              }}
                                            </For>
                                          </tr>
                                        )
                                      }}
                                    </For>
                                  </tbody>
                                </table>
                              </div>
                              <Show when={entry.rows.length > MAX_PREVIEW_ROWS}>
                                <span class="text-2xs text-muted tabular-nums">
                                  Showing {MAX_PREVIEW_ROWS} of {entry.rows.length} rows
                                </span>
                              </Show>
                            </Show>
                          </div>
                        </div>
                      </CollapsiblePanel>
                    </Collapsible>
                  )
                }}
              </For>
            </Show>
          </div>
        </ScrollArea>
      </section>
    </Show>
  )
}
