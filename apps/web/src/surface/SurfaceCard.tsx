import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import type { SurfaceAction, SurfaceDocument, SurfaceEventAction, SurfaceNodeType } from "@tock/protocol/surface"
import { Button } from "~/components/ui/button"
import { Skeleton } from "~/components/ui/skeleton"
import { toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { rpc } from "~/lib/rpc"
import { safeHref } from "~/lib/safe-href"
import { cn } from "~/lib/utils"
import { SurfaceNodeView, type SurfaceRenderContext } from "./nodes"
import { readSurfaceThemeTokens, useVizThemeTick } from "./rough-svg"
import {
  clearSurfaceDraft,
  collectSurfaceValues,
  isTargetPending,
  readDraftValue,
  resolveSurface,
  setSurfacePending,
  surfacePendingTarget,
  writeDraftValue,
} from "./store"
import { writeCachedHeight } from "./viz-cache"

interface PendingConfirm {
  readonly target: string
  readonly action: SurfaceEventAction
  readonly formFields?: readonly string[]
  readonly extraValues?: Readonly<Record<string, unknown>>
}

function StreamingTailBlueprint(props: { id: string; kind?: SurfaceNodeType }) {
  const kind = () => props.kind ?? "Chart"
  return (
    <div class="tk-viz-in rounded-lg bg-surface-panel p-4 shadow-sm">
      <Skeleton
        loading
        id={`surface-tail:${props.id}:${kind()}`}
        label="Streaming visual"
        contentClass="flex flex-col gap-3"
      >
        <div class="flex items-center justify-between">
          <div class="h-3.5 w-36 rounded-sm" skullet-block="" />
          <div class="h-3 w-20 rounded-sm" skullet-block="" />
        </div>
        <Show
          when={kind() === "Split"}
          fallback={
            <Show
              when={kind() === "Stats"}
              fallback={
                <div class="flex h-44 w-full items-end gap-3 pt-4">
                  <div class="h-20 flex-1 rounded-md" skullet-block="" />
                  <div class="h-32 flex-1 rounded-md" skullet-block="" />
                  <div class="h-24 flex-1 rounded-md" skullet-block="" />
                  <div class="h-36 flex-1 rounded-md" skullet-block="" />
                  <div class="h-28 flex-1 rounded-md" skullet-block="" />
                </div>
              }
            >
              <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div class="h-16 rounded-lg" skullet-block="" />
                <div class="h-16 rounded-lg" skullet-block="" />
                <div class="h-16 rounded-lg" skullet-block="" />
                <div class="h-16 rounded-lg" skullet-block="" />
              </div>
            </Show>
          }
        >
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="h-44 rounded-lg" skullet-block="" />
            <div class="h-44 rounded-lg" skullet-block="" />
          </div>
        </Show>
      </Skeleton>
    </div>
  )
}

export function SurfaceCard(props: {
  sessionId: string
  surface: SurfaceDocument
  onSend: (text: string) => void
}) {
  const current = createMemo(() => resolveSurface(props.surface))
  const pendingTarget = createMemo(() => surfacePendingTarget(current().id))
  // Only a closed surface disables all controls; individual actions show per-target pending state so the rest of the card stays live.
  const disabled = createMemo(() => current().status === "closed")
  const [confirming, setConfirming] = createSignal<PendingConfirm | null>(null)
  const [copiedTarget, setCopiedTarget] = createSignal<string | null>(null)
  const themeTick = useVizThemeTick()
  let sectionEl: HTMLElement | undefined
  let confirmEl: HTMLDivElement | undefined
  let copyTimer: ReturnType<typeof setTimeout> | undefined

  onCleanup(() => {
    if (copyTimer !== undefined) clearTimeout(copyTimer)
  })

  // Key top-level layout slots by stable node ID so streaming updates never remount existing Charts/Sketches or replay .tk-viz-in.
  const layoutIds = createMemo<readonly string[]>(
    () => current().layout.map((node) => node.id),
    {
      equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
    },
  )
  const layoutById = createMemo(() => {
    const map = new Map<string, SurfaceDocument["layout"][number]>()
    for (const node of current().layout) map.set(node.id, node)
    return map
  })
  const arrivedWhileStreaming = new Set<string>()
  const wasStreamingAtMount = Boolean(props.surface.streaming)

  const paletteSwatches = createMemo(() => {
    void themeTick()
    const tokens = readSurfaceThemeTokens(current().palette)
    return tokens.palette
  })

  createEffect(
    () => confirming(),
    (pending) => {
      if (!pending || !confirmEl) return
      confirmEl.scrollIntoView({ block: "nearest" })
      confirmEl.focus()
    },
  )

  onSettled(() => {
    if (!sectionEl) return
    const record = () => {
      const box = sectionEl?.getBoundingClientRect()
      if (box && box.height > 32) writeCachedHeight(`surface:${current().id}`, box.height, box.width)
    }
    record()
    const ro = new ResizeObserver(record)
    ro.observe(sectionEl)
    return () => ro.disconnect()
  })

  const executeEvent = async (
    target: string,
    action: SurfaceEventAction,
    formFields?: readonly string[],
    extraValues?: Readonly<Record<string, unknown>>,
  ) => {
    const surf = current()
    if (surf.status === "closed" || isTargetPending(surf.id, target)) return
    const fields = action.fields ?? formFields ?? []
    const values = { ...collectSurfaceValues(surf, fields), ...extraValues }
    setConfirming(null)
    setSurfacePending(surf.id, target)
    try {
      const res = (await rpc.call("surface.action", {
        sessionId: props.sessionId,
        surfaceId: surf.id,
        version: surf.version,
        target,
        values,
      })) as { ok?: boolean; error?: string }
      if (res?.ok) {
        clearSurfaceDraft(surf.id)
      } else {
        toast.error(res?.error ?? "Couldn't submit that action.")
      }
    } catch {
      toast.error("Couldn't submit that action.")
    } finally {
      setSurfacePending(surf.id, null)
    }
  }

  const handleAction = (
    target: string,
    action: SurfaceAction,
    formFields?: readonly string[],
    extraValues?: Readonly<Record<string, unknown>>,
  ) => {
    if (action.kind === "copy") {
      void navigator.clipboard?.writeText(action.text).then(
        () => {
          setCopiedTarget(target)
          if (copyTimer !== undefined) clearTimeout(copyTimer)
          copyTimer = setTimeout(() => {
            setCopiedTarget((cur) => (cur === target ? null : cur))
          }, behavior.ackMs)
        },
        () => toast.error("Couldn't copy text."),
      )
      return
    }
    if (action.kind === "link") {
      // The URL is the model's: only a web address or one of Tock's own files opens, never javascript: or data:.
      const safe = safeHref(action.url)
      if (safe) window.open(safe, "_blank", "noopener,noreferrer")
      else toast.error("That link can’t be opened.")
      return
    }
    if (current().status === "closed") return
    if (action.kind === "set") {
      writeDraftValue(current().id, action.path, action.value)
      return
    }
    if (action.kind === "toggle") {
      const cur = Boolean(readDraftValue(current(), action.path))
      writeDraftValue(current().id, action.path, !cur)
      return
    }
    if (action.kind === "say") {
      props.onSend(action.text)
      return
    }
    if (action.confirm) {
      setConfirming({ target, action, formFields, extraValues })
      return
    }
    void executeEvent(target, action, formFields, extraValues)
  }

  const ctx: SurfaceRenderContext = {
    surface: current,
    disabled,
    pendingTarget,
    copiedTarget,
    onAction: handleAction,
  }

  const shouldAnimateNode = (nodeId: string) => {
    if (current().streaming) {
      arrivedWhileStreaming.add(nodeId)
      return true
    }
    return arrivedWhileStreaming.has(nodeId)
  }

  return (
    <section
      ref={(el) => (sectionEl = el)}
      class={cn(
        "flex w-full max-w-190 min-w-0 flex-col gap-3 overflow-x-clip [contain:layout_style]",
        wasStreamingAtMount && "tk-viz-in",
      )}
      style={{
        "--surface-accent": paletteSwatches()[0],
        "--surface-accent-2": paletteSwatches()[1] ?? paletteSwatches()[0],
        "--surface-accent-3": paletteSwatches()[2] ?? paletteSwatches()[0],
      }}
      data-surface-id={current().id}
      data-surface-version={current().version}
      data-surface-streaming={current().streaming ? "true" : undefined}
    >
      <Show when={current().title || current().status === "closed" || current().streaming || current().palette}>
        <div class="flex items-center justify-between gap-2 px-0.5">
          <div class="flex min-w-0 items-center gap-2">
            <span class="flex shrink-0 items-center gap-0.5" aria-hidden="true">
              <span class="size-2 rounded-full bg-(--surface-accent)" />
              <span class="size-2 rounded-full bg-(--surface-accent-2) opacity-80" />
              <span class="size-2 rounded-full bg-(--surface-accent-3) opacity-60" />
            </span>
            <Show when={current().title}>
              <h3 class="truncate text-body font-semibold tracking-tight text-primary">{current().title}</h3>
            </Show>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <Show when={current().streaming}>
              <span class="tk-shim rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-caption font-medium">Live</span>
            </Show>
            <Show when={current().status === "closed"}>
              <span class="rounded-md bg-fill-ghost-hover px-1.5 py-0.5 text-caption text-secondary">Closed</span>
            </Show>
          </div>
        </div>
      </Show>

      <For each={layoutIds()}>
        {(nodeId) => {
          const animate = shouldAnimateNode(nodeId)
          const node = () => layoutById().get(nodeId)
          return (
            <Show when={node()}>
              {(resolved) => (
                <div class={cn("min-w-0 max-w-full", animate && "tk-viz-in")}>
                  <SurfaceNodeView node={resolved()} ctx={ctx} />
                </div>
              )}
            </Show>
          )
        }}
      </For>

      <Show when={current().streaming && (current().pendingTail || current().layout.length === 0)}>
        <StreamingTailBlueprint id={current().id} kind={current().pendingTail} />
      </Show>

      <Show when={confirming()}>
        {(pending) => (
          <div
            ref={(el) => (confirmEl = el)}
            role="status"
            aria-live="assertive"
            tabindex="-1"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation()
                setConfirming(null)
              }
            }}
            class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-tint-yellow px-3 py-2 text-body text-warning outline-none focus-visible:ring-2 focus-visible:ring-fill-accent"
          >
            <span class="min-w-0 flex-1 font-medium">{pending().action.confirm}</span>
            <div class="flex shrink-0 items-center gap-1.5">
              <Button size="xs" variant="ghost" onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button
                size="xs"
                variant="default"
                onClick={() => void executeEvent(pending().target, pending().action, pending().formFields, pending().extraValues)}
              >
                Confirm
              </Button>
            </div>
          </div>
        )}
      </Show>
    </section>
  )
}
