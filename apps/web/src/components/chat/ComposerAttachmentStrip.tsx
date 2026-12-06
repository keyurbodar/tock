import { createEffect, For, Show } from "solid-js"
import { cn } from "~/lib/utils"
import { Button, Pressable } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { ComposerImageThumbnail } from "~/components/chat/ComposerImageThumbnail"
import { AttachmentImage } from "~/components/chat/AttachmentImage"
import { isHeicImageFile } from "@tock/client/timeline/lib/imageCompression"
import { isImage, isVideo, type Attachment } from "~/chat/attachments"
import { formatAttachmentSize, formatAttachmentUploadProgress } from "@tock/client/chat/attachmentFormat"
import { createDelayedStatus } from "~/lib/delayed-status"
import { behavior } from "~/lib/behavior"
import { attachVideoThumbnail, buildExpandedImagePreview, type ExpandedImagePreview } from "~/chat/ExpandedImagePreview"
import { prepareVideoFirstFrame } from "@tock/client/lib/videoFirstFrame"
import { TooltipLabel } from "~/components/ui/tooltip"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerAttachmentStrip.tsx:67-97 (the fallback and the video tile's
 * first frame), :141-437 (the media row) and :440-542 (the file list). t3code reads attachments from its draft store
 * and upload queue; Tock's Attachment (apps/web/src/chat/attachments.ts) carries the same facts inline, so the state
 * lookups (uploadsByImageId, composerFileNeedsReattach, fileStagingLimit) become the item's own status, and a preparing
 * image (preparingComposerImages) is an item whose status is still "preparing". Snap-shot frames, the non-persisted draft
 * badge and the queued-message row have no Tock data.
 */

/** t3code:ComposerAttachmentStrip.tsx:67-78 (ComposerImageFallback). */
function ComposerImageFallback() {
  return (
    <span role="img" aria-label="Image attachment" class="flex size-full items-center justify-center p-3 text-secondary">
      <Icon aria-hidden="true" class="size-4" name="image" />
    </span>
  )
}

/** t3code:ComposerAttachmentStrip.tsx:80-97 (ComposerVideoThumbnail): the clip's first frame under the Play icon. */
function ComposerVideoThumbnail(props: { file: File }) {
  return (
    <video
      ref={(el) => attachVideoThumbnail(el, props.file)}
      muted
      playsinline
      preload="metadata"
      aria-hidden="true"
      onLoadedMetadata={(event) => prepareVideoFirstFrame(event.currentTarget)}
      class="pointer-events-none absolute inset-0 size-full object-cover"
    />
  )
}

/**
 * t3code:ComposerAttachmentStrip.tsx:58-68 (ComposerAttachmentUploadProgress) over hooks/useAttachmentUploadProgress.ts:
 * the whole-percent label, shown only once the upload has run for behavior.uploadProgressShowMs, else the fallback.
 */
function ComposerAttachmentUploadProgress(props: { readonly item: Attachment; readonly fallback?: string }) {
  const uploading = () => props.item.status === "uploading"
  const shown = createDelayedStatus(() => `${props.item.key}:${uploading() ? "uploading" : "idle"}`, () => (uploading() ? true : null), behavior.uploadProgressShowMs)
  return <>{uploading() && shown() ? formatAttachmentUploadProgress(props.item.progress) : (props.fallback ?? null)}</>
}

/** t3code's retry button on a failed upload: the reason (attachmentUploadFailureText) is its tooltip. */
function RetryUploadButton(props: { readonly item: Attachment; readonly variant: "overlay" | "ghost"; readonly class?: string; readonly onRetry: (key: string) => void }) {
  return (
    <TooltipLabel
      label={props.item.error ?? "Upload failed"}
      render={(trigger) => (
        <Button {...trigger} variant={props.variant} size="icon-xs" class={props.class} onClick={() => props.onRetry(props.item.key)} aria-label={`Retry upload for ${props.item.name}`}>
          <Icon name="arrow-clockwise" />
        </Button>
      )}
    />
  )
}

/**
 * t3code:components/composerContextPresentation.tsx:230-330 (useUploadStatusSuffix, attachmentTooltip, ImageContextChip,
 * FileContextChip) for a chip already in the draft: the upload's percentage (or "upload failed") as the chip's suffix,
 * a failed file in the invalid state, and the reason under the name and size in its tooltip. Tock's draft chips are
 * editor nodes, so this patches the node's markup instead of rendering the chip; it renders nothing itself.
 */
