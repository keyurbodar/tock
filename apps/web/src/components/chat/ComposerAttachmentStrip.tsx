import { For, Show } from "solid-js"
import { cn } from "~/lib/utils"
import { Button } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { ComposerImageThumbnail } from "~/components/chat/ComposerImageThumbnail"
import { formatSize, isImage, readingLabel, type Attachment } from "~/chat/attachments"
import { buildExpandedImagePreview, type ExpandedImagePreview } from "~/chat/ExpandedImagePreview"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerAttachmentStrip.tsx:105-527 (the media row and the file list).
 * t3code reads attachments from its draft store and upload queue; Tock's Attachment (apps/web/src/chat/attachments.ts)
 * carries the same facts inline, so the state lookups (uploadsByImageId, composerFileNeedsReattach, fileStagingLimit)
 * become the item's own status. What Tock has no counterpart for is named in the map: snap-shot frames, videos, the
 * queued-message row and the resting-composer thumbnails.
 */

/** t3code:ComposerAttachmentStrip.tsx:68-80 (ComposerImageFallback). */
function ComposerImageFallback() {
  return (
    <span role="img" aria-label="Image attachment" class="flex size-full items-center justify-center p-3 text-secondary-label">
      <Icon aria-hidden="true" class="size-4" name="image" />
    </span>
  )
}

/** t3code's upload progress text for both rows (useAttachmentUploadProgress falls back to the size). */
const progressLabel = (item: Attachment) => (item.status === "uploading" ? `${formatSize(item.size * item.progress)} of ${formatSize(item.size)}` : formatSize(item.size))

/** t3code:ComposerAttachmentStrip.tsx:146-400 (ComposerAttachmentMediaRow): image tiles above the editor. */
export function ComposerAttachmentMediaRow(props: {
  readonly images: ReadonlyArray<Attachment>
  readonly onExpandImage: (preview: ExpandedImagePreview, from: HTMLElement) => void
  readonly onRemoveImage: (key: string) => void
  readonly onRetry: (key: string) => void
}) {
  return (
    <div class={cn("mb-3 flex max-w-full gap-2", "flex-wrap")}>
      <For each={props.images}>
        {(image) => (
          <div
            data-chat-composer-expanded-image="true"
            class={cn("group/attachment shrink-0 snap-start bg-background", "relative h-16 w-16 overflow-hidden rounded-lg border border-border/80")}
          >
            <Show when={image.file}>
              <button
                type="button"
                class="h-full w-full cursor-zoom-in"
                aria-label={`Preview ${image.name}`}
                onClick={(event) => {
                  const preview = buildExpandedImagePreview(props.images, image.key)
                  if (preview) props.onExpandImage(preview, event.currentTarget)
                }}
              >
                <ComposerImageThumbnail file={image.file!} alt={image.name} className="h-full w-full object-cover" fallback={<ComposerImageFallback />} />
              </button>
            </Show>
            <Show when={image.status === "converting" || image.status === "uploading"}>
              <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                {image.status === "uploading" ? progressLabel(image) : "Preparing"}
              </span>
            </Show>
            <Show when={image.status === "failed"}>
              <Button
                variant="overlay"
                size="icon-xs"
                class="absolute bottom-1 left-1"
                onClick={() => props.onRetry(image.key)}
                aria-label={`Retry upload for ${image.name}`}
              >
                <Icon name="arrow-clockwise" />
              </Button>
            </Show>
            <span class="absolute right-1 top-1 flex">
              <Button variant="media-close" size="icon-xs" onClick={() => props.onRemoveImage(image.key)} aria-label={`Remove ${image.name}`}>
                <Icon name="x" />
              </Button>
            </span>
          </div>
        )}
      </For>
    </div>
  )
}

/** t3code:ComposerAttachmentStrip.tsx:455-560 (ComposerAttachmentFileList): every other attachment, listed under the media row. */
export function ComposerAttachmentFileList(props: {
  readonly files: ReadonlyArray<Attachment>
  readonly onPreviewFile: (key: string, from: HTMLElement) => void
  readonly onRemoveFile: (key: string) => void
  readonly onRetry: (key: string) => void
}) {
  return (
    <div class="mb-3 flex flex-col gap-1">
      <For each={props.files}>
        {(file) => (
          <div class="flex min-w-0 items-center gap-2 py-1 text-sm text-foreground">
            <PierreEntryIcon pathValue={file.name} kind="file" />
            <button
              type="button"
              class="min-w-0 flex-1 truncate text-left hover:underline focus-visible:outline-2"
              onClick={(event) => props.onPreviewFile(file.key, event.currentTarget)}
            >
              {file.name}
            </button>
            <span class="shrink-0 text-xs text-secondary-label">
              {file.status === "failed" ? (file.error ?? "Upload failed") : file.status === "reading" || file.status === "converting" ? readingLabel(file.name) : progressLabel(file)}
            </span>
            <Show when={file.status === "failed"}>
              <Button variant="ghost" size="icon-xs" onClick={() => props.onRetry(file.key)} aria-label={`Retry upload for ${file.name}`}>
                <Icon name="arrow-clockwise" />
              </Button>
            </Show>
            <Button variant="ghost" size="icon-xs" onClick={() => props.onRemoveFile(file.key)} aria-label={`Remove ${file.name}`}>
              <Icon name="x" />
            </Button>
          </div>
        )}
      </For>
    </div>
  )
}

/** t3code splits the draft's attachments into images and files at creation; Tock's Attachment keeps one list. */
export const mediaAttachments = (items: ReadonlyArray<Attachment>) => items.filter((item) => isImage(item.name, item.mime))
export const fileAttachments = (items: ReadonlyArray<Attachment>) => items.filter((item) => !isImage(item.name, item.mime))
