import { createSignal, Show } from "solid-js"
import { Button } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { formatAttachmentSize } from "@tock/client/chat/attachmentFormat"
import { behavior } from "~/lib/behavior"
import { FileBody } from "~/chat/previews"
import { previewDelimiter, previewKind, renderedMode } from "~/chat/preview-kind"
import { writeTextToClipboard } from "~/components/ui/copy"
import { FILE_SURFACE_SUBHEADER_CLASS, FileSurfaceAction } from "./fileSurfaceChrome"

/**
 * Ported from t3code:apps/web/src/components/files/AttachmentFilePreview.tsx: one attachment's surface — its subheader
 * (where it came from, its name and size, then the actions the kind offers) over the body that paints it. t3code reads
 * the kind from packages/shared/filePreview and its text from an authorized asset URL; Tock's preview-kind table and
 * the blob its lightbox already fetched supply the same facts, so the body stays Tock's port of the same switch.
 * t3code's word-wrap action needs the raw-text surface's own prop and is not ported.
 */
export function AttachmentFilePreview(props: {
  readonly name: string
  readonly mimeType?: string
  readonly sizeBytes?: number
  readonly blob: Blob
  readonly url: string
  readonly origin?: string
  readonly onRemove?: () => void
  readonly onClose?: () => void
  readonly onText?: (text: string, truncated: boolean) => void
  readonly onPages?: (pages: number) => void
}) {
  const kind = () => previewKind(props.name, props.mimeType ?? "")
  const delimiter = () => previewDelimiter(props.name, props.mimeType ?? "")
  const mode = () => renderedMode(kind(), delimiter())
  const [rendered, setRendered] = createSignal(true)
  const [failure, setFailure] = createSignal<string | null>(null)
  const [content, setContent] = createSignal<string | null>(null)
  const [copied, setCopied] = createSignal(false)
  const [saving, setSaving] = createSignal(false)

  const renderedToggleLabel = () => {
    const current = mode()
    if (current === "mermaid") return rendered() ? "Show Mermaid source" : "Show rendered diagram"
    if (current === "markdown") return rendered() ? "Show markdown source" : "Show rendered markdown"
    if (current === "table") return rendered() ? "Show source" : "Show table"
    return rendered() ? "Show HTML source" : "Show rendered page"
  }

  const copy = () => {
    const text = content()
    if (text === null) return
    void writeTextToClipboard(text, { target: props.name, unavailable: "Copying needs a secure page (https) or a newer browser.", failure: `Couldn’t copy ${props.name}` }).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), behavior.ackMs)
    }, () => undefined)
  }

  const save = () => {
    setSaving(true)
    const href = URL.createObjectURL(props.blob)
    // Scheduled before the click so the URL is revoked even if the click throws, as t3code does it.
    setTimeout(() => URL.revokeObjectURL(href), 30_000)
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = props.name
    anchor.click()
    setSaving(false)
  }

  return (
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-page">
      <div class={FILE_SURFACE_SUBHEADER_CLASS} data-surface-subheader>
        <div class="flex min-w-0 flex-1 items-center text-caption">
          <span class="shrink-0 px-0.5 text-secondary">{props.origin ?? "Attachment"}</span>
          <Icon class="mx-1 size-3.5 shrink-0 text-secondary" name="caret-right" />
          <span aria-current="page" class="min-w-0 truncate px-0.5 font-medium text-primary">
            {props.name}
          </span>
          <Show when={(props.sizeBytes ?? 0) > 0}>
            <span class="ms-2 shrink-0 text-secondary">{formatAttachmentSize(props.sizeBytes!)}</span>
          </Show>
        </div>
        <Show when={!failure() && mode()}>
          <FileSurfaceAction label={renderedToggleLabel()} pressed={rendered()} onPress={() => setRendered((value) => !value)}>
            <Icon class="size-3.5" name={rendered() ? "code" : mode() === "table" ? "chart-bar" : "eye"} />
          </FileSurfaceAction>
        </Show>
        <Show when={!failure() && content() !== null}>
          <FileSurfaceAction label={copied() ? "Copied" : "Copy contents"} onPress={copy}>
            <Icon class="size-3.5" name={copied() ? "check" : "copy"} />
          </FileSurfaceAction>
        </Show>
        <FileSurfaceAction label={saving() ? "Preparing file…" : "Save file"} disabled={saving()} onPress={save}>
          <Icon class="size-3.5" name="download-simple" />
        </FileSurfaceAction>
        <Show when={props.onRemove}>
          <FileSurfaceAction label="Remove from draft" onPress={() => props.onRemove?.()}>
            <Icon class="size-3.5" name="trash" />
          </FileSurfaceAction>
        </Show>
        <Show when={props.onClose}>
          <FileSurfaceAction label="Close" onPress={() => props.onClose?.()}>
            <Icon class="size-3.5" name="x" />
          </FileSurfaceAction>
        </Show>
      </div>
      <Show when={failure()}>{(message) => <FileFailureBand message={message()} onRetry={() => setFailure(null)} />}</Show>
      <Show when={!failure()}>
        <FileBody
          name={props.name}
          kind={kind()}
          mode={mode()}
          delimiter={delimiter()}
          blob={props.blob}
          url={props.url}
          view={() => (rendered() ? "preview" : "source")}
          onFail={(message) => setFailure(message)}
          onText={(text, truncated) => {
            setContent(text)
            props.onText?.(text, truncated)
          }}
          onPages={(pages) => props.onPages?.(pages)}
        />
      </Show>
    </div>
  )
}

function FileFailureBand(props: { message: string; onRetry: () => void }) {
  return (
    <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
      <p class="text-body text-secondary">{props.message}</p>
      <Button size="xs" variant="ghost" onClick={() => props.onRetry()}>
        Try again
      </Button>
    </div>
  )
}
