import { useEffect, type ComponentPropsWithoutRef, type ReactNode } from "react"
import { Toast as BaseToast } from "@base-ui/react/toast"
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react"
import { limits } from "~/lib/limits"
import { cn } from "~/lib/utils"
import { useAppStore, type AppStoreState } from "~/state/app-store"
import { buttonClass } from "./button"

export type ToastType = "info" | "success" | "warning" | "error"

export interface ToastExtraData {
  readonly leadingIcon?: ReactNode
  readonly detail?: string
  readonly actionLayout?: "inline" | "stacked-end"
}

export interface ToastInput {
  readonly id?: string
  readonly type?: ToastType
  readonly title: ReactNode
  readonly description?: ReactNode
  readonly timeout?: number
  readonly priority?: "low" | "high"
  readonly actionProps?: ComponentPropsWithoutRef<"button">
  readonly data?: ToastExtraData
  readonly onClose?: () => void
  readonly onRemove?: () => void
}

export const toastManager = BaseToast.createToastManager<ToastExtraData>()

function addToast(options: ToastInput): string {
  return toastManager.add({
    id: options.id,
    type: options.type ?? "info",
    title: options.title,
    description: options.description,
    timeout: options.timeout,
    priority: options.priority ?? (options.type === "error" ? "high" : "low"),
    actionProps: options.actionProps,
    data: options.data,
    onClose: options.onClose,
    onRemove: options.onRemove,
  })
}

export interface ToastFn {
  (options: ToastInput): string
  info: (title: string, description?: string) => string
  success: (title: string, description?: string) => string
  warning: (title: string, description?: string) => string
  error: (title: string, description?: string) => string
  dismiss: (id?: string) => void
  close: (id?: string) => void
  update: typeof toastManager.update
  promise: typeof toastManager.promise
}

export const toast: ToastFn = Object.assign(addToast, {
  info(title: string, description?: string): string {
    return addToast({ type: "info", title, description })
  },
  success(title: string, description?: string): string {
    return addToast({ type: "success", title, description })
  },
  warning(title: string, description?: string): string {
    return addToast({ type: "warning", title, description })
  },
  error(title: string, description?: string): string {
    return addToast({ type: "error", title, description })
  },
  dismiss(id?: string): void {
    toastManager.close(id)
  },
  close(id?: string): void {
    toastManager.close(id)
  },
  update: toastManager.update.bind(toastManager),
  promise: toastManager.promise.bind(toastManager),
})

let lastForwardedToastId = 0

function forwardAppToast(next: AppStoreState["lastToast"]): string | undefined {
  if (!next || next.id <= lastForwardedToastId) return undefined
  lastForwardedToastId = next.id
  return toast({
    type: next.type,
    title: next.title,
    description: next.description,
  })
}

useAppStore.subscribe((state, prevState) => {
  if (state.lastToast && state.lastToast !== prevState.lastToast) {
    forwardAppToast(state.lastToast)
  }
})

const toastRootClass = [
  "group/toast glass-menu [contain:layout_style] absolute right-0 left-auto top-0 bottom-auto z-[calc(9999-var(--toast-index))] w-full origin-top overflow-visible rounded-lg text-primary shadow-lg select-none",
  "[transition:transform_var(--cds-dur-snap)_var(--cds-ease-out),opacity_var(--cds-dur-snap)_var(--cds-ease-out),height_var(--cds-dur-snap)_var(--cds-ease-out)]",
  "after:absolute after:top-full after:left-0 after:h-[calc(var(--toast-gap)+1px)] after:w-full",
  "[--toast-gap:--spacing(3)] [--toast-peek:--spacing(3)] [--toast-scale:calc(max(0,1-(var(--toast-index)*0.08)))] [--toast-shrink:calc(1-var(--toast-scale))]",
  "[--toast-calc-height:var(--toast-frontmost-height,var(--toast-height))]",
  "[--toast-calc-offset-y:calc(var(--toast-offset-y)+var(--toast-index)*var(--toast-gap)+var(--toast-swipe-movement-y,0px))]",
  "transform-[translateX(var(--toast-swipe-movement-x,0px))_translateY(calc(var(--toast-swipe-movement-y,0px)+(var(--toast-index)*var(--toast-peek))+(var(--toast-shrink)*var(--toast-calc-height))))_scale(var(--toast-scale))]",
  "data-expanded:transform-[translateX(var(--toast-swipe-movement-x,0px))_translateY(var(--toast-calc-offset-y))]",
  "data-limited:opacity-0 data-limited:pointer-events-none",
  "data-starting-style:opacity-0 data-starting-style:transform-[translateX(--spacing(4))_translateY(var(--toast-calc-offset-y))]",
  "data-ending-style:opacity-0",
  "data-ending-style:data-[swipe-direction=right]:transform-[translateX(calc(var(--toast-swipe-movement-x,0px)+100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
  "data-swiping:transition-none",
].join(" ")

