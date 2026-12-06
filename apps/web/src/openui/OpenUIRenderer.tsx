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
import { Button, IconButton } from "~/components/ui/button"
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
import { OpenUICardSkeleton, openuiWidthClass, readOpenUIWide, rememberOpenUIWide } from "./skeletons"
import { createTockOpenUIToolProvider } from "./tool-provider"
import { deleteVisualState, reportVisualStateDelta, reportVisualStepsDelta } from "./visual-context"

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
 * Ported from official OpenUI (`packages/react-lang/src/Renderer.tsx`):
 * Deep structural equality ignoring `partial`, so already-settled child blocks stay completely
 * frozen with zero re-renders or flicker while subsequent lines stream in below.
 */
function rendersSame(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true
  if (depth > 16 || a === null || b === null || typeof a !== "object" || typeof b !== "object") return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) {
      if (!rendersSame(a[i], b[i], depth + 1)) return false
    }
    return true
  }
  if (isElementNode(a) || isElementNode(b)) {
    if (!isElementNode(a) || !isElementNode(b)) return false
    if (a.typeName !== b.typeName || a.componentId !== b.componentId) return false
    return rendersSame(a.props, b.props, depth + 1)
  }
  const aRec = a as Record<string, unknown>
  const bRec = b as Record<string, unknown>
  const aKeys = Object.keys(aRec)
  const bKeys = Object.keys(bRec)
  if (aKeys.length !== bKeys.length) return false
  for (const k of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bRec, k)) return false
    if (!rendersSame(aRec[k], bRec[k], depth + 1)) return false
  }
  return true
}

function findRootPalette(node: ElementNode | null): SurfacePalette | undefined {
  if (!node) return undefined
  if (node.typeName === "Card") {
    const p = normalizePalette(node.props.palette)
    if (p) return p
  }
  const children = node.props.children
  if (Array.isArray(children)) {
    for (const child of children) {
      if (isElementNode(child) && child.typeName === "Card") {
        const p = normalizePalette(child.props.palette)
        if (p) return p
      }
    }
  }
  return undefined
}

const WIDE_COMPONENT_TYPES = new Set([
  "Chart",
  "Diagram",
  "Sketch",
  "Grid",
  "Carousel",
  "CompositeCardBlock",
  "EditableTable",
  "VisualCardBlock",
  "OverviewCardBlock",
])

/** Compact Duet width (544px) for focused snapshot/picker cards; editorial wide (688px) for charts, grids, and 4+ column tables. */
function needsWideCanvas(node: unknown, depth = 0): boolean {
  if (depth > 8 || node === null || node === undefined) return false
  if (Array.isArray(node)) return node.some((item) => needsWideCanvas(item, depth + 1))
  if (!isElementNode(node)) return false
  if (WIDE_COMPONENT_TYPES.has(node.typeName)) return true
  if (node.typeName === "Table" && Array.isArray(node.props.columns) && node.props.columns.length >= 4) return true
  for (const val of Object.values(node.props)) {
    if (needsWideCanvas(val, depth + 1)) return true
  }
  return false
}

/**
 * Native Solid 2.0 OpenUI Lang streaming renderer.
 *
 * - Incrementally parses `code` via `@openuidev/lang-core`'s streaming parser.
 * - Matches official OpenUI streaming: monotonic top-down append with `rendersSame` structural
 *   memoization and zero bouncing forward-reference skeleton piles.
 * - Supports dynamic single-card (`root = Card(...)`) and multi-card (`root = Stack([Card(...), Card(...)])`)
 *   composition with flush, box-free-inside-box visual craft.
 */
