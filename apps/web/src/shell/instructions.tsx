/**
 * Channel instructions: Duet's dialog (screen 08). Title and Close, the channel's name, a 176px text area, one line on
 * what the instructions do, then Cancel and Save. Tock's server has no field for them yet, so they are kept in this
 * browser per channel.
 */
import { createEffect, createSignal } from "solid-js"
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Button } from "~/components/ui/button"
import { Textarea } from "~/components/ui/field"
import { Icon } from "~/components/ui/icon"
import { titleOf, type Session } from "../state/app"

export const [instructing, setInstructing] = createSignal<Session>()

const key = (id: string) => `tock:instructions:${id}`
const read = (id: string) => {
  try {
    return localStorage.getItem(key(id)) ?? ""
  } catch {
    return ""
  }
}

export function Instructions() {
  const [text, setText] = createSignal("")
  createEffect(instructing, (session) => void (session && setText(read(session.id))))
  const close = () => setInstructing(undefined)
  const save = () => {
    const session = instructing()
    if (session) {
      try {
        if (text().trim()) localStorage.setItem(key(session.id), text())
        else localStorage.removeItem(key(session.id))
      } catch {}
    }
    close()
  }
  return (
    <Dialog open={Boolean(instructing())} onOpenChange={(next: boolean) => void (next || close())}>
      <DialogPopup class="max-w-130" showCloseButton={false} initialFocus="textarea">
        <div class="flex items-start gap-xs ps-6 pe-4.5 pt-4.5">
          <DialogTitle class="min-w-0 flex-1 text-title font-header text-primary">Instructions</DialogTitle>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={close}>
            <Icon class="size-5" name="x" />
          </Button>
        </div>
        <DialogDescription class="px-6 pt-1.5"># {titleOf(instructing())}</DialogDescription>
        <div class="flex flex-col gap-2 px-6 pt-6">
          <Textarea aria-label="Instructions" placeholder="How should Claude work in this channel?" class="h-44 px-md py-2" value={text()} onValueChange={(value: string) => setText(value)} />
          <p class="text-footnote text-secondary">Claude follows these instructions in this channel and its tasks.</p>
        </div>
        <div class="flex justify-end gap-xs px-6 pt-5.5 pb-6.5">
          <Button size="sm" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={save}>
            Save
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  )
}
