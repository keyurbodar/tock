/**
 * A file's preview, as Duet draws one: a picture of what is inside. The file pane shows it large.
 */
import { Match, Show, Switch } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { cn } from "~/lib/utils"
import type { WorkspaceFile } from "~/state/workspace-source"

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
export function FilePreview(props: { file: WorkspaceFile; large?: boolean }) {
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