export function ComposerChipUploadStatus(props: { readonly item: Attachment; readonly root: () => HTMLElement | undefined; readonly refId: string }) {
  const uploading = () => props.item.status === "uploading"
  const progress = createDelayedStatus(() => `${props.item.key}:${uploading() ? "uploading" : "idle"}`, () => (uploading() ? true : null), behavior.uploadProgressShowMs)
  const suffix = () => (props.item.status === "failed" ? "upload failed" : uploading() && progress() ? formatAttachmentUploadProgress(props.item.progress) : "")
  const tooltip = () => [props.item.name, formatAttachmentSize(props.item.size), ...(props.item.status === "failed" ? ["", props.item.error ?? "Upload failed"] : [])].join("\n")
  createEffect(
    () => ({ root: props.root(), prefix: `${props.refId}/`, suffix: suffix(), failed: props.item.status === "failed" && !isImage(props.item.name, props.item.mime), tooltip: tooltip() }),
    (state) => {
      if (!state.root) return
      for (const chip of state.root.querySelectorAll<HTMLElement>('[data-mention][data-kind="file"]')) {
        if (!chip.dataset.value?.startsWith(state.prefix)) continue
        const slot = chip.querySelector<HTMLElement>("[data-slot=context-chip-suffix]")
        if (slot) slot.textContent = state.suffix
        if (state.failed) chip.dataset.state = "invalid"
        else if (chip.dataset.state === "invalid") delete chip.dataset.state
        chip.title = state.tooltip
      }
    },
  )
  return null
}

/** t3code:ComposerAttachmentStrip.tsx:141-437 (ComposerAttachmentMediaRow): image and video tiles above the editor. */
export function ComposerAttachmentMediaRow(props: {
  readonly images: ReadonlyArray<Attachment>
  readonly videos: ReadonlyArray<Attachment>
  readonly onExpandImage: (preview: ExpandedImagePreview, from: HTMLElement) => void
  readonly onRemoveImage: (key: string) => void
  readonly onRetry: (key: string) => void
  readonly onRemoveFile: (key: string) => void
}) {
  return (
    <div class="mb-3 flex max-w-full flex-wrap gap-2">
      <For each={props.images}>
        {(image) => {
          const ready = () => image.status !== "preparing"
          return (
            <div data-chat-composer-expanded-image="true" class="group/attachment relative h-16 w-16 shrink-0 snap-start overflow-hidden rounded-lg bg-page">
              <Show when={image.file} fallback={<ComposerImageFallback />}>
                <Pressable
                  class={cn("h-full w-full", ready() && "cursor-zoom-in")}
                  aria-label={`Preview ${image.name}`}
                  disabled={!ready()}
                  onClick={(event) => {
                    const preview = buildExpandedImagePreview(props.images, image.key)
                    if (preview) props.onExpandImage(preview, event.currentTarget)
                  }}
                >
                  <ComposerImageThumbnail
                    file={image.file!}
                    alt={image.name}
                    className="h-full w-full object-cover"
                    fallback={
                      ready() && isHeicImageFile({ name: image.name, type: image.mime }) ? (
                        <AttachmentImage name={image.name} mimeType={image.mime} src={image.preview ?? undefined} alt="" class="h-full w-full object-cover" />
                      ) : (
                        <ComposerImageFallback />
                      )
                    }
                  />
                </Pressable>
              </Show>
              <Show when={!ready() || image.status === "uploading"}>
                <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-backdrop px-1 text-center text-3xs text-primary">
                  {image.status === "uploading" ? <ComposerAttachmentUploadProgress item={image} /> : "Preparing"}
                </span>
              </Show>
              <Show when={image.status === "failed"}>
                <RetryUploadButton item={image} variant="overlay" class="absolute bottom-1 left-1" onRetry={props.onRetry} />
              </Show>
              <span class="absolute right-1 top-1 flex">
                <Button variant="media-close" size="icon-xs" onClick={() => props.onRemoveImage(image.key)} aria-label={`Remove ${image.name}`}>
                  <Icon name="x" />
                </Button>
              </span>
            </div>
          )
        }}
      </For>
      <For each={props.videos}>
        {(file) => (
          <div class="relative h-16 w-16 shrink-0 snap-start overflow-hidden rounded-lg bg-scrim">
            <Pressable
              class="flex h-full w-full cursor-zoom-in flex-col items-center justify-center gap-1 px-1 text-on-scrim"
              aria-label={`Play ${file.name}`}
              onClick={(event) => {
                if (!file.file) return
                const preview = buildExpandedImagePreview([file], file.key)
                if (preview) props.onExpandImage(preview, event.currentTarget)
              }}
            >
              <Show when={file.file}>
                {(bytes) => (
                  <>
                    <ComposerVideoThumbnail file={bytes()} />
                    <span class="pointer-events-none absolute inset-0 bg-linear-to-t from-(--cds-backdrop) via-(--background-color-scrim-wash) to-(--background-color-scrim-wash)" />
                  </>
                )}
              </Show>
              <Icon class="relative z-10 size-4 fill-current" name="play" />
            </Pressable>
            <Show when={file.status === "uploading"}>
              <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-backdrop px-1 text-center text-3xs text-primary">
                <ComposerAttachmentUploadProgress item={file} />
              </span>
            </Show>
            <Show when={file.status === "failed"}>
              <RetryUploadButton item={file} variant="overlay" class="absolute bottom-1 left-1" onRetry={props.onRetry} />
            </Show>
            <Button variant="media-close" size="icon-xs" class="absolute right-1 top-1" onClick={() => props.onRemoveFile(file.key)} aria-label={`Remove ${file.name}`}>
              <Icon name="x" />
            </Button>
          </div>
        )}
      </For>
    </div>
  )
}

