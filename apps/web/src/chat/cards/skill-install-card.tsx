/**
 * Port of coworkers' SkillInstall (coworkers:src/components/skill-install.tsx @05d315f)
 * styled with Tock's semantic tokens (surface step, zero borders).
 */
import { Show } from "solid-js"
import { Icon } from "~/components/ui/icon"

export function SkillInstallCard(props: {
  name: string
  description?: string
  channels?: readonly string[]
}) {
  return (
    <section class="flex w-full max-w-190 min-w-0 flex-col gap-1.5 overflow-x-clip rounded-xl bg-surface-panel p-3.5 shadow-sm">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-2">
          <Icon name="sparkle" class="size-4 shrink-0 text-accent" />
          <span class="truncate font-mono text-body font-medium text-primary">/{props.name}</span>
        </div>
        <span class="rounded-md bg-tint-green px-1.5 py-0.5 text-caption font-medium text-success">Saved skill</span>
      </div>
      <Show when={props.description}>
        <p class="text-caption text-secondary">{props.description}</p>
      </Show>
      <Show when={props.channels && props.channels.length > 0 ? props.channels : undefined}>
        {(list) => <span class="text-caption text-secondary">Available in {list().join(", ")}</span>}
      </Show>
    </section>
  )
}
