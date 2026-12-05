import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import type { SurfaceAction, SurfaceDocument, SurfaceEventAction } from "@tock/protocol/surface"
import { Button } from "~/components/ui/button"
import { toast } from "~/components/ui/toast"
import { rpc } from "~/lib/rpc"
import { SurfaceNodeView, type SurfaceRenderContext } from "./nodes"
import {
  clearSurfaceDraft,
  collectSurfaceValues,
  isSurfacePending,
  resolveSurface,
  setSurfacePending,
  surfacePendingTarget,
} from "./store"

interface PendingConfirm {
  readonly target: string
  readonly action: SurfaceEventAction
  readonly formFields?: readonly string[]
  readonly extraValues?: Readonly<Record<string, unknown>>
}

export function SurfaceCard(props: {
  sessionId: string
  surface: SurfaceDocument
  onSend: (text: string) => void
}) {
  const current = createMemo(() => resolveSurface(props.surface))
  const pendingTarget = createMemo(() => surfacePendingTarget(current().id))
  const disabled = createMemo(() => current().status === "closed" || isSurfacePending(current().id))
  const [confirming, setConfirming] = createSignal<PendingConfirm | null>(null)
  let confirmEl: HTMLDivElement | undefined

  createEffect(
    () => confirming(),
    (pending) => {
      if (!pending || !confirmEl) return
      confirmEl.scrollIntoView({ block: "nearest" })
      confirmEl.focus()
    },
  )

  const executeEvent = async (
    target: string,
    action: SurfaceEventAction,
    formFields?: readonly string[],
    extraValues?: Readonly<Record<string, unknown>>,
  ) => {
    const surf = current()
    if (surf.status === "closed" || isSurfacePending(surf.id)) return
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
    if (action.kind === "link") {
      window.open(action.url, "_blank", "noopener,noreferrer")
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
    onAction: handleAction,
  }

  return (
    <section
      class="flex w-full max-w-190 min-w-0 flex-col gap-2.5"
      data-surface-id={current().id}
      data-surface-version={current().version}
    >
      <Show when={current().title || current().status === "closed"}>
        <div class="flex items-center justify-between gap-2">
          <Show when={current().title} fallback={<span />}>
            <h3 class="truncate text-sm font-medium text-fg-strong">{current().title}</h3>
          </Show>
          <Show when={current().status === "closed"}>
            <span class="rounded-6 bg-wash px-1.5 py-0.5 text-xs text-fg-muted">Closed</span>
          </Show>
        </div>
      </Show>
      <For each={current().layout}>{(node) => <SurfaceNodeView node={node} ctx={ctx} />}</For>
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
            class="flex flex-wrap items-center justify-between gap-2 rounded-8 bg-warning-tint px-3 py-2 text-sm text-warning outline-none focus-visible:ring-2 focus-visible:ring-focus"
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
