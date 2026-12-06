/**
 * New channel: Duet's dialog (screen 05). A 400px card with its title and Close, one line on what a channel is, a
 * Name field, then Cancel and Create; Create stays off until the name has a letter in it.
 */
import { createSignal } from "solid-js"
import { useNavigate } from "@solidjs/router"
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Button } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { createChannel } from "../state/app"

export const [naming, setNaming] = createSignal(false)

export function NewChannel() {
  const navigate = useNavigate()
  const [name, setName] = createSignal("")
  const close = () => (setNaming(false), setName(""))
  const create = () => {
    const title = name().trim()
    if (!title) return
    close()
    navigate(`/t/${createChannel(title)}`)
  }
  return (
    <Dialog open={naming()} onOpenChange={(next: boolean) => void (next || close())}>
      <DialogPopup class="max-w-100" showCloseButton={false} initialFocus="input">
        <form class="flex flex-col" onSubmit={(event) => (event.preventDefault(), create())}>
          <div class="flex items-start gap-xs ps-6 pe-4.5 pt-4.5">
            <DialogTitle class="min-w-0 flex-1 text-title font-header text-primary">New channel</DialogTitle>
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Close" onClick={close}>
              <Icon class="size-5" name="x" />
            </Button>
          </div>
          <div class="flex flex-col gap-lg px-6 pt-1 pb-6">
            <DialogDescription>A place to talk about one topic. Your main channel stays as it is.</DialogDescription>
            <label class="flex flex-col gap-1">
              <span class="text-body font-control text-primary">Name</span>
              <Input placeholder="Q4 planning" value={name()} onValueChange={(value: string) => setName(value)} />
            </label>
          </div>
          <div class="flex justify-end gap-xs px-6 pb-6">
            <Button type="button" size="sm" variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={!name().trim()}>
              Create
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  )
}
