import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  createTockEvalContext,
  createTockOpenUIParser,
  createTockOpenUIStore,
  createTockQueryManager,
  evaluateOpenUIExpression,
  evaluateTockOpenUIRoot,
  executeOpenUIAction,
  isElementNode,
  resolveStateField,
  type ElementNode,
  type MutationNode,
  type ParseResult,
  type StateField,
} from "@tock/protocol/openui"
import { normalizePalette, type SurfacePalette } from "@tock/protocol/surface"
import { IconButton } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { cn } from "~/lib/utils"
import { readSurfaceThemeTokens, useVizThemeTick } from "~/surface/rough-svg"
import { cacheHash, readCachedHeight, writeCachedHeight } from "~/surface/viz-cache"
import { renderDisplayNode } from "./components-display"
import { renderInteractiveNode } from "./components-interactive"
import { asString, safeHref, type OpenUIRenderContext } from "./context"
import { loadPersistedOpenUIState, openuiStateStorageKey, savePersistedOpenUIState } from "./persistence"
import { OpenUICardSkeleton, OpenUIForwardSkeleton } from "./skeletons"
import { createTockOpenUIToolProvider } from "./tool-provider"

interface SourceRef {
  readonly title: string
  readonly sourceName?: string
  readonly url?: string
}

function parseSources(raw: unknown): readonly SourceRef[] {
  if (!Array.isArray(raw)) return []
  const out: SourceRef[] = []
  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const title = typeof rec.title === "string" ? rec.title.trim() : ""
    if (!title) continue
    out.push({
      title,
      ...(typeof rec.sourceName === "string" && rec.sourceName.trim() ? { sourceName: rec.sourceName.trim() } : {}),
      ...(safeHref(rec.url) ? { url: safeHref(rec.url) } : {}),
    })
  }
  return out
}

/**
 * Native Solid 2.0 OpenUI Lang streaming renderer.
 *
 * - Incrementally parses `code` via `@openuidev/lang-core`'s streaming parser.
 * - Renders unresolved forward references as exact-shape shimmering skullet blueprints.
 * - Evaluates reactive `$state` + derived expressions + built-in functions in < 0.5 ms locally.
 * - Preserves the last valid frame during mid-token parse transients so nothing ever flashes blank.
 */
