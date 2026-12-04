import { Match, onSettled, Show, Switch } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Toast, ToastAction, ToastClose, ToastDescription, ToastRegion, ToastTitle, toast, type ToastActionData, type ToastData } from "@ui-sdk/solid/toast"
import { buttonClass, type ButtonVariant } from "./button"
import { Icon } from "./icon"
import { TooltipLabel } from "./tooltip"
import { cn } from "~/lib/utils"
import { createCopy } from "./copy"

export { toast }

/** Dev-only: the toast API on window, so a browser journey can raise toasts without staging the events behind them. */
if (import.meta.env.DEV) Object.assign(window, { __toast: toast })

/**
 * Toasts, t3code's (t3code:apps/web/src/components/ui/toast.tsx @f0a25747, its top-right ToastProvider) on ui-sdk Toast,
 * which carries Base UI Toast's stacking model: --toast-index (0 for the newest), --toast-offset (the height of the
 * toasts in front, t3code's offsetY), --toast-height, --toast-front-height (t3code's frontmost height), the swipe
 * movement, data-front / data-expanded / data-starting-style / data-ending-style / data-swipe-direction, and a visible
 * limit of three with Base UI's 5 s timeout. The stack peeks 12px per toast, scales by 0.1, expands on hover with a
 * 12px gap, enters and leaves from the right edge and follows a swipe right or up. The body is t3code's
 * ToastBodyContent (deriveToastBodyDescriptor, the leading icon slot, the stacked-end action layout, hideCopyButton)
 * and ThreadToastVisibleAutoDismiss. Expandable details, additional and secondary actions and anchored toasts are left
 * out: no Tock caller has them.
 */
/** t3code's ThreadToastData, the fields Tock's callers set. A leading icon is a render function, so each toast mounts its own. */
export type ThreadToastData = {
  leadingIcon?: () => JSX.Element
  dismissAfterVisibleMs?: number
  hideCopyButton?: boolean
  actionLayout?: "inline" | "stacked-end"
  actionVariant?: ButtonVariant
}

type ToastType = "error" | "warning" | "success" | "info" | "loading"

/** t3code's StackedThreadToastOptions on ui-sdk's toast options: actionProps is ui-sdk's action, timeout its duration. */
export type StackedThreadToastOptions = {
  type: ToastType
  title: string
  description?: string
  timeout?: number
  action?: ToastActionData<JSX.Element>
  actionVariant?: ThreadToastData["actionVariant"]
  data?: Omit<ThreadToastData, "actionLayout">
}

/** t3code's stackedThreadToast (toastHelpers.ts): the action sits under the text at the end. */
export function stackedThreadToast(options: StackedThreadToastOptions) {
  const { type, title, description, timeout, action, actionVariant, data } = options
  const mergedData: ThreadToastData = { ...(data !== undefined ? data : {}), actionLayout: "stacked-end" }
  if (actionVariant !== undefined) mergedData.actionVariant = actionVariant
  return { type, title, data: mergedData, ...(description !== undefined ? { description } : {}), ...(timeout !== undefined ? { duration: timeout } : {}), ...(action !== undefined ? { action } : {}) }
}

const ICON_CLASS = "in-data-[type=error]:text-redText in-data-[type=info]:text-blueText in-data-[type=success]:text-greenText in-data-[type=warning]:text-yellowText in-data-[type=loading]:opacity-80"

const toastCornerOrbClass =
  "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-rounded border border-bgBorder/60 bg-conversationCardBg/92 text-labelMuted shadow-low outline-none backdrop-blur-sm transition-[color,background-color,box-shadow] hover:bg-conversationCardBg hover:text-labelBase focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focusColor focus-visible:ring-offset-1 focus-visible:ring-offset-bgBase"

/** t3code's toast placement for top-right, its only position in the app. */
const toastRoot = [
  "bg-conversationCardBg border border-bgBorder absolute z-[calc(9999-var(--toast-index))] w-full overflow-visible select-none rounded-8 text-labelBase shadow-high [transition:transform_var(--speed-slowTransition)_var(--ease-out-quint),opacity_var(--speed-slowTransition)_var(--ease-out-quad),height_var(--speed-highlightFadeOut)_var(--ease-out-quad)]",
  "right-0 left-auto top-0 bottom-auto origin-top",
  "after:absolute after:left-0 after:h-[calc(var(--toast-gap)+1px)] after:w-full after:top-full",
  "[--toast-gap:--spacing(3)] [--toast-peek:--spacing(3)] [--toast-scale:calc(max(0,1-(var(--toast-index)*.1)))] [--toast-shrink:calc(1-var(--toast-scale))]",
  "[--toast-calc-offset-y:calc(var(--toast-offset)+var(--toast-index)*var(--toast-gap)+var(--toast-swipe-y,0px))]",
  "transform-[translateX(var(--toast-swipe-x,0px))_translateY(calc(var(--toast-swipe-y,0px)+(var(--toast-index)*var(--toast-peek))+(var(--toast-shrink)*var(--toast-calc-height))))_scale(var(--toast-scale))]",
  "data-expanded:transform-[translateX(var(--toast-swipe-x,0px))_translateY(var(--toast-calc-offset-y))]",
  "data-starting-style:transform-[translateX(calc(100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
  "data-ending-style:opacity-0",
  "data-ending-style:not-data-swipe-direction:transform-[translateX(calc(100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
  "data-ending-style:data-[swipe-direction=right]:transform-[translateX(calc(var(--toast-swipe-x,0px)+100%+var(--toast-inset)))_translateY(var(--toast-calc-offset-y))]",
  "data-ending-style:data-[swipe-direction=up]:transform-[translateY(calc(var(--toast-swipe-y,0px)-100%-var(--toast-inset)))]",
  "data-swiping:transition-none",
].join(" ")

