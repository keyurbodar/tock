import { createMemo, For, Show } from "solid-js"
import type { SurfaceAction, SurfaceDocument } from "@tock/protocol/surface"
import { rpc } from "~/lib/rpc"
import { toast } from "~/components/ui/toast"
import { SurfaceNodeView, type SurfaceRenderContext } from "./nodes"
import {
  clearSurfaceDraft,
  collectSurfaceValues,
  isSurfacePending,
  resolveSurface,
  setSurfacePending,
} from "./store"

export function SurfaceCard(props: {
  sessionId: string
  surface: SurfaceDocument
  onSend: (text: string) => void
}) {
  const current = createMemo(() => resolveSurface(props.surface))
  const disabled = createMemo(() => current().status === "closed" || isSurfacePending(current().id))

  const handleAction = async (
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
    const surf = current()
    if (surf.status === "closed" || isSurfacePending(surf.id)) return
    const fields = action.fields ?? formFields ?? []
    const values = { ...collectSurfaceValues(surf, fields), ...extraValues }
    setSurfacePending(surf.id, true)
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
      setSurfacePending(surf.id, false)
    }
  }

  const ctx: SurfaceRenderContext = {
    surface: current,
    disabled,
    onAction: (target, action, formFields, extraValues) => void handleAction(target, action, formFields, extraValues),
  }

  return (
    <section
      class="flex w-full max-w-190 min-w-0 flex-col gap-2.5"
      data-surface-id={current().id}
      data-surface-version={current().version}
    >
      <Show when={current().title}>
        <div class="flex items-center justify-between gap-2">
          <h3 class="truncate text-sm font-medium text-fg-strong">{current().title}</h3>
          <Show when={current().status === "closed"}>
            <span class="rounded-6 bg-wash px-1.5 py-0.5 text-xs text-fg-muted">Closed</span>
          </Show>
        </div>
      </Show>
      <For each={current().layout}>{(node) => <SurfaceNodeView node={node} ctx={ctx} />}</For>
    </section>
  )
}
