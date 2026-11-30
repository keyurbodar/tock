import { createSignal } from "solid-js"
import { behavior } from "@tock/tokens/cds"
import { MenuItem, MenuItemIcon } from "~/components/ui/menu"
import { MorphIcon } from "~/components/ui/morph-icon"
import { TextMorph } from "~/lib/motion"
import type { IconName } from "~/components/ui/icon"
import { announce } from "../shell/announce"

/**
 * A menu item that answers on itself (torph's Copy → Copied, Keyur's reference): the menu stays open while its icon
 * morphs to a check and its label rolls to the done word, holds a beat so you read it, then the menu closes. A failure
 * rolls to the failure word instead. Nothing appears anywhere else.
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
     
      data-danger={props.danger ? "" : undefined}
      data-done={state() === "idle" ? undefined : state()}
      closeOnSelect={false}
      onSelect={async () => {
        if (state() !== "idle") return
        try {
          await props.run()
          setState("done")
          announce(props.done)
        } catch {
          setState("failed")
          announce(props.failed ?? "Couldn’t do that")
        }
        setTimeout(() => props.close(), behavior.ackSettleMs)
      }}
    >
      <MenuItemIcon>
        <MorphIcon name={state() === "done" ? "check" : state() === "failed" ? "x" : props.icon} size="menu" />
      </MenuItemIcon>
      <TextMorph value={state() === "done" ? props.done : state() === "failed" ? (props.failed ?? "Couldn’t do that") : props.label} mode="calm" />
    </MenuItem>
  )
}