/**
 * The newest toast (data-front) keeps its own height; the ones behind take the front one's height and hide their content
 * until the stack expands (t3code's visibleIndex > 0 branch and shouldHideCollapsedToastContent).
 */
const toastHeight =
  "data-front:[--toast-calc-height:max(var(--toast-front-height,var(--toast-height)),var(--toast-height))] data-front:h-auto not-data-front:not-data-expanded:[--toast-calc-height:var(--toast-front-height)] not-data-front:not-data-expanded:h-(--toast-calc-height) not-data-front:data-expanded:[--toast-calc-height:max(var(--toast-front-height,var(--toast-height)),var(--toast-height))] not-data-front:data-expanded:h-auto"

function CopyErrorButton(props: { text: string }) {
  const { copied, copy } = createCopy({ timeout: 2000, target: { target: "the error", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy the error." } })
  const label = () => (copied() ? "Copied error" : "Copy error")
  return (
    <TooltipLabel
      label={label()}
      render={(trigger) => (
        <button
          {...trigger}
          type="button"
          aria-label={label()}
          class={buttonClass("ghost-muted", "icon-micro", "[--control-icon-color:currentColor] rounded-6 text-labelMuted/80 hover:bg-transparent hover:text-labelMuted")}
          onClick={() => copy(props.text)}
        >
          <Show when={copied()} fallback={<Icon name="copy" class="!size-3" />}>
            <Icon name="check" class="!size-3 text-greenText" />
          </Show>
        </button>
      )}
    />
  )
}

const ERROR_DESCRIPTION_CLAMP_MIN_CHARS = 180
const errorDescriptionClampClass = (type: unknown, description: unknown) =>
  type !== "error" || typeof description !== "string" || description.length < ERROR_DESCRIPTION_CLAMP_MIN_CHARS ? undefined : "line-clamp-4"

/** t3code's deriveToastBodyDescriptor. */
function deriveToastBodyDescriptor(item: ToastData<JSX.Element>) {
  const data = item.data as ThreadToastData | undefined
  const hasAction = Boolean(item.action)
  const stackedActionLayout = hasAction && data?.actionLayout === "stacked-end"
  const copyErrorText = item.type === "error" && typeof item.description === "string" && !data?.hideCopyButton ? item.description : null
  const hasTrailingControls = copyErrorText !== null || hasAction
  return { stackedActionLayout, actionVariant: data?.actionVariant ?? "default", copyErrorText, hasTrailingControls, inlineContentEndPad: hasTrailingControls ? "pr-6" : "pr-3.5" }
}

const visibleRemainingMs = new Map<string, number>()

/** t3code's ThreadToastVisibleAutoDismiss: counts only the time the window is visible and focused, then closes the toast. */
function VisibleAutoDismiss(props: { id: string; ms: number }) {
  onSettled(() => {
    if (props.ms <= 0) return
    let remainingMs = visibleRemainingMs.get(props.id) ?? props.ms
    let startedAtMs: number | null = null
    let timeoutId: number | null = null
    let closed = false
    const clearTimer = () => {
      if (timeoutId === null) return
      clearTimeout(timeoutId)
      timeoutId = null
    }
    const closeToast = () => {
      if (closed) return
      closed = true
      visibleRemainingMs.delete(props.id)
      toast.dismiss(props.id)
    }
    const pause = () => {
      if (startedAtMs === null) return
      remainingMs = Math.max(0, remainingMs - (Date.now() - startedAtMs))
      startedAtMs = null
      clearTimer()
      visibleRemainingMs.set(props.id, remainingMs)
    }
    const start = () => {
      if (closed || startedAtMs !== null) return
      if (remainingMs <= 0) return closeToast()
      startedAtMs = Date.now()
      clearTimer()
      timeoutId = window.setTimeout(() => {
        remainingMs = 0
        startedAtMs = null
        closeToast()
      }, remainingMs)
    }
    const syncTimer = () => (document.visibilityState === "visible" && document.hasFocus() ? start() : pause())
    syncTimer()
    document.addEventListener("visibilitychange", syncTimer)
    addEventListener("focus", syncTimer)
    addEventListener("blur", syncTimer)
    return () => {
      document.removeEventListener("visibilitychange", syncTimer)
      removeEventListener("focus", syncTimer)
      removeEventListener("blur", syncTimer)
      pause()
      clearTimer()
    }
  })
  return null
}

export function Toaster() {
  return (
    <ToastRegion
      side="top"
      align="end"
      maxVisible={3}
      aria-label="Notifications"
      data-slot="toast-viewport"
      class="fixed z-100 mx-auto flex w-[calc(100%-var(--toast-inset)*2)] max-w-90 [--toast-header-offset:var(--workspace-topbar-height)] [--toast-inset:--spacing(4)] sm:[--toast-inset:--spacing(8)] top-[calc(var(--toast-inset)+var(--toast-header-offset))] right-(--toast-inset) outline-none"
    >
      {(item) => {
        const type = () => item.type ?? "default"
        const data = () => item.data as ThreadToastData | undefined
        const body = () => deriveToastBodyDescriptor(item)
        return (
          <Toast data-slot="toast" data-motion="" class={cn(toastRoot, toastHeight, "group/toast")}>
            <Show when={data()?.dismissAfterVisibleMs}>{(ms) => <VisibleAutoDismiss id={item.id} ms={ms()} />}</Show>
            <div class="absolute z-20 -top-1.5 -right-1.5">
              <ToastClose aria-label="Dismiss notification" data-slot="toast-close" class={toastCornerOrbClass}>
                <Icon name="x" class="!size-3" />
              </ToastClose>
            </div>
            <div
              data-motion=""
              class={cn(
                "pointer-events-auto min-h-0 overflow-y-visible pl-3.5 text-small transition-opacity duration-(--speed-regularTransition) [overflow-x:clip] group-data-expanded/toast:opacity-100 group-not-data-front/toast:group-not-data-expanded/toast:pointer-events-none group-not-data-front/toast:group-not-data-expanded/toast:opacity-0",
                body().stackedActionLayout ? "flex flex-col gap-2 py-2.5 pr-3.5" : cn("py-3", "flex items-center justify-between gap-1.5", body().inlineContentEndPad),
              )}
            >
              <div class={cn("flex min-h-0 min-w-0 flex-col gap-0.5", body().stackedActionLayout ? "pr-5" : "flex-1")}>
                <div class={cn("flex min-w-0 gap-2", !body().stackedActionLayout && !body().hasTrailingControls && "pr-6")}>
                  <Show
                    when={data()?.leadingIcon}
                    fallback={
                      <Show when={type() !== "default"}>
                        <div class="[&>svg]:h-lh [&>svg]:w-4 [&_svg]:pointer-events-none [&_svg]:shrink-0" data-slot="toast-icon">
                          <Switch>
                            <Match when={type() === "success"}><Icon name="check-circle" class={"!h-lh !w-4 " + ICON_CLASS} /></Match>
                            <Match when={type() === "info"}><Icon name="warning-circle" class={"!h-lh !w-4 rotate-180 " + ICON_CLASS} /></Match>
                            <Match when={type() === "loading"}><Icon name="arrow-clockwise" class={"!h-lh !w-4 motion-safe:animate-spin " + ICON_CLASS} /></Match>
                            <Match when={type() === "error" || type() === "warning"}><Icon name="warning-circle" class={"!h-lh !w-4 " + ICON_CLASS} /></Match>
                          </Switch>
                        </div>
                      </Show>
                    }
                  >
                    {(leadingIcon) => (
                      <div class="flex h-lh w-4 shrink-0 items-center justify-center" data-slot="toast-icon">
                        {leadingIcon()()}
                      </div>
                    )}
                  </Show>
                  <ToastTitle class="min-w-0 wrap-break-word font-medium" data-slot="toast-title" />
                </div>
                <ToastDescription class={cn("min-w-0 select-text wrap-break-word text-labelMuted", errorDescriptionClampClass(item.type, item.description))} data-slot="toast-description" />
              </div>
              <Show when={body().hasTrailingControls}>
                <div class={cn("flex items-center gap-1.5", body().stackedActionLayout ? "w-full justify-end" : "shrink-0")}>
                  <Show when={body().copyErrorText}>{(text) => <CopyErrorButton text={text()} />}</Show>
                  <Show when={item.action}>
                    <ToastAction data-slot="toast-action" class={buttonClass(body().actionVariant, "xs", "shrink-0")} />
                  </Show>
                </div>
              </Show>
            </div>
          </Toast>
        )
      }}
    </ToastRegion>
  )
}
