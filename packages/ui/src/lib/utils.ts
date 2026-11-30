import { cx, type CxOptions } from "class-variance-authority"
import { extendTailwindMerge } from "tailwind-merge"

/**
 * t3code's cn() (t3code:apps/web/src/lib/utils.ts @f0a25747): class lists joined with cva's cx and conflicts resolved by
 * tailwind-merge, so a caller's class wins over a component's default instead of both landing on the element.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ["2xs", "3xs", "4xs", "5xs"] },
    classGroups: { "bg-image": [{ bg: ["composer-seam-below", "composer-seam-above"] }] },
  },
})

export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs))
}
