import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { measureBones, type Bone } from "~/lib/skeleton-bones"
import { cn } from "~/lib/utils"

/** dur-base: a load faster than this shows no skeleton at all. */
const SKELETON_HOLD_MS = 150

/** A bone's radius role, in the design's radius tokens. */
const RADIUS: Record<string, string> = {
  text: "var(--yk-radius-control)",
  icon: "var(--yk-radius-card)",
  round: "var(--yk-radius-full)",
}

/** Loading while `data` is null or undefined (or `loading` is set); `sample` stands in to draw the skeleton. */
export interface SkeletonProps<T> {
  readonly data: T | null | undefined
  readonly sample: T
  readonly loading?: boolean
  /** Read to screen readers while loading, in the skeleton's place ("Loading routines"). */
  readonly label: string
  readonly className?: string
  readonly style?: CSSProperties
  readonly children: (data: T) => ReactNode
}

/**
 * The loading skeleton (design: Yuki-skeleton). While loading, the real component renders from `sample` with its ink
 * taken away: surfaces keep their colour, and bars measured from the sample (skeleton-bones.ts) sweep where its text,
 * icons, avatars and images sit. When the data lands the bars fade out and the content's ink comes in over dur-base.
 */
export function Skeleton<T>({ data, sample, loading, label, className, style, children }: SkeletonProps<T>) {
  const waiting = loading === true || data === null || data === undefined
  const frame = useRef<HTMLDivElement>(null)
  const [bones, setBones] = useState<readonly Bone[]>([])
  const [revealed, setRevealed] = useState(!waiting)
  const [held, setHeld] = useState(waiting)
  if (waiting && revealed) setRevealed(false)

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- holds the skeleton back for dur-base so a load that beats it never shows one
  useEffect(() => {
    if (!held) return
    const timer = window.setTimeout(() => setHeld(false), SKELETON_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [held])

  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- measures the sample's laid-out text, icons and media into bars, again whenever its box resizes
  useLayoutEffect(() => {
    const node = frame.current
    if (!waiting || held || !node) return
    const measure = () => setBones(measureBones(node, node.getBoundingClientRect()))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [waiting, held])

  if (!waiting && held) setHeld(false)
  if (!waiting && !revealed && (bones.length === 0 || held)) setRevealed(true)
  const state = waiting ? (held ? "hold" : "on") : revealed ? undefined : "reveal"

  return (
    <div ref={frame} className={cn("relative", className)} style={style} {...(state ? { "data-skeleton": state } : {})} aria-busy={waiting || undefined}>
      <div className="contents" {...(waiting ? { inert: true, "aria-hidden": true } : {})}>
        {children(waiting ? sample : data)}
      </div>
      {waiting ? <span className="sr-only">{label}</span> : null}
      {bones.length > 0 && !revealed && !held ? (
        <div
          aria-hidden="true"
          className="skeleton-bones"
          {...(waiting ? {} : { "data-leaving": "" })}
          onTransitionEnd={() => {
            if (waiting) return
            setBones([])
            setRevealed(true)
          }}
        >
          {bones.map((bone, index) => (
            <i
              key={index}
              style={{ left: bone.x, top: bone.y, width: bone.w, height: bone.h, borderRadius: RADIUS[bone.radius] ?? bone.radius }}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
