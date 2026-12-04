import type { JSX } from "@solidjs/web"
import { cn } from "~/lib/utils"

/** t3code's Empty (t3code:components/ui/empty.tsx), its three sizes and parts, in Solid. */
type Part = { class?: string; children?: JSX.Element }

const emptySizeClassName = {
  compact:
    "min-h-64 gap-4 p-6 md:p-10 [&_[data-slot=empty-media]]:mb-0 [&_[data-slot=empty-title]]:text-large [&_[data-slot=empty-title]]:leading-6 [&_[data-slot=empty-description]]:text-small [&_[data-slot=empty-description]]:leading-[1.125rem]",
  default: "gap-6 p-6 md:p-12",
  hero: "gap-6 p-6 md:p-12 [&_[data-slot=empty-title]]:text-title2 sm:[&_[data-slot=empty-title]]:text-title1",
} as const

export function Empty(props: Part & { size?: keyof typeof emptySizeClassName }) {
  return <div data-slot="empty" class={cn("flex min-w-0 flex-1 flex-col items-center justify-center text-balance text-center", emptySizeClassName[props.size ?? "default"], props.class)} >{props.children}</div>
}

export function EmptyHeader(props: Part) {
  return <div data-slot="empty-header" class={cn("flex max-w-sm flex-col items-center text-center", props.class)} >{props.children}</div>
}

export function EmptyMedia(props: Part) {
  return <div data-slot="empty-media" data-variant="default" class={cn("relative mb-6 flex shrink-0 items-center justify-center bg-transparent [&_svg]:pointer-events-none [&_svg]:shrink-0", props.class)} >{props.children}</div>
}

export function EmptyTitle(props: Part) {
  return <div data-slot="empty-title" class={cn("font-semibold text-title3", props.class)} >{props.children}</div>
}

export function EmptyDescription(props: Part) {
  return (
    <div
      data-slot="empty-description"
      class={cn("text-labelMuted text-small [&>a:hover]:text-labelLink [&>a]:underline [&>a]:underline-offset-4 [[data-slot=empty-title]+&]:mt-1 [[data-slot=empty-description]+&]:mt-1", props.class)}
    >
      {props.children}
    </div>
  )
}

export function EmptyContent(props: Part) {
  return <div data-slot="empty-content" class={cn("flex w-full min-w-0 max-w-sm flex-col items-center gap-4 text-balance text-small", props.class)} >{props.children}</div>
}
