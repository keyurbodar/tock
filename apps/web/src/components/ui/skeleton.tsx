import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "~/lib/utils"

/** t3code's Skeleton (t3code:components/ui/skeleton.tsx): Linear's loading pulse (animate-pulse) per bar. */
const skeletonVariants = cva("bg-labelMuted/15 motion-safe:animate-pulse", {
  variants: {
    shape: {
      block: "rounded-4",
      card: "rounded-8",
      pill: "rounded-rounded",
    },
  },
  defaultVariants: { shape: "block" },
})

export function Skeleton(props: VariantProps<typeof skeletonVariants> & { class?: string }) {
  return <div data-slot="skeleton" aria-hidden="true" class={cn(skeletonVariants({ shape: props.shape }), props.class)} />
}
