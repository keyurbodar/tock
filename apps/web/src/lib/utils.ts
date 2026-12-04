import { cx, type CxOptions } from "class-variance-authority"
import { extendTailwindMerge } from "tailwind-merge"

/**
 * t3code's cn() (t3code:apps/web/src/lib/utils.ts @f0a25747): class lists joined with cva's cx and conflicts resolved by
 * tailwind-merge, so a caller's class wins over a component's default instead of both landing on the element.
 */
const twMerge = extendTailwindMerge({
  override: {
    theme: {
      text: ["tiny", "micro", "mini", "small", "regular", "large", "title3", "title2", "title1"],
      radius: ["2", "4", "6", "8", "12", "16", "24", "32", "rounded", "circle"],
      shadow: ["focus", "border", "low", "medium", "high", "inset"],
      ease: ["in-quad", "in-cubic", "in-quart", "in-quint", "in-expo", "in-circ", "out-quad", "out-cubic", "out-quart", "out-quint", "out-expo", "out-circ", "in-out-quad", "in-out-cubic", "in-out-quart", "in-out-quint", "in-out-expo", "in-out-circ"],
      font: ["regular", "monospace", "emoji"],
      tracking: ["title", "display", "regular", "small", "mini"],
    },
  },
})

export function cn(...inputs: CxOptions) {
  return twMerge(cx(inputs))
}
