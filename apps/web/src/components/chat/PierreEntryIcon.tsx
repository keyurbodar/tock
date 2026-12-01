import { createSignal, Show } from "solid-js"
import { cn } from "~/lib/utils"
import { Icon } from "~/components/ui/icon"

/**
 * t3code:apps/web/src/components/chat/PierreEntryIcon.tsx: a file's Pierre icon from the shared sprite, coloured by its
 * token. t3code imports @pierre/trees with the app; Tock loads the resolver and the sprite (@tock/client
 * timeline/pierre-icons, t3code:apps/web/src/pierre-icons.ts) as one chunk right after start, so the first paint never
 * waits on it. Until it lands an icon keeps its size-4 box empty. A colour is t3code's light/dark pair as light-dark().
 */
type Pierre = typeof import("./pierreIcons")
const [pierre, setPierre] = createSignal<Pierre>()
void import("./pierreIcons").then((module) => {
  module.ensurePierreIconSprite()
  setPierre(() => module)
})

/** The loaded resolver (undefined until the chunk lands), for chip hues and code-block titles. */
export const pierreIcons = pierre


export function PierreEntryIcon(props: { pathValue: string; kind?: "file" | "directory"; mimeType?: string; class?: string }) {
  const icon = () => pierre()?.resolvePierreIconForEntry(props.pathValue, props.kind ?? "file", props.mimeType)
  return (
    <Show when={pierre()} fallback={<span aria-hidden="true" class={cn("size-4 shrink-0", props.class)} />}>
      <Show when={icon()} fallback={<Icon name={props.kind === "directory" ? "folder-simple" : "file"} class={cn("size-4 text-icon-muted", props.class)} />}>
        {(resolved) => {
          const colors = () => pierre()!.ICON_COLORS[resolved().token ?? "default"] ?? pierre()!.ICON_COLORS.default!
          return (
            <svg aria-hidden="true" data-pierre-icon={resolved().name} data-icon-token={resolved().token} class={cn("size-4 shrink-0", props.class)} style={{ color: `light-dark(${colors()[0]}, ${colors()[1]})` }} viewBox="0 0 16 16">
              <use href={"#" + resolved().name} />
            </svg>
          )
        }}
      </Show>
    </Show>
  )
}
