export type OrbStatus = "working" | "thinking" | "needs" | "failed" | "done"
export type OrbSize = "row" | "corner"

/**
 * A chat's or a step's status as a CDS status mark: an arc that turns while it works (blue) or thinks (violet), an
 * amber ring holding a dot while it waits on you, a red disc with a cross when it failed and a green disc with a check
 * when it finished. `corner` sits the mark on a small tile. Decorative unless `label` names it.
 */
export function Orb(props: { status: OrbStatus; size?: OrbSize; label?: string; class?: string }) {
  return (
    <span
      class={props.class ? `tds-orb ${props.class}` : "tds-orb"}
      data-status={props.status}
      data-size={props.size ?? "row"}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      <svg viewBox="0 0 12 12">
        {props.status === "working" || props.status === "thinking" ? (
          <>
            <circle class="tds-orb-track" cx="6" cy="6" r="4.5" />
            <path class="tds-orb-arc" d="M6 1.5a4.5 4.5 0 0 1 4.5 4.5" />
          </>
        ) : props.status === "needs" ? (
          <>
            <circle class="tds-orb-ring" cx="6" cy="6" r="4.5" />
            <circle class="tds-orb-dot" cx="6" cy="6" r="1.75" />
          </>
        ) : (
          <>
            <circle class="tds-orb-disc" cx="6" cy="6" r="5.5" />
            <path class="tds-orb-glyph" d={props.status === "failed" ? "M4 4l4 4M8 4l-4 4" : "M3.6 6.2l1.6 1.6 3.2-3.4"} />
          </>
        )}
      </svg>
    </span>
  )
}