/** t3code:ComposerAttachmentStrip.tsx:440-542 (ComposerAttachmentFileList): every other attachment, listed under the media row. */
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
          <div class="flex min-w-0 items-center gap-2 py-1 text-body text-primary">
            <PierreEntryIcon pathValue={file.name} kind="file" />
            <Pressable class="min-w-0 flex-1 truncate text-left hover:underline focus-visible:outline-2" onClick={(event) => props.onPreviewFile(file.key, event.currentTarget)}>
              {file.name}
            </Pressable>
            <span class="shrink-0 text-caption text-secondary">
              <Show when={file.status === "uploading"} fallback={formatAttachmentSize(file.size)}>
                <ComposerAttachmentUploadProgress item={file} fallback={formatAttachmentSize(file.size)} />
              </Show>
            </span>
            <Show when={file.status === "failed"}>
              <RetryUploadButton item={file} variant="ghost" onRetry={props.onRetry} />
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

/** t3code splits the draft's attachments into images, videos and files at creation; Tock's Attachment keeps one list. */
export const mediaAttachments = (items: ReadonlyArray<Attachment>) => items.filter((item) => isImage(item.name, item.mime))
export const videoAttachments = (items: ReadonlyArray<Attachment>) => items.filter((item) => !isImage(item.name, item.mime) && isVideo(item.name, item.mime))
export const fileAttachments = (items: ReadonlyArray<Attachment>) => items.filter((item) => !isImage(item.name, item.mime) && !isVideo(item.name, item.mime))

/**
 * t3code:ComposerAttachmentStrip.tsx:722-751 (ComposerAttachInput), kept outside the composer footer: the picker
 * blurs the editor and the footer unmounts, and a detached input never delivers its change event.
 */
export function ComposerAttachInput(props: {
  readonly ref: (el: HTMLInputElement) => void
  readonly addComposerAttachments: (files: File[]) => Promise<boolean>
  readonly focusComposer: () => void
}) {
  return (
    <input
      ref={props.ref}
      type="file"
      multiple
      class="hidden"
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ""
        // Inserting a chip refocuses the editor after the draft renders; focusing synchronously
        // here would report the editor's stale text over the prompt that was just written.
        void props.addComposerAttachments(files).then((inserted) => {
          if (!inserted) props.focusComposer()
        })
      }}
    />
  )
}

/** t3code:ComposerAttachmentStrip.tsx:753-777 (ComposerAttachButton). */
export function ComposerAttachButton(props: { readonly onOpenPicker: () => void }) {
  return (
    <TooltipLabel
      render={(trigger) => (
        <Button
          {...trigger}
          type="button"
          variant="ghost"
          size="icon-sm"
          onPointerDown={(event) => event.preventDefault()}
          onClick={props.onOpenPicker}
          aria-label="Attach files"
        >
          {/* The clip's weight sits in its upper loop; 1px down reads as centered on the row. */}
          <Icon class="translate-y-px" name="paperclip" />
        </Button>
      )}
      label="Attach files"
    />
  )
}
