import type { JSX } from "@solidjs/web"
import { Button as Base } from "@ui-sdk/solid/button"

/**
 * Follow-up chips (Tock's feature on Capy's chip metrics, CDS Filter chips): 28px secondary-ground pills with a 16px glyph,
 * rising in one after another at Capy's reveal timing. --i on each chip staggers it.
 */
export function FollowupRow(props: { label: string; children: JSX.Element; ref?: (el: HTMLDivElement) => void }) {
  return (
    <div ref={props.ref} role="group" aria-label={props.label} class="group/followups flex min-w-0 flex-wrap items-center gap-2">
      {props.children}
    </div>
  )
}

const chip =
  "inline-flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-rounded border-0 bg-controlSecondary px-3 text-small font-medium text-controlSecondaryLabel transition-[background-color,color,opacity,translate] duration-(--speed-regularTransition) ease-out-quint [transition-delay:calc(var(--i,0)*var(--speed-quickTransition))] starting:translate-y-1 starting:opacity-0 hover:bg-controlSecondaryHover active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-focusColor outline-none"

export function FollowupChip(props: { index: number; icon: JSX.Element; label: string; description?: string; onClick: () => void }) {
  return (
    <Base style={{ "--i": props.index }} class={chip} aria-description={props.description} onClick={() => props.onClick()}>
      <span class="flex size-4 flex-none items-center justify-center" aria-hidden="true">
        {props.icon}
      </span>
      <span class="min-w-0 truncate">{props.label}</span>
    </Base>
  )
}
