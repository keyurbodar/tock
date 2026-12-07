import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from "lucide-react"
import { useEffect, useState } from "react"
import { Dialog as BaseDialog } from "@base-ui/react/dialog"
import { IconButton } from "~/components/ui/button"
import { cn } from "~/lib/utils"

export interface LightboxImage {
  readonly src: string
  readonly alt?: string
}

export interface LightboxProps {
  readonly images: readonly LightboxImage[]
  readonly index: number
  readonly onClose: () => void
  readonly onIndexChange: (next: number) => void
}

export function Lightbox({ images, index, onClose, onIndexChange }: LightboxProps) {
  const [zoomed, setZoomed] = useState(false)
  const open = images.length > 0
  const safeIndex = images.length > 0 ? ((index % images.length) + images.length) % images.length : 0
  const current = images[safeIndex]
  const canStep = images.length > 1

  useEffect(() => {
    setZoomed(false)
  }, [safeIndex, open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && canStep) {
        event.preventDefault()
        onIndexChange((safeIndex - 1 + images.length) % images.length)
      } else if (event.key === "ArrowRight" && canStep) {
        event.preventDefault()
        onIndexChange((safeIndex + 1) % images.length)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, canStep, safeIndex, images.length, onIndexChange])

  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="dialog-backdrop fixed inset-0 z-50 bg-black/75 transition-opacity duration-fast data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <BaseDialog.Popup
          aria-label={current?.alt || "Image preview"}
          className="fixed inset-0 z-50 flex flex-col outline-none"
        >
          <div className="flex flex-none items-center justify-between gap-2 px-4 py-3 text-primary">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate text-body font-control">
                {current?.alt || "Image"}
              </span>
              {canStep && (
                <span className="shrink-0 text-caption text-secondary tabular-nums">
                  {safeIndex + 1} / {images.length}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <IconButton
                variant="ghost-muted"
                size="icon-sm"
                label={zoomed ? "Reset zoom" : "Zoom in"}
                onClick={() => setZoomed((z) => !z)}
              >
                {zoomed ? <ZoomOut className="size-4" /> : <ZoomIn className="size-4" />}
              </IconButton>
              {current && (
                <a
                  href={current.src}
                  download={current.alt || "image"}
                  aria-label="Download image"
                  className="inline-flex size-8 items-center justify-center rounded-md text-secondary transition-colors duration-fast hover:bg-fill-ghost-hover hover:text-primary"
                >
                  <Download className="size-4" />
                </a>
              )}
              <IconButton
                variant="ghost-muted"
                size="icon-sm"
                label="Close preview"
                onClick={onClose}
              >
                <X className="size-4" />
              </IconButton>
            </div>
          </div>

          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6"
            onClick={(event) => {
              if (event.target === event.currentTarget) onClose()
            }}
          >
            {canStep && (
              <IconButton
                variant="secondary"
                size="icon-sm"
                label="Previous image"
                className="fixed start-4 top-1/2 z-10 -translate-y-1/2 rounded-full"
                onClick={() => onIndexChange((safeIndex - 1 + images.length) % images.length)}
              >
                <ChevronLeft className="size-4" />
              </IconButton>
            )}

            {current && (
              <img
                src={current.src}
                alt={current.alt || ""}
                onClick={() => setZoomed((z) => !z)}
                className={cn(
                  "rounded-lg object-contain shadow-xl transition-transform duration-base select-none",
                  zoomed
                    ? "max-h-none max-w-none scale-125 cursor-zoom-out"
                    : "max-h-[82dvh] max-w-[90vw] cursor-zoom-in",
                )}
              />
            )}

            {canStep && (
              <IconButton
                variant="secondary"
                size="icon-sm"
                label="Next image"
                className="fixed end-4 top-1/2 z-10 -translate-y-1/2 rounded-full"
                onClick={() => onIndexChange((safeIndex + 1) % images.length)}
              >
                <ChevronRight className="size-4" />
              </IconButton>
            )}
          </div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}