const toastCloseOrbClass =
  "relative inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-panel text-secondary shadow-sm outline-none transition-[color,background-color] duration-fast hover:bg-fill-ghost-hover hover:text-primary focus-visible:shadow-focus"

function ToastIcon({ type }: { type: string | undefined }) {
  switch (type) {
    case "success":
      return <CheckCircle2 className="size-4 shrink-0 text-success" />
    case "warning":
      return <AlertTriangle className="size-4 shrink-0 text-warning" />
    case "error":
      return <AlertCircle className="size-4 shrink-0 text-danger" />
    case "info":
      return <Info className="size-4 shrink-0 text-accent" />
    default:
      return null
  }
}

function ToastList({ className }: { className?: string }) {
  const { toasts } = BaseToast.useToastManager<ToastExtraData>()

  return (
    <BaseToast.Portal>
      <BaseToast.Viewport
        data-slot="toast-viewport"
        aria-label="Notifications"
        className={cn(
          "fixed top-[calc(var(--toast-inset)+var(--toast-header-offset))] right-(--toast-inset) z-[60] mx-auto flex w-[calc(100%-var(--toast-inset)*2)] max-w-90 outline-none [--toast-header-offset:var(--workspace-topbar-height)] [--toast-inset:--spacing(4)] sm:[--toast-inset:--spacing(8)]",
          className,
        )}
      >
        {toasts.map((item) => {
          const stackedAction = Boolean(item.actionProps) && item.data?.actionLayout === "stacked-end"
          const clampDescription =
            item.type === "error" &&
            typeof item.description === "string" &&
            item.description.length >= limits["toast-clamp"]

          return (
            <BaseToast.Root
              key={item.id}
              toast={item}
              data-slot="toast"
              swipeDirection={["right", "up"]}
              className={toastRootClass}
            >
              <div className="absolute -top-1.5 -right-1.5 z-20">
                <BaseToast.Close
                  data-slot="toast-close"
                  aria-label={
                    typeof item.title === "string" && item.title
                      ? `Dismiss ${item.title}`
                      : "Dismiss notification"
                  }
                  className={toastCloseOrbClass}
                >
                  <X className="size-3" />
                </BaseToast.Close>
              </div>
              <BaseToast.Content
                data-slot="toast-content"
                className={cn(
                  "pointer-events-auto min-h-0 overflow-x-clip pl-3.5 text-body transition-opacity duration-snap data-behind:pointer-events-none data-behind:opacity-0 data-expanded:pointer-events-auto data-expanded:opacity-100",
                  stackedAction
                    ? "flex flex-col gap-2 py-2.5 pr-3.5"
                    : "flex items-center justify-between gap-2 py-3 pr-4",
                )}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex min-w-0 items-start gap-2">
                    {(item.data?.leadingIcon || item.type) && (
                      <div
                        data-slot="toast-icon"
                        className="flex h-lh shrink-0 items-center justify-center"
                      >
                        {item.data?.leadingIcon ?? <ToastIcon type={item.type} />}
                      </div>
                    )}
                    <BaseToast.Title
                      data-slot="toast-title"
                      className="min-w-0 wrap-break-word font-medium text-primary"
                    />
                  </div>
                  <BaseToast.Description
                    data-slot="toast-description"
                    className={cn(
                      "min-w-0 wrap-break-word text-secondary",
                      clampDescription && "line-clamp-4",
                    )}
                  />
                </div>
                {item.actionProps && (
                  <div
                    className={cn(
                      "flex items-center gap-1.5",
                      stackedAction ? "w-full justify-end" : "shrink-0",
                    )}
                  >
                    <BaseToast.Action
                      data-slot="toast-action"
                      className={buttonClass("primary", "xs", "shrink-0")}
                    />
                  </div>
                )}
              </BaseToast.Content>
            </BaseToast.Root>
          )
        })}
      </BaseToast.Viewport>
    </BaseToast.Portal>
  )
}

export interface ToastViewportProps {
  limit?: number
  timeout?: number
  className?: string
}

export function ToastViewport({ limit = 3, timeout = 5000, className }: ToastViewportProps) {
  useEffect(() => {
    forwardAppToast(useAppStore.getState().lastToast)
  }, [])

  return (
    <BaseToast.Provider toastManager={toastManager} limit={limit} timeout={timeout}>
      <ToastList className={className} />
    </BaseToast.Provider>
  )
}

export { ToastViewport as Toaster }
