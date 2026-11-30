import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "~/lib/utils"

/** t3code's Skeleton (t3code:components/ui/skeleton.tsx): one stepped opacity breath (animate-skeleton) per bar. */
const skeletonVariants = cva("bg-muted-foreground/15 motion-safe:animate-skeleton", {
  variants: {
    shape: {
      block: "rounded-sm",
      card: "rounded-lg",
      pill: "rounded-full",
    },
  },
  defaultVariants: { shape: "block" },
})

export function Skeleton(props: VariantProps<typeof skeletonVariants> & { class?: string }) {
  return <div data-slot="skeleton" aria-hidden="true" class={cn(skeletonVariants({ shape: props.shape }), props.class)} />
}
