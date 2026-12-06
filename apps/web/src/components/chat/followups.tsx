import type { JSX } from "@solidjs/web"
import { Pressable } from "~/components/ui/button"

/** Follow-up chips (Tock's feature on Capy's chip metrics, CDS Filter chips): 28px secondary-ground pills with a 16px glyph. */
export function FollowupRow(props: { label: string; children: JSX.Element; ref?: (el: HTMLDivElement) => void }) {
  return (
    <div ref={props.ref} role="group" aria-label={props.label} class="group/followups flex min-w-0 flex-wrap items-center gap-2">
      {props.children}
    </div>
  )
}

const chip =
  "inline-flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-full bg-fill-control px-3 text-body font-medium text-primary transition-[background-color,color,scale] duration-snap ease-out hover:bg-fill-control-hover active:scale-(--tock-scale-press) focus-visible:ring-2 focus-visible:ring-fill-accent outline-none"

export function FollowupChip(props: { icon: JSX.Element; label: string; description?: string; onClick: () => void }) {
  return (
    <Pressable class={chip} aria-description={props.description} onClick={() => props.onClick()}>
      <span class="flex size-4 flex-none items-center justify-center" aria-hidden="true">
        {props.icon}
      </span>
      <span class="min-w-0 truncate">{props.label}</span>
    </Pressable>
  )
}
