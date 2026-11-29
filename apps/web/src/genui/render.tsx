import { createContext, createEffect, createMemo, createSignal, createStore, Errored, For, onCleanup, onSettled, reconcile, Show, untrack, useContext, type Accessor } from "solid-js"
import { fit } from "@tock/ui/motion"
import { Dynamic, type JSX } from "@solidjs/web"
import {
  createDirectiveRegistry,
  createSpecStreamCompiler,
  createStateStore,
  evaluateVisibility,
  getByPath,
  resolveActionParam,
  resolveBindings,
  resolveElementProps,
  type ActionBinding,
  type PropResolutionContext,
  type Spec,
  type StateStore,
  type UIElement,
} from "@json-render/core"
import { genuiDirectives } from "@tock/protocol/genui/catalog"
import { registry } from "./components"
import "./genui.css"

/**
 * Tock's json-render renderer (vercel-labs/json-render, Solid 2): a spec streams in as JSONL patches inside a "spec"
 * fence; every complete line is applied the frame it arrives, and the element tree is a store reconciled by key, so an
 * element that already showed is never rebuilt and only what changed re-renders. New elements enter with the reply's
 * blur-in; the block around them glides to its new height (markdown's Grow), so nothing below jumps.
 *
 * Expressions ($state, $bindState, $item, $index, $cond, $template, and the standard directives $format, $math,
 * $concat, $count, $truncate, $pluralize, $join) resolve with json-render's own core, against a state store seeded from
 * the spec's state. Actions: setState, pushState and removeState change the card in place; send, copy and open are
 * Tock's (a follow-up message as you, the clipboard, a link).
 */

export interface Host {
  /** Sends a follow-up message in the chat the card is in. */
  send: (text: string) => void
}

export interface ElementProps {
  readonly element: UIElement
  readonly props: Record<string, unknown>
  readonly bindings: Record<string, string> | undefined
  readonly children: JSX.Element
  readonly emit: (event: string, target?: Element) => void
  readonly bound: (event: string) => boolean
  readonly set: (prop: string, value: unknown) => void
  /** Writes a state path directly (a checklist keeping its ticks at statePath). */
  readonly write: (path: string, value: unknown) => void
  /** Sends a follow-up as the owner (Choices, Visual's tock.send). */
  readonly send: (text: string) => void
  readonly live: boolean
}

interface Scope {
  readonly item?: unknown
  readonly index?: number
  readonly base?: string
}

const directives = createDirectiveRegistry(genuiDirectives)

interface Ctx {
  readonly spec: Spec
  readonly store: StateStore
  readonly version: Accessor<number>
  readonly host: Host
  readonly live: Accessor<boolean>
}
const GenCtx = createContext<Ctx>()
const ScopeCtx = createContext<Scope>({})

const EMPTY: Spec = { root: "", elements: {}, state: {} }

function resolveCtx(ctx: Ctx, scope: Scope): PropResolutionContext {
  ctx.version()
  return {
    stateModel: ctx.store.getSnapshot(),
    ...(scope.item !== undefined ? { repeatItem: scope.item } : {}),
    ...(scope.index !== undefined ? { repeatIndex: scope.index } : {}),
    ...(scope.base !== undefined ? { repeatBasePath: scope.base } : {}),
    directives,
  }
}

async function run(ctx: Ctx, scope: Scope, binding: ActionBinding, target?: Element) {
  const live = { ...resolveCtx(ctx, scope), stateModel: ctx.store.getSnapshot() }
  const params: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(binding.params ?? {})) params[key] = resolveActionParam(value, live)
  const path = typeof params.statePath === "string" ? params.statePath : undefined
  switch (binding.action) {
    case "setState":
      if (path) ctx.store.set(path, params.value)
      return
    case "pushState": {
      if (!path) return
      const list = (ctx.store.get(path) as unknown[] | undefined) ?? []
      ctx.store.set(path, [...list, params.value])
      if (typeof params.clearStatePath === "string") ctx.store.set(params.clearStatePath, "")
      return
    }
    case "removeState": {
      if (!path) return
      const list = (ctx.store.get(path) as unknown[] | undefined) ?? []
      ctx.store.set(path, list.filter((_, i) => i !== params.index))
      return
    }
    case "send":
      if (typeof params.text === "string" && params.text.trim()) ctx.host.send(params.text.trim())
      return
    case "copy":
      if (typeof params.text === "string") await navigator.clipboard.writeText(params.text)
      return
    case "open":
      if (typeof params.url === "string" && params.url.startsWith("https://")) open(params.url, "_blank", "noopener,noreferrer")
      return
    default:
      void target
  }
}

