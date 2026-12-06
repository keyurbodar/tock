/**
 * A file in the chat, as Duet draws one: a preview of what is inside with the name and one useful fact under it. One card
 * for both sides; who sent it only changes the side and the state (uploading and failed are yours, being made is Claude's).
 */
import { Match, Show, Switch } from "solid-js"
import { Pressable } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { cn } from "~/lib/utils"
import type { FixtureFile } from "../fixtures/files"

export type FileState = "done" | "uploading" | "failed" | "making"

const Page = (props: { title: string; pdf?: boolean }) => (
  <div class="h-full bg-paper px-4.5 py-4 tracking-normal text-scrim">
    <div class={props.pdf ? "mb-2.5 text-2xs" : "text-body font-semibold"}>{props.title}</div>
    <Show
      when={props.pdf}
      fallback={
        <>
          <div class="mt-1 mb-2 text-3xs text-scrim">Three directions, bold, italic, code</div>
          <div class="rounded-sm bg-paper px-1.5 py-0.5 font-mono text-3xs text-success shadow-card-ring">console.log("hello")</div>
        </>
      }
    >
      <div class="grid h-28 place-items-center rounded-xs bg-tint-orange">
        <span class="size-14 rounded-full bg-scrim" />
      </div>
    </Show>
    <div class="mt-3 flex flex-col gap-1.5">
      <i class="h-0.75 w-full rounded-xs bg-fill-secondary" />
      <i class="h-0.75 w-[86%] rounded-xs bg-fill-secondary" />
      <i class="h-0.75 w-[60%] rounded-xs bg-fill-secondary" />
    </div>
  </div>
)

const Art = (props: { video?: boolean }) => (
  <div class="relative h-full overflow-hidden rounded-xl bg-tint-orange">
    <span class="absolute start-[22%] top-[14%] size-[52%] rounded-full bg-scrim" />
    <Show when={props.video}>
      <span class="absolute start-1/2 top-1/2 grid size-9 -translate-1/2 place-items-center rounded-full bg-scrim-control text-on-scrim">
        <Icon class="size-3.5" name="play:fill" />
      </span>
      <span class="absolute end-2 bottom-2 rounded-md bg-scrim-control px-1.5 py-0.5 text-2xs text-on-scrim">0:12</span>
    </Show>
  </div>
)

/** The preview area alone: the chat card shows it small, the file pane large. */
export function FilePreview(props: { file: FixtureFile; large?: boolean }) {
  const size = () => (props.large ? "w-90" : "w-65")
  return (
    <Switch>
      <Match when={props.file.kind === "image" || props.file.kind === "video"}>
        <div class={props.large ? "h-80 w-120" : "h-50 w-75"}>
          <Art video={props.file.kind === "video"} />
        </div>
      </Match>
      <Match when={true}>
        <div class={cn(size(), "overflow-hidden rounded-xl bg-fill-card shadow-card-ring")}>
          <div class={props.large ? "h-115" : props.file.kind === "code" ? "h-28" : props.file.kind === "table" ? "h-37.5" : "h-59"}>
            <Switch>
              <Match when={props.file.kind === "doc"}>
                <Page title={props.file.title ?? props.file.name} />
              </Match>
              <Match when={props.file.kind === "pdf"}>
                <Page title={props.file.title ?? props.file.name} pdf />
              </Match>
              <Match when={props.file.kind === "code"}>
                <pre class="h-full bg-paper py-2 font-mono text-3xs leading-3 tracking-normal text-success">
                  {'1  {\n2    "account": "basehub",\n3    "followers": 12480,\n4    "growth": [\n5      "+250",\n6      "+120"\n7    ]\n8  }'}
                </pre>
              </Match>
              <Match when={props.file.kind === "table"}>
                <div class="grid h-full grid-cols-3 content-start bg-paper text-3xs text-scrim [&>span]:h-3.5 [&>span]:px-1.5 [&>span]:shadow-card-ring">
                  {["name", "followers", "trend", "basehub", "12.4k", "up", "robinhub", "8.1k", "flat", "AIonBase", "5.2k", "up"].map((cell) => (
                    <span>{cell}</span>
                  ))}
                </div>
              </Match>
            </Switch>
          </div>
        </div>
      </Match>
    </Switch>
  )
}

export function FileCard(props: { file: FixtureFile; state?: FileState; progress?: number; onOpen?: () => void }) {
  const state = () => props.state ?? "done"
  const bare = () => props.file.kind === "image" || props.file.kind === "video"
  return (
    <Switch>
      <Match when={state() === "making"}>
        <div class="w-65 overflow-hidden rounded-xl bg-fill-card shadow-card-ring">
          <div class={cn("animate-skeleton bg-fill-ghost-hover", props.file.kind === "code" ? "h-28" : "h-55")} />
          <div class="px-3 py-2.5">
            <div class="truncate text-body text-secondary">Writing {props.file.name}…</div>
            <div class="text-caption text-muted">{props.file.name.split(".").pop()}</div>
          </div>
        </div>
      </Match>
      <Match when={props.file.kind === "other"}>
        <Pressable onClick={() => props.onOpen?.()} class="flex w-75 items-center gap-3 rounded-xl bg-fill-card py-2.5 ps-3 pe-2.5 text-left shadow-card-ring hover:bg-fill-ghost-hover">
          <span class="grid size-9 flex-none place-items-center rounded-lg bg-tint-violet text-tint-violet">
            <Icon class="size-4.5" name="file-zip" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-body text-primary">{props.file.name}</span>
            <span class="block text-caption text-secondary">{props.file.meta}</span>
          </span>
          <span class="rounded-lg bg-fill-control px-3 py-1 text-footnote text-primary">Download</span>
        </Pressable>
      </Match>
      <Match when={true}>
        <Pressable
              aria-label={`Open ${props.file.name}`}
          onClick={() => props.onOpen?.()}
          class={cn("relative block overflow-hidden rounded-xl text-left transition-shadow hover:shadow-[0_0_0_1px_var(--cds-border-strong)]", !bare() && "bg-fill-card", state() === "failed" && "shadow-[0_0_0_1px_var(--cds-fill-danger)]")}
        >
          <div class={cn((state() === "uploading" || state() === "failed") && "opacity-45")}>
            <FilePreview file={props.file} />
          </div>
          <Show when={!bare()}>
            <div class="px-3 pt-2 pb-2.5">
              <div class="truncate text-body font-medium text-primary">{props.file.name}</div>
              <div class={cn("text-caption", state() === "failed" ? "text-danger" : "text-secondary")}>{state() === "failed" ? "Couldn’t upload · Retry" : props.file.meta}</div>
            </div>
          </Show>
          <Show when={state() === "uploading"}>
            <svg viewBox="0 0 28 28" class="absolute start-1/2 top-[40%] size-7 -translate-1/2" aria-label="Uploading">
              <circle cx="14" cy="14" r="11" fill="none" stroke="var(--background-color-on-scrim-wash)" stroke-width="2.5" />
              <circle cx="14" cy="14" r="11" fill="none" stroke="var(--cds-neutral-900)" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="69.1" stroke-dashoffset={69.1 * (1 - (props.progress ?? 0))} transform="rotate(-90 14 14)" />
            </svg>
          </Show>
          <Show when={state() === "failed"}>
            <span class="absolute start-1/2 top-[40%] grid size-8 -translate-1/2 place-items-center rounded-full bg-fill-danger text-on-scrim">
              <Icon class="size-4" name="arrow-counter-clockwise" />
            </span>
          </Show>
        </Pressable>
      </Match>
    </Switch>
  )
}