export function OpenUIRenderer(props: {
  code: string
  streaming?: boolean
  cacheId?: string
  /** The host's stable key for this card's place in the chat (message and segment), for its cached height and width. */
  layoutKey?: string
  sessionId?: string
  onSend?: (text: string) => void
}) {
  let parser: ReturnType<typeof createTockOpenUIParser> | null = createTockOpenUIParser()
  const store = createTockOpenUIStore()
  let mutationDepth = 0
  const [queryErrors, setQueryErrors] = createSignal<Readonly<Record<string, string>>>({})
  const queryError = createMemo(() => Object.values(queryErrors())[0] ?? null)
  const [pendingMutations, setPendingMutations] = createSignal(0)
  const queryManager = createTockQueryManager(
    createTockOpenUIToolProvider(() => mutationDepth > 0, {
      onQueryError: (tool, msg) => setQueryErrors((prev) => ({ ...prev, [tool]: msg })),
      onQuerySuccess: (tool) =>
        setQueryErrors((prev) => {
          if (!(tool in prev)) return prev
          const next = { ...prev }
          delete next[tool]
          return next
        }),
    }),
  )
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
  let lastStateDeclJson = ""
  let lastKnownSnapshot: Record<string, unknown> = {}
  const userEditedKeys = new Set<string>()
  let hydrating = false
  let lastRootPrefix = ""
  let lastCardTitle = ""
  let lastVisualKey: string | null = null

  const computeChangedState = (snap: Readonly<Record<string, unknown>>): Record<string, unknown> => {
    const changed: Record<string, unknown> = {}
    for (const k of declaredStateKeys) {
      if (!rendersSame(snap[k], lastDefaults[k])) changed[k] = snap[k]
    }
    return changed
  }

  const syncVisualContext = () => {
    const key = activeStorageKey ?? heightKey()
    if (lastVisualKey && lastVisualKey !== key) {
      deleteVisualState(props.sessionId, lastVisualKey)
    }
    lastVisualKey = key
    reportVisualStateDelta(props.sessionId, key, lastCardTitle, computeChangedState(store.getSnapshot()))
  }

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
    if (hydrating) return
    const snap = store.getSnapshot()
    for (const [k, v] of Object.entries(snap)) {
      if (!Object.is(lastKnownSnapshot[k], v)) userEditedKeys.add(k)
    }
    lastKnownSnapshot = { ...snap }
    setStateTick((t) => t + 1)
    syncVisualContext()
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
    parser = null
    if (copyTimer !== undefined) clearTimeout(copyTimer)
  })

  const arrivedWhileStreaming = new Set<string>()
  const wasStreamingAtMount = untrack(() => Boolean(props.streaming))
  let lastDefaults: Record<string, unknown> = {}

  /**
   * The parse, and what follows from the source alone: the card's title, where its state is stored, and its state
   * declarations as a string to compare. It computes; it writes nothing outside itself except the streaming parser it
   * feeds, which is its own incremental cache. Hydrating the store, reading storage and reporting to the visual
   * context happen in the effect below.
   */
  interface Parsed {
    readonly res: ParseResult
    readonly title: string
    readonly storageKey: string | null
    readonly declJson: string
    readonly prefix: string
    readonly finalized: boolean
  }
  const parsed = createMemo<Parsed | null>(() => {
    const src = props.code
    if (!src.trim()) return null
    try {
      const res = (parser ??= createTockOpenUIParser()).set(src, !props.streaming)
      const firstNestedTitle = Array.isArray(res.root?.props.children)
        ? res.root.props.children.find((c): c is ElementNode => isElementNode(c) && c.typeName === "Card")
        : undefined
      const title =
        res.root?.typeName === "Card"
          ? asString(res.root.props.title)
          : firstNestedTitle
            ? asString(firstNestedTitle.props.title)
            : ""
      return {
        res,
        title,
        storageKey: props.streaming ? null : openuiStateStorageKey(res.stateDeclarations, title, src, props.cacheId),
        declJson: JSON.stringify(res.stateDeclarations),
        prefix: src.slice(0, 40),
        finalized: !props.streaming,
      }
    } catch {
      return null
    }
  })
  const parseResult = () => parsed()?.res ?? null

  /** The state declarations the store was last initialised with: the root is evaluated only against a store that holds them. */
  const [readyDecl, setReadyDecl] = createSignal<string | null>(null)

  const forgetState = () => {
    hydratedStorageKey = null
    lastStateDeclJson = ""
    lastKnownSnapshot = {}
    userEditedKeys.clear()
  }

  // Declared before the query and mutation effects, so they see an initialised store.
  createEffect(
    () => ({ next: parsed(), blank: !props.code.trim() }),
    ({ next, blank }) => {
      if (!next) {
        if (blank) {
          lastRootPrefix = ""
          forgetState()
          setReadyDecl(null)
        }
        return
      }
      // A card whose source no longer continues the last one is a different card: its state starts over.
      if (lastRootPrefix && !next.prefix.startsWith(lastRootPrefix) && !lastRootPrefix.startsWith(next.prefix)) forgetState()
      lastRootPrefix = next.prefix
      // Release the streaming parser once done, to keep memory lean across long threads.
      if (next.finalized) parser = null
      const { res } = next
      lastDefaults = { ...res.stateDeclarations }
      declaredStateKeys = Object.keys(res.stateDeclarations)
      lastCardTitle = next.title
      activeStorageKey = next.storageKey

      const needsHydrate = Boolean(next.storageKey && hydratedStorageKey !== next.storageKey)
      const declsChanged = next.declJson !== lastStateDeclJson
      if (needsHydrate || declsChanged) {
        const persistedRaw = needsHydrate && next.storageKey ? loadPersistedOpenUIState(next.storageKey, declaredStateKeys) : {}
        if (next.storageKey) hydratedStorageKey = next.storageKey
        // Filter out keys the user already edited mid-stream so local live edits win over stale storage,
        // while relying on lang-core's pristine tracking to update partial streamed defaults in place.
        const persistedOverrides: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(persistedRaw)) {
          if (!userEditedKeys.has(k)) persistedOverrides[k] = v
        }
        lastStateDeclJson = next.declJson
        hydrating = true
        try {
          store.initialize(res.stateDeclarations, persistedOverrides)
          lastKnownSnapshot = { ...store.getSnapshot() }
        } finally {
          hydrating = false
        }
        // The store changed without its subscriber (it is silenced while hydrating): the root reads it again.
        setStateTick((t) => t + 1)
        if (needsHydrate && Object.keys(computeChangedState(lastKnownSnapshot)).length > 0) {
          syncVisualContext()
        }
        if (needsHydrate && userEditedKeys.size > 0) {
          schedulePersist()
        }
      }
      setReadyDecl(next.declJson)
    },
  )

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

  /**
   * The evaluated root with the source prefix it came from. While a later parse fails or the store is not yet
   * initialised for it, the last good root of the same card stays; a different card never inherits it.
   */
  const rooted = createMemo<{ readonly root: ElementNode; readonly prefix: string } | null>(
    (prev) => {
      void stateTick()
      void queryTick()
      const src = props.code
      if (!src.trim()) return null
      const kept = prev && (src.startsWith(prev.prefix) || prev.prefix.startsWith(src.slice(0, 40))) ? prev : null
      const next = parsed()
      if (!next || next.declJson !== readyDecl()) return kept
      try {
        const root = evaluateTockOpenUIRoot(next.res, evalCtx)
        return root ? { root, prefix: next.prefix } : kept
      } catch {
        return kept
      }
    },
    { equals: (a, b) => a === b || (!!a && !!b && rendersSame(a.root, b.root)) },
  )
  const evaluatedRoot = () => rooted()?.root ?? null

  const rootPalette = createMemo<SurfacePalette | undefined>(
    () => findRootPalette(evaluatedRoot()),
    {
      equals: (a, b) =>
        a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((c, i) => c === b[i])),
    },
  )

  const paletteSwatches = createMemo(() => {
    void themeTick()
    const p = rootPalette()
    return p ? readSurfaceThemeTokens(p).palette : undefined
  })

  const heightKey = () => props.cacheId ?? `openui:${cacheHash(props.code.slice(0, 120))}`
  /** Where this card's measured height and width live: the host's stable layout key when it gives one. */
  const layoutKey = () => props.layoutKey ?? heightKey()

  /**
   * The card's column, decided once and kept: a card that streams in takes the wide column from its first frame (what
   * it will hold is not known yet, and widening mid-stream re-wraps everything under the reader), and a settled card
   * takes the column its content needs. The choice is remembered under the layout key, so the skeleton, a remount and
   * a reload all lay out at the same width.
   */
  const wide = createMemo<boolean | undefined>((prev) => {
    if (prev !== undefined) return prev
    const known = readOpenUIWide(layoutKey())
    if (known !== undefined) return known
    if (wasStreamingAtMount) return true
    const root = evaluatedRoot()
    return root ? needsWideCanvas(root) : undefined
  })
  createEffect(
    () => [layoutKey(), wide()] as const,
    ([key, isWide]) => {
      if (isWide !== undefined) rememberOpenUIWide(key, isWide)
    },
  )

  createEffect(
    () => [sectionEl(), layoutKey(), Boolean(props.streaming), props.code.trim().length > 0] as const,
    ([el, key, streaming, hasCode]) => {
      if (!el || streaming || !hasCode) return
      const record = () => {
        const box = el.getBoundingClientRect()
        if (box.height > 40) writeCachedHeight(key, box.height, box.width)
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
        if (pendingMutations() > 0) return
        const res = parseResult()
        const stmt = res?.mutationStatements.find((m) => m.statementId === statementId)
        const evaluatedArgs = stmt?.argsAST ? evaluateOpenUIExpression(stmt.argsAST, evalCtx) : {}
        const argsObj =
          evaluatedArgs && typeof evaluatedArgs === "object" && !Array.isArray(evaluatedArgs)
            ? (evaluatedArgs as Record<string, unknown>)
            : {}
        setPendingMutations((n) => n + 1)
        mutationDepth += 1
        let pending: Promise<boolean>
        try {
          pending = queryManager.fireMutation(statementId, argsObj, refreshQueryIds)
        } catch {
          setPendingMutations((n) => Math.max(0, n - 1))
          throw new Error("Mutation failed to dispatch")
        } finally {
          mutationDepth -= 1
        }
        void pending
          .then((ok) => {
            if (!ok) toast.error("Action failed to complete.")
          })
          .catch(() => {
            toast.error("Action failed to complete.")
          })
          .finally(() => {
            setPendingMutations((n) => Math.max(0, n - 1))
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

  const shouldAnimateSlot = (slotId: string) => {
    if (props.streaming) {
      arrivedWhileStreaming.add(slotId)
      return true
    }
    return arrivedWhileStreaming.has(slotId)
  }

  const hasModifiedState = createMemo(() => {
    void stateTick()
    void parseResult()
    return declaredStateKeys.length > 0 && Object.keys(computeChangedState(store.getSnapshot())).length > 0
  })

  const resetAllState = () => {
    if (declaredStateKeys.length === 0) return
    userEditedKeys.clear()
    hydrating = true
    try {
      for (const k of declaredStateKeys) {
        store.set(k, lastDefaults[k])
      }
      lastKnownSnapshot = { ...store.getSnapshot() }
    } finally {
      hydrating = false
    }
    setStateTick((t) => t + 1)
    syncVisualContext()
    schedulePersist()
  }

  const cardPersistenceKey = createMemo(() => {
    const res = parseResult()
    if (props.streaming || !res) return null
    return activeStorageKey ?? heightKey()
  })

  const makeCtx = (
    inCardFlag: boolean,
    paletteFn: () => SurfacePalette | undefined = rootPalette,
  ): OpenUIRenderContext => {
    const localCtx: OpenUIRenderContext = {
      palette: paletteFn,
      streaming: () => Boolean(props.streaming),
      inCard: () => inCardFlag,
      storageKey: cardPersistenceKey,
      isMutationPending: () => pendingMutations() > 0,
      reportStepsProgress: (stepsTitle, done, total) => {
        const key = cardPersistenceKey() ?? heightKey()
        if (lastVisualKey && lastVisualKey !== key) {
          deleteVisualState(props.sessionId, lastVisualKey)
        }
        lastVisualKey = key
        reportVisualStepsDelta(props.sessionId, key, lastCardTitle, stepsTitle, done, total)
      },
      resolveField,
      runAction,
      onSend: (text) => props.onSend?.(text),
      copiedTarget,
      renderValue: (valueOrGetter) => renderValueWith(valueOrGetter, localCtx),
    }
    return localCtx
  }

  const renderCardSurface = (getNode: () => ElementNode, isRootCard: boolean): JSX.Element => {
    const title = createMemo(() => asString(getNode().props.title))
    const sources = createMemo(() => parseSources(getNode().props.sources))
    const cardPalette = createMemo(() => normalizePalette(getNode().props.palette))
    const cardSwatches = createMemo(() => {
      void themeTick()
      const p = cardPalette()
      return p ? readSurfaceThemeTokens(p).palette : undefined
    })
    const cardChildren = createMemo<readonly ElementNode[]>(() => {
      const raw = getNode().props.children
      return Array.isArray(raw) ? raw.filter(isElementNode) : []
    })
    const cardChildIds = createMemo<readonly string[]>(
      () => cardChildren().map((child, idx) => child.statementId ?? child.componentId ?? `slot-${idx}`),
      { equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]) },
    )
    const cardChildrenById = createMemo(() => {
      const map = new Map<string, ElementNode>()
      cardChildren().forEach((child, idx) => {
        map.set(child.statementId ?? child.componentId ?? `slot-${idx}`, child)
      })
      return map
    })
    const cardCtx = makeCtx(true, () => cardPalette() ?? rootPalette())
    const showStatus = () => isRootCard && (props.streaming || hasLiveQueries() || hasModifiedState())

    return (
      <div
        data-openui-surface=""
        class="group/card flex min-w-0 max-w-full flex-col gap-3.5 rounded-2xl bg-surface-panel p-4 shadow-sm"
        style={
          cardSwatches()
            ? {
                "--surface-accent": cardSwatches()![0],
                "--surface-accent-2": cardSwatches()![1] ?? cardSwatches()![0],
                "--surface-accent-3": cardSwatches()![2] ?? cardSwatches()![0],
              }
            : undefined
        }
      >
        <Show when={title() || showStatus()}>
          <div class="flex items-center justify-between gap-2">
            <Show when={title()} fallback={<span />}>
              <h3 class="min-w-0 truncate text-body font-semibold tracking-tight text-primary">{title()}</h3>
            </Show>
            <Show when={showStatus()}>
              <div class="flex shrink-0 items-center gap-1.5">
                <Show when={!props.streaming && hasModifiedState()}>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-muted"
                    class="h-6 gap-1 rounded-md px-1.5 text-2xs opacity-0 transition-opacity duration-snap group-hover/card:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                    onClick={resetAllState}
                  >
                    <Icon name="arrow-clockwise" class="size-3" />
                    <span>Reset</span>
                  </Button>
                </Show>
                <Show when={props.streaming}>
                  <span class="tk-shim rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-2xs font-medium">Streaming</span>
                </Show>
                <Show when={!props.streaming && hasLiveQueries()}>
                  <span class="inline-flex items-center gap-1.5 rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-2xs font-medium text-secondary">
                    <span class={cn("size-1.5 rounded-full", queryError() ? "bg-danger" : isQueryLoading() ? "bg-warning" : "bg-success")} />
                    <span>{queryError() ? "Offline" : isQueryLoading() ? "Updating" : "Live"}</span>
                  </span>
                  <IconButton
                    label="Refresh live data"
                    size="icon-xs"
                    onClick={() => {
                      setQueryErrors({})
                      queryManager.invalidate()
                    }}
                  >
                    <Icon name="arrow-clockwise" class="size-3.5" />
                  </IconButton>
                </Show>
              </div>
            </Show>
          </div>
        </Show>

        <Show when={isRootCard && queryError()}>
          {(err) => (
            <div role="alert" class="flex items-center justify-between gap-2 rounded-lg bg-tint-yellow px-3 py-2 text-caption text-warning">
              <span class="min-w-0 truncate">{`Live data unavailable: ${err()}`}</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                class="h-6 shrink-0 px-2 text-caption text-warning hover:bg-fill-ghost-hover"
                onClick={() => {
                  setQueryErrors({})
                  queryManager.invalidate()
                }}
              >
                Retry
              </Button>
            </div>
          )}
        </Show>

        {/* Keyed by the id itself: a slot keeps its node, its memo and its entrance for as long as its id is in the card. */}
        <For each={cardChildIds()} keyed>
          {(slotId) => {
            const animate = shouldAnimateSlot(slotId)
            const child = createMemo(() => cardChildrenById().get(slotId), { equals: rendersSame })
            return (
              <Show when={child()}>
                {(resolved) => (
                  <div class={cn("min-w-0 max-w-full", animate && "tk-viz-in")}>
                    <OpenUINodeView node={resolved()} ctx={cardCtx} />
                  </div>
                )}
              </Show>
            )
          }}
        </For>

        <Show when={sources().length > 0}>
          <footer class="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-caption text-secondary">
            <span class="font-medium text-secondary">Sources</span>
            <For each={sources()} keyed={false}>
              {(src, idx) => (
                <Show
                  when={src().url}
                  fallback={
                    <span class="inline-flex items-center gap-1">
                      <span class="font-mono text-2xs opacity-70">[{idx + 1}]</span>
                      <span>{src().sourceName ? `${src().sourceName} · ${src().title}` : src().title}</span>
                    </span>
                  }
                >
                  {(href) => (
                    <a
                      href={href()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1 text-secondary transition-colors duration-snap hover:text-primary"
                    >
                      <span class="font-mono text-2xs opacity-70">[{idx + 1}]</span>
                      <span>{src().sourceName ?? src().title}</span>
                      <Icon name="arrow-square-out" class="size-3 opacity-60" />
                    </a>
                  )}
                </Show>
              )}
            </For>
          </footer>
        </Show>
      </div>
    )
  }

  const renderByType = (typeName: string, getNode: () => ElementNode, activeCtx: OpenUIRenderContext): JSX.Element => {
    if (typeName === "Card") {
      return renderCardSurface(getNode, false)
    }
    const display = renderDisplayNode(typeName, getNode, activeCtx)
    if (display !== undefined) return display
    const interactive = renderInteractiveNode(typeName, getNode, activeCtx)
    if (interactive !== undefined) return interactive
    return null
  }

  const OpenUINodeView = (viewProps: { node: ElementNode; ctx: OpenUIRenderContext }): JSX.Element => {
    const memoNode = createMemo(() => viewProps.node, { equals: rendersSame })
    const typeName = createMemo(() => memoNode().typeName)
    return (
      <Show when={typeName()} keyed>
        {(name) => renderByType(name, memoNode, viewProps.ctx)}
      </Show>
    )
  }

  const renderValueWith = (valueOrGetter: unknown, activeCtx: OpenUIRenderContext): JSX.Element => {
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
          if (k === "text") return <span class="wrap-anywhere text-body text-primary">{String(resolve())}</span>
          if (k === "array") {
            const list = createMemo(() => {
              const v = resolve()
              return Array.isArray(v) ? v : []
            })
            return (
              <For each={list()} keyed={false}>
                {(item) => renderValueWith(item, activeCtx)}
              </For>
            )
          }
          return <OpenUINodeView node={resolve() as ElementNode} ctx={activeCtx} />
        }}
      </Show>
    )
  }

  const rootCtx = makeCtx(false)
  const rootIsCard = createMemo(() => evaluatedRoot()?.typeName === "Card")

  return (
    <Show
      when={evaluatedRoot()}
      fallback={
        <Show
          when={!props.streaming && props.code.trim().length > 0}
          fallback={<OpenUICardSkeleton id={layoutKey()} height={readCachedHeight(layoutKey())} wide={wide()} />}
        >
          <div
            data-openui-error=""
            class="flex w-full max-w-136 min-w-0 flex-col gap-2.5 rounded-2xl bg-surface-panel p-4 shadow-sm"
          >
            <div class="flex items-center justify-between gap-3">
              <div class="flex min-w-0 flex-col gap-0.5">
                <span class="text-body font-medium text-primary">Couldn&apos;t render visual</span>
                <span class="text-caption text-secondary">The generated OpenUI block contained invalid syntax.</span>
              </div>
              <Show when={props.onSend}>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => props.onSend?.("Fix the syntax error in that OpenUI visual and re-render it cleanly.")}
                >
                  Fix visual
                </Button>
              </Show>
            </div>
            <details class="text-caption text-secondary">
              <summary class="cursor-pointer select-none hover:text-primary">Show source</summary>
              <pre class="mt-2 max-h-48 overflow-auto rounded-lg bg-code p-2.5 font-mono text-caption text-primary">
                <code>{props.code}</code>
              </pre>
            </details>
          </div>
        </Show>
      }
    >
      {(root) => (
        <section
          ref={(el) => setSectionEl(el)}
          data-openui-card=""
          data-openui-streaming={props.streaming ? "true" : undefined}
          class={cn(
            "flex w-full min-w-0 flex-col gap-3 overflow-x-clip [contain:layout_style]",
            openuiWidthClass(wide()),
            wasStreamingAtMount && "tk-viz-in",
          )}
          style={
            paletteSwatches()
              ? {
                  "--surface-accent": paletteSwatches()![0],
                  "--surface-accent-2": paletteSwatches()![1] ?? paletteSwatches()![0],
                  "--surface-accent-3": paletteSwatches()![2] ?? paletteSwatches()![0],
                }
              : undefined
          }
        >
          <Show
            when={rootIsCard()}
            fallback={
              <>
                <Show when={props.streaming || hasLiveQueries() || hasModifiedState()}>
                  <div class="flex items-center justify-end gap-1.5 px-0.5">
                    <Show when={!props.streaming && hasModifiedState()}>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost-muted"
                        class="h-6 gap-1 rounded-md px-1.5 text-2xs"
                        onClick={resetAllState}
                      >
                        <Icon name="arrow-clockwise" class="size-3" />
                        <span>Reset</span>
                      </Button>
                    </Show>
                    <Show when={props.streaming}>
                      <span class="tk-shim rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-2xs font-medium">Streaming</span>
                    </Show>
                    <Show when={!props.streaming && hasLiveQueries()}>
                      <span class="inline-flex items-center gap-1.5 rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-2xs font-medium text-secondary">
                        <span class={cn("size-1.5 rounded-full", queryError() ? "bg-danger" : isQueryLoading() ? "bg-warning" : "bg-success")} />
                        <span>{queryError() ? "Offline" : isQueryLoading() ? "Updating" : "Live"}</span>
                      </span>
                      <IconButton
                        label="Refresh live data"
                        size="icon-xs"
                        onClick={() => {
                          setQueryErrors({})
                          queryManager.invalidate()
                        }}
                      >
                        <Icon name="arrow-clockwise" class="size-3.5" />
                      </IconButton>
                    </Show>
                  </div>
                </Show>
                <Show when={queryError()}>
                  {(err) => (
                    <div role="alert" class="flex items-center justify-between gap-2 rounded-lg bg-tint-yellow px-3 py-2 text-caption text-warning">
                      <span class="min-w-0 truncate">{`Live data unavailable: ${err()}`}</span>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        class="h-6 shrink-0 px-2 text-caption text-warning hover:bg-fill-ghost-hover"
                        onClick={() => {
                          setQueryErrors({})
                          queryManager.invalidate()
                        }}
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                </Show>
                <OpenUINodeView node={root()} ctx={rootCtx} />
              </>
            }
          >
            {renderCardSurface(root, true)}
          </Show>
        </section>
      )}
    </Show>
  )
}
