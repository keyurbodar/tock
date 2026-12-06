import { createSignal, onCleanup } from "solid-js"
import { behavior } from "~/lib/behavior"
import { MenuItem, MenuItemLabel } from "~/components/ui/menu"
import { Icon, type IconName } from "~/components/ui/icon"
import { announce } from "../shell/announce"

/**
 * A menu item that answers on itself (torph's Copy → Copied): once the work lands, the label morphs to the done word,
 * holds a beat so you read it, then the menu closes. A failure morphs it to the failure word instead, so it never claims
 * a success it didn't have. Nothing appears anywhere else.
 */
export function DoneItem(props: {
  value: string
  icon: IconName
  label: string
  done: string
  failed?: string
  run: () => Promise<unknown> | unknown
  close: () => void
  danger?: boolean
}) {
  const [state, setState] = createSignal<"idle" | "done" | "failed">("idle")
  let closing: ReturnType<typeof setTimeout> | undefined
  let gone = false
  onCleanup(() => {
    gone = true
    clearTimeout(closing)
  })
  return (
    <MenuItem
      value={props.value}
      variant={props.danger ? "destructive" : "default"}
      data-done={state() === "idle" ? undefined : state()}
      closeOnSelect={false}
      onSelect={async () => {
        if (state() !== "idle") return
        try {
          await props.run()
          if (gone) return
          setState("done")
          announce(props.done)
        } catch {
          if (gone) return
          setState("failed")
          announce(props.failed ?? "Couldn’t do that")
        }
        closing = setTimeout(() => props.close(), behavior.ackSettleMs)
      }}
    >
      <Icon name={state() === "done" ? "check" : state() === "failed" ? "x" : props.icon} />
      <MenuItemLabel class="[contain:layout_paint]">
        {state() === "done" ? props.done : state() === "failed" ? (props.failed ?? "Couldn’t do that") : props.label}
      </MenuItemLabel>
    </MenuItem>
  )
}