function Element(props: { id: string }) {
  const ctx = useContext(GenCtx)!
  const scope = useContext(ScopeCtx)
  const element = () => ctx.spec.elements[props.id]
  const rctx = () => resolveCtx(ctx, scope)
  const visible = createMemo(() => {
    const el = element()
    return !!el && (el.visible === undefined || evaluateVisibility(el.visible, rctx()))
  })
  const resolved = createMemo(() => {
    const el = element()
    return el ? resolveElementProps((el.props ?? {}) as Record<string, unknown>, rctx()) : {}
  })
  const bindings = createMemo(() => {
    const el = element()
    return el ? resolveBindings((el.props ?? {}) as Record<string, unknown>, rctx()) : undefined
  })
  const emit = (event: string, target?: Element) => {
    const binding = untrack(element)?.on?.[event]
    if (!binding) return
    void (async () => {
      for (const b of Array.isArray(binding) ? binding : [binding]) await run(ctx, scope, b, target)
    })().catch(() => undefined)
  }
  const bound = (event: string) => !!element()?.on?.[event]
  const set = (prop: string, value: unknown) => {
    const path = untrack(bindings)?.[prop]
    if (path) ctx.store.set(path, value)
  }
  const children = () => {
    const el = element()
    if (!el) return null
    if (el.repeat) return <Repeat element={el} />
    return <For each={el.children ?? []}>{(child) => <Element id={child} />}</For>
  }
  return (
    <Show when={visible() && element()}>
      {(el) => (
        <Errored fallback={() => null}>
          <Show when={registry[el().type]} fallback={null}>
            {(component) => (
              <Dynamic
                component={component()}
                element={el()}
                props={resolved()}
                bindings={bindings()}
                emit={emit}
                bound={bound}
                set={set}
                write={(path: string, value: unknown) => ctx.store.set(path, value)}
                send={(text: string) => ctx.host.send(text)}
                live={ctx.live()}
              >
                {children()}
              </Dynamic>
            )}
          </Show>
        </Errored>
      )}
    </Show>
  )
}

function Repeat(props: { element: UIElement }) {
  const ctx = useContext(GenCtx)!
  const scope = useContext(ScopeCtx)
  const path = () => {
    const raw = props.element.repeat!.statePath as unknown
    if (typeof raw === "string") return raw
    const item = (raw as { $item?: string } | undefined)?.$item
    return item && scope.base ? scope.base + "/" + item : ""
  }
  const items = createMemo(() => {
    ctx.version()
    const list = getByPath(ctx.store.getSnapshot(), path())
    return Array.isArray(list) ? list : []
  })
  const key = (item: unknown, i: number) => {
    const field = props.element.repeat!.key
    const value = field && item && typeof item === "object" ? (item as Record<string, unknown>)[field] : undefined
    return value === undefined ? String(i) : String(value)
  }
  return (
    <For each={items().map((item, i) => ({ item, i, k: key(item, i) }))} keyed={(entry) => entry.k}>
      {(entry) => (
        <ScopeCtx value={{ item: entry().item, index: entry().i, base: path() + "/" + entry().i }}>
          <For each={props.element.children ?? []}>{(child) => <Element id={child} />}</For>
        </ScopeCtx>
      )}
    </For>
  )
}

/** One spec fence. source is the fence body as it stands; live while the reply streams. */
export function GenUI(props: { source: string; live: boolean; host: Host }) {
  const [spec, setSpec] = createStore<Spec>(structuredClone(EMPTY))
  const compiler = createSpecStreamCompiler<Spec>(structuredClone(EMPTY))
  const store = createStateStore({})
  const [version, setVersion] = createSignal(0)
  const unsubscribe = store.subscribe(() => setVersion((n) => n + 1))
  onCleanup(unsubscribe)
  /** State the owner changed by hand is theirs: later state patches from the stream never overwrite it. */
  const touched = new Set<string>()
  const set = store.set.bind(store)
  store.set = (path: string, value: unknown) => {
    touched.add(path)
    set(path, value)
  }
  let consumed = 0
  createEffect(
    () => props.source,
    (source) => {
      if (source.length < consumed) {
        compiler.reset(structuredClone(EMPTY))
        consumed = 0
      }
      const delta = source.slice(consumed)
      consumed = source.length
      const { result, newPatches } = compiler.push(delta)
      // A finished fence may end without a newline: its last line is complete too.
      const next = untrack(() => props.live) ? result : compiler.getResult()
      if (!newPatches.length && next === result) return
      setSpec((draft) => reconcile(structuredClone(next) as Spec, "id")(draft))
      for (const [key, value] of Object.entries(next.state ?? {})) if (![...touched].some((path) => path === "/" + key || path.startsWith("/" + key + "/"))) set("/" + key, value)
    },
  )
  const ctx: Ctx = { spec, store, version, host: props.host, live: () => props.live }
  let clip: HTMLDivElement | undefined
  let inner: HTMLDivElement | undefined
  let sized: ReturnType<typeof fit> | undefined
  onSettled(() => void (clip && inner && (sized = fit(clip, inner))))
  onCleanup(() => sized?.stop())
  return (
    <GenCtx value={ctx}>
      {/* The card glides to every new height (a tab, a toggle, a section opening), never snaps. */}
      <div ref={(el) => (clip = el)} class="tds-fit">
        <div ref={(el) => (inner = el)} class="tds-gen" data-live={props.live ? "" : undefined}>
          <Show when={spec.root && spec.elements[spec.root]}>
            <Element id={spec.root} />
          </Show>
        </div>
      </div>
    </GenCtx>
  )
}

export default GenUI
