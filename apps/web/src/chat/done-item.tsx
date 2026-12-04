import { createSignal } from "solid-js"
import { behavior } from "~/lib/behavior"
import { MenuItem, MenuItemLabel } from "~/components/ui/menu"
import { Icon, type IconName } from "~/components/ui/icon"
import { announce } from "../shell/announce"
import { Morph } from "~/components/ui/morph"

/**
 * A menu item that answers on itself (torph's Copy → Copied): the label morphs to the done word the moment it is picked,
 * without waiting on the work, holds a beat so you read it, then the menu closes. A failure morphs it on to the failure
 * word instead. Nothing appears anywhere else.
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
  return (
    <MenuItem
      value={props.value}
      variant={props.danger ? "destructive" : "default"}
      data-done={state() === "idle" ? undefined : state()}
      closeOnSelect={false}
      onSelect={async () => {
        if (state() !== "idle") return
        setState("done")
        announce(props.done)
        try {
          await props.run()
        } catch {
          setState("failed")
          announce(props.failed ?? "Couldn’t do that")
        }
        setTimeout(() => props.close(), behavior.ackSettleMs)
      }}
    >
      <Icon name={state() === "done" ? "check" : state() === "failed" ? "x" : props.icon} />
      <MenuItemLabel>
        <Morph text={state() === "done" ? props.done : state() === "failed" ? (props.failed ?? "Couldn’t do that") : props.label} />
      </MenuItemLabel>
    </MenuItem>
  )
}