export function OpenUIRenderer(props: {
  code: string
  streaming?: boolean
  cacheId?: string
  onSend?: (text: string) => void
}) {
  const parser = createTockOpenUIParser()
  const store = createTockOpenUIStore()
  let mutationDepth = 0
  const queryManager = createTockQueryManager(createTockOpenUIToolProvider(() => mutationDepth > 0))
  const evalCtx = createTockEvalContext(store, queryManager)
  const themeTick = useVizThemeTick()

  const [stateTick, setStateTick] = createSignal(0)
  const [queryTick, setQueryTick] = createSignal(0)
  const [localFields, setLocalFields] = createSignal<Readonly<Record<string, unknown>>>({})
  const [copiedTarget, setCopiedTarget] = createSignal<string | null>(null)
  const [sectionEl, setSectionEl] = createSignal<HTMLElement>()
  let copyTimer: ReturnType<typeof setTimeout> | undefined
  let persistTimer: ReturnType<typeof setTimeout> | undefined
  let activeStorageKey: string | null = null
  let hydratedStorageKey: string | null = null
  let declaredStateKeys: string[] = []
  let hydrating = false
  let lastRootPrefix = ""

  const flushPersist = () => {
    if (persistTimer !== undefined) {
      clearTimeout(persistTimer)
      persistTimer = undefined
    }
    if (activeStorageKey && declaredStateKeys.length > 0) {
      savePersistedOpenUIState(activeStorageKey, store.getSnapshot(), declaredStateKeys)
    }
  }

  const schedulePersist = () => {
    if (hydrating || !activeStorageKey || declaredStateKeys.length === 0) return
    if (persistTimer !== undefined) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = undefined
      flushPersist()
    }, behavior.composer.draftSaveMs)
  }

  queryManager.activate()
  const unsubscribeStore = store.subscribe(() => {
    setStateTick((t) => t + 1)
    schedulePersist()
  })
  const unsubscribeQueries = queryManager.subscribe(() => {
    setQueryTick((t) => t + 1)
  })
  const onPageHide = () => flushPersist()
  window.addEventListener("pagehide", onPageHide)
  onCleanup(() => {
    window.removeEventListener("pagehide", onPageHide)
    if (persistTimer !== undefined) flushPersist()
    unsubscribeStore()
    unsubscribeQueries()
    queryManager.dispose()
    store.dispose()
    if (copyTimer !== undefined) clearTimeout(copyTimer)
  })

  // Track which blocks arrived while streaming so each new block dissolves cleanly ONCE via .tk-viz-in (zero replay on reload).
  const arrivedWhileStreaming = new Set<string>()
  const wasStreamingAtMount = untrack(() => Boolean(props.streaming))
  let lastValidRoot: ElementNode | null = null
  let lastDefaults: Record<string, unknown> = {}

  const parseResult = createMemo<ParseResult | null>(() => {
    const src = props.code
    if (!src.trim()) {
      lastValidRoot = null
      lastRootPrefix = ""
      return null
    }
    if (lastRootPrefix && !src.startsWith(lastRootPrefix)) {
      lastValidRoot = null
      hydratedStorageKey = null
    }
    try {
      const res = parser.set(src, !props.streaming)
      lastDefaults = { ...res.stateDeclarations }
      declaredStateKeys = Object.keys(res.stateDeclarations)
      const rootTitle = res.root?.typeName === "Card" ? asString(res.root.props.title) : ""
      const nextKey = !props.streaming
        ? openuiStateStorageKey(res.stateDeclarations, rootTitle, src, props.cacheId)
        : null
      activeStorageKey = nextKey
      const persisted =
        nextKey && hydratedStorageKey !== nextKey
          ? loadPersistedOpenUIState(nextKey, declaredStateKeys)
          : {}
      if (nextKey) hydratedStorageKey = nextKey
      hydrating = true
      try {
        store.initialize(res.stateDeclarations, persisted)
      } finally {
        hydrating = false
      }
      return res
    } catch {
      return null
    }
  })

  createEffect(
    () => parseResult(),
    (res) => {
      if (!res || res.mutationStatements.length === 0) return
      const nodes: MutationNode[] = []
      for (const m of res.mutationStatements) {
        const toolName = m.toolAST ? evaluateOpenUIExpression(m.toolAST, evalCtx) : undefined
        if (typeof toolName === "string" && toolName.trim()) {
          nodes.push({ statementId: m.statementId, toolName: toolName.trim() })
        }
      }
      if (nodes.length > 0) queryManager.registerMutations(nodes)
    },
  )

  createEffect(
    () => ({ tick: stateTick(), res: parseResult() }),
    ({ res }) => {
      if (!res || res.queryStatements.length === 0) return
      queryManager.evaluateStatements(res.queryStatements, evalCtx.ctx)
    },
  )

  const hasLiveQueries = createMemo(() => (parseResult()?.queryStatements.length ?? 0) > 0)
  const isQueryLoading = createMemo(() => {
    void queryTick()
    return queryManager.isAnyLoading()
  })

  const evaluatedRoot = createMemo<ElementNode | null>(() => {
    void stateTick()
    void queryTick()
    const res = parseResult()
    if (!res) return lastValidRoot
    try {
      const next = evaluateTockOpenUIRoot(res, evalCtx)
      if (next) {
        lastValidRoot = next
        lastRootPrefix = props.code.slice(0, 40)
        return next
      }
      return lastValidRoot
    } catch {
      return lastValidRoot
    }
  })

  const unresolvedRefs = createMemo<readonly string[]>(() => {
    if (!props.streaming) return []
    const res = parseResult()
    return [...new Set(res?.meta.unresolved ?? [])]
  })

  const rootPalette = createMemo<SurfacePalette | undefined>(
    () => {
      const root = evaluatedRoot()
      if (!root || root.typeName !== "Card") return undefined
      return normalizePalette(root.props.palette)
    },
    {
      equals: (a, b) =>
        a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((c, i) => c === b[i])),
    },
  )

  const paletteSwatches = createMemo(() => {
    void themeTick()
    return readSurfaceThemeTokens(rootPalette()).palette
  })

  const heightKey = () => props.cacheId ?? `openui:${cacheHash(props.code.slice(0, 120))}`

  createEffect(
    () => sectionEl(),
    (el) => {
      if (!el) return
      const record = () => {
        const h = el.getBoundingClientRect().height
        if (h > 40) writeCachedHeight(heightKey(), h)
      }
      record()
      const ro = new ResizeObserver(record)
      ro.observe(el)
      return () => ro.disconnect()
    },
  )

  const handleCopy = (text: string, targetKey?: string) => {
    if (!navigator.clipboard?.writeText) {
      toast.error("Copying needs a secure page (https) or a newer browser.")
      return
    }
    void navigator.clipboard.writeText(text).then(
      () => {
        if (targetKey) {
          setCopiedTarget(targetKey)
          if (copyTimer !== undefined) clearTimeout(copyTimer)
          copyTimer = setTimeout(() => {
            setCopiedTarget((cur) => (cur === targetKey ? null : cur))
          }, behavior.ackMs)
        }
      },
      () => toast.error("Couldn't copy text."),
    )
  }

  const runAction = (rawAction: unknown, targetKey?: string) => {
    executeOpenUIAction(rawAction, store, lastDefaults, evalCtx, {
      onSend: (msg) => props.onSend?.(msg),
      onOpenUrl: (url) => {
        const safe = safeHref(url)
        if (safe) window.open(safe, "_blank", "noopener,noreferrer")
      },
      onCopy: (text) => handleCopy(text, targetKey),
      onRunQuery: (statementId) => {
        queryManager.invalidate([statementId])
      },
      onRunMutation: (statementId, refreshQueryIds) => {
        const res = parseResult()
        const stmt = res?.mutationStatements.find((m) => m.statementId === statementId)
        const evaluatedArgs = stmt?.argsAST ? evaluateOpenUIExpression(stmt.argsAST, evalCtx) : {}
        const argsObj =
          evaluatedArgs && typeof evaluatedArgs === "object" && !Array.isArray(evaluatedArgs)
            ? (evaluatedArgs as Record<string, unknown>)
            : {}
        mutationDepth += 1
        let pending: Promise<boolean>
        try {
          pending = queryManager.fireMutation(statementId, argsObj, refreshQueryIds)
        } finally {
          mutationDepth -= 1
        }
        void pending.then((ok) => {
          if (!ok) toast.error("Action failed to complete.")
        })
      },
    })
  }

  const resolveField = <T,>(nodeId: string, propName: string, rawValue: unknown, fallback: T): StateField<T> => {
    void stateTick()
    const localKey = `${nodeId}:${propName}`
    const field = resolveStateField<T>(
      localKey,
      rawValue,
      store,
      evalCtx.ctx,
      (name) => localFields()[name],
      (name, val) => setLocalFields((prev) => ({ ...prev, [name]: val })),
    )
    if (field.value === undefined || field.value === null) {
      return {
        ...field,
        value: fallback,
      }
    }
    return field
  }

  const renderByType = (typeName: string, getNode: () => ElementNode): JSX.Element => {
    if (typeName === "Card") {
      return renderValue(() => getNode().props.children)
    }
    const display = renderDisplayNode(typeName, getNode, ctx)
    if (display !== undefined) return display
    const interactive = renderInteractiveNode(typeName, getNode, ctx)
    if (interactive !== undefined) return interactive
    return null
  }

  const OpenUINodeView = (viewProps: { node: ElementNode }): JSX.Element => {
    const typeName = createMemo(() => viewProps.node.typeName)
    return (
      <Show when={typeName()} keyed>
        {(name) => renderByType(name, () => viewProps.node)}
      </Show>
    )
  }

  // Index-keyed recursive renderer: keeps nested interactive controls (TextField, Slider, EditableTable, Chart, Tabs)
  // mounted in place across `$state` updates instead of recreating DOM on every freshly-evaluated ElementNode reference!
  const renderValue = (valueOrGetter: unknown): JSX.Element => {
    const resolve = () => (typeof valueOrGetter === "function" ? (valueOrGetter as () => unknown)() : valueOrGetter)
    const kind = createMemo(() => {
      const v = resolve()
      if (v === null || v === undefined || typeof v === "boolean") return "empty"
      if (typeof v === "string" || typeof v === "number") return "text"
      if (Array.isArray(v)) return "array"
      if (isElementNode(v)) return `el:${v.typeName}`
      return "empty"
    })
    return (
      <Show when={kind()} keyed>
        {(k) => {
          if (k === "empty") return null
          if (k === "text") return <span class="wrap-anywhere text-sm text-fg">{String(resolve())}</span>
          if (k === "array") {
            const list = createMemo(() => {
              const v = resolve()
              return Array.isArray(v) ? v : []
            })
            return (
              <For each={list()} keyed={false}>
                {(item) => renderValue(item)}
              </For>
            )
          }
          return (
            <OpenUINodeView
              node={resolve() as ElementNode}
            />
          )
        }}
      </Show>
    )
  }

  const ctx: OpenUIRenderContext = {
    palette: rootPalette,
    streaming: () => Boolean(props.streaming),
    resolveField,
    runAction,
    onSend: (text) => props.onSend?.(text),
    copiedTarget,
    renderValue,
  }

  // Extract top-level Card slots with stable IDs so streaming lines never remount earlier completed blocks!
  const rootChildren = createMemo<readonly ElementNode[]>(() => {
    const root = evaluatedRoot()
    if (!root) return []
    if (root.typeName === "Card") {
      const raw = root.props.children
      return Array.isArray(raw) ? raw.filter(isElementNode) : []
    }
    return [root]
  })

  const rootChildIds = createMemo<readonly string[]>(
    () => rootChildren().map((child, idx) => child.statementId ?? child.componentId ?? `slot-${idx}`),
    {
      equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
    },
  )

  const rootChildrenById = createMemo(() => {
    const map = new Map<string, ElementNode>()
    rootChildren().forEach((child, idx) => {
      map.set(child.statementId ?? child.componentId ?? `slot-${idx}`, child)
    })
    return map
  })

  const cardTitle = createMemo(() => {
    const root = evaluatedRoot()
    if (!root || root.typeName !== "Card") return ""
    return asString(root.props.title)
  })

  const cardSources = createMemo(() => {
    const root = evaluatedRoot()
    if (!root || root.typeName !== "Card") return []
    return parseSources(root.props.sources)
  })

  const shouldAnimateSlot = (slotId: string) => {
    if (props.streaming) {
      arrivedWhileStreaming.add(slotId)
      return true
    }
    return arrivedWhileStreaming.has(slotId)
  }

  return (
    <Show
      when={evaluatedRoot() || unresolvedRefs().length > 0}
      fallback={<OpenUICardSkeleton id={heightKey()} height={readCachedHeight(heightKey())} />}
    >
      <section
        ref={(el) => setSectionEl(el)}
        data-openui-card=""
        data-openui-streaming={props.streaming ? "true" : undefined}
        class={cn(
          "flex w-full max-w-190 min-w-0 flex-col gap-3.5 overflow-x-clip [contain:layout_style]",
          wasStreamingAtMount && "tk-viz-in",
        )}
        style={{
          "--surface-accent": paletteSwatches()[0],
          "--surface-accent-2": paletteSwatches()[1] ?? paletteSwatches()[0],
          "--surface-accent-3": paletteSwatches()[2] ?? paletteSwatches()[0],
        }}
      >
        <Show when={cardTitle() || props.streaming || hasLiveQueries()}>
          <div class="flex items-center justify-between gap-2 px-0.5">
            <div class="flex min-w-0 items-center gap-2">
              <span class="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                <span class="size-2 rounded-rounded bg-(--surface-accent)" />
                <span class="size-2 rounded-rounded bg-(--surface-accent-2) opacity-80" />
                <span class="size-2 rounded-rounded bg-(--surface-accent-3) opacity-60" />
              </span>
              <Show when={cardTitle()}>
                <h3 class="truncate text-sm font-semibold tracking-tight text-fg-strong">{cardTitle()}</h3>
              </Show>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <Show when={props.streaming}>
                <span class="tk-shim rounded-6 bg-wash px-1.5 py-0.5 text-xs font-medium">Streaming</span>
              </Show>
              <Show when={!props.streaming && hasLiveQueries()}>
                <span class="inline-flex items-center gap-1.5 rounded-6 bg-wash px-1.5 py-0.5 text-2xs font-medium text-fg-muted">
                  <span class={cn("size-1.5 rounded-rounded", isQueryLoading() ? "bg-warning" : "bg-success")} />
                  <span>{isQueryLoading() ? "Updating" : "Live"}</span>
                </span>
                <IconButton
                  label="Refresh live data"
                  size="icon-xs"
                  onClick={() => queryManager.invalidate()}
                >
                  <Icon name="arrow-clockwise" class="size-3.5" />
                </IconButton>
              </Show>
            </div>
          </div>
        </Show>

        <For each={rootChildIds()}>
          {(slotId) => {
            const animate = shouldAnimateSlot(slotId)
            const child = () => rootChildrenById().get(slotId)
            return (
              <Show when={child()}>
                {(resolved) => (
                  <div class={cn("min-w-0 max-w-full", animate && "tk-viz-in")}>
                    <OpenUINodeView node={resolved()} />
                  </div>
                )}
              </Show>
            )
          }}
        </For>

        <For each={unresolvedRefs()}>
          {(refName) => (
            <div class="tk-viz-in">
              <OpenUIForwardSkeleton id={heightKey()} refName={refName} />
            </div>
          )}
        </For>

        <Show when={cardSources().length > 0}>
          <footer class="flex flex-wrap items-center gap-x-3 gap-y-1 px-0.5 pt-0.5 text-xs text-fg-muted">
            <span class="font-medium text-fg-subtle">Sources</span>
            <For each={cardSources()}>
              {(src, idx) => (
                <Show
                  when={src.url}
                  fallback={
                    <span class="inline-flex items-center gap-1">
                      <span class="font-mono text-2xs opacity-70">[{idx() + 1}]</span>
                      <span>{src.sourceName ? `${src.sourceName} · ${src.title}` : src.title}</span>
                    </span>
                  }
                >
                  {(href) => (
                    <a
                      href={href()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 text-fg-muted transition-colors duration-(--speed-feedback) hover:text-fg"
                    >
                      <span class="font-mono text-2xs opacity-70">[{idx() + 1}]</span>
                      <span>{src.sourceName ?? src.title}</span>
                      <Icon name="arrow-square-out" class="size-3 opacity-60" />
                    </a>
                  )}
                </Show>
              )}
            </For>
          </footer>
        </Show>
      </section>
    </Show>
  )
}
