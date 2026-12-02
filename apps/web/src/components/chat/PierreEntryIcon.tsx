import { createSignal, Show } from "solid-js"
import { cn } from "~/lib/utils"
import { Icon } from "~/components/ui/icon"
import { lazyModule } from "~/lib/lazy"

/**
 * t3code:apps/web/src/components/chat/PierreEntryIcon.tsx: a file's Pierre icon from the shared sprite, coloured by its
 * token. t3code imports @pierre/trees with the app; Tock loads the resolver and the sprite (@tock/client
 * timeline/pierre-icons, t3code:apps/web/src/pierre-icons.ts) as one chunk when a file icon, code block title or chip
 * first renders, so a boot without a chat never fetches it (startup.md F5). Until it lands an icon keeps its size-4 box
 * empty. A colour is t3code's light/dark pair as light-dark().
 */
type Pierre = typeof import("./pierreIcons")
const [pierre, setPierre] = createSignal<Pierre>()
export const loadPierreIcons = lazyModule(() =>
  import("./pierreIcons").then((module) => {
    module.ensurePierreIconSprite()
    setPierre(() => module)
  }),
)

/** The loaded resolver (undefined until the chunk lands), for chip hues and code-block titles. */
export const pierreIcons = pierre


export function PierreEntryIcon(props: { pathValue: string; kind?: "file" | "directory"; mimeType?: string; class?: string }) {
  void loadPierreIcons()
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
