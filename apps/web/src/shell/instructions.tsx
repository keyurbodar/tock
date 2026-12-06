/**
 * Channel instructions: Duet's dialog (screen 08). Title and Close, the channel's name, a 176px text area, one line on
 * what the instructions do, then Cancel and Save. Tock's server has no field for them yet, so they are kept in this
 * browser per channel.
 */
import { createEffect, createMemo, createSignal } from "solid-js"
import { Dialog, DialogClose, DialogDescription, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Button, buttonClass } from "~/components/ui/button"
import { Textarea } from "~/components/ui/field"
import { Field, FieldDescription, FieldLabel } from "~/components/ui/form-field"
import { Icon } from "~/components/ui/icon"
import { saveThreadInstructions, titleOf, type Session } from "../state/app"

const [instructing, setInstructing] = createSignal<Session>()
export { setInstructing }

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
  /** The channel the dialog is for, kept while it closes, so its name stays through the way out. */
  const channel = createMemo<Session | undefined>((last) => instructing() ?? last)
  createEffect(instructing, (session) => void (session && setText(read(session.id))))
  const close = () => setInstructing(undefined)
  const save = () => {
    const session = instructing()
    if (session) {
      try {
        if (text().trim()) localStorage.setItem(key(session.id), text())
        else localStorage.removeItem(key(session.id))
      } catch {}
      void saveThreadInstructions(session.id, text())
    }
    close()
  }
  return (
    <Dialog open={Boolean(instructing())} onOpenChange={(next: boolean) => void (next || close())}>
      <DialogPopup class="max-w-130" showCloseButton={false} initialFocus="textarea">
        <div class="flex items-start gap-xs ps-6 pe-4.5 pt-4.5">
          <DialogTitle class="min-w-0 flex-1 text-title font-header text-primary">Instructions</DialogTitle>
          <DialogClose aria-label="Close" class={buttonClass("ghost", "icon-sm")}>
            <Icon class="size-5" name="x" />
          </DialogClose>
        </div>
        <DialogDescription class="px-6 pt-1.5"># {titleOf(channel())}</DialogDescription>
        <Field class="gap-2 px-6 pt-6">
          <FieldLabel class="sr-only">Instructions</FieldLabel>
          <Textarea placeholder="How should Claude work in this channel?" class="h-44 px-md py-2" value={text()} onValueChange={(value: string) => setText(value)} />
          <FieldDescription>Claude follows these instructions in this channel and its tasks.</FieldDescription>
        </Field>
        <div class="flex justify-end gap-xs px-6 pt-5.5 pb-6.5">
          <DialogClose class={buttonClass("secondary", "sm")}>Cancel</DialogClose>
          <Button size="sm" variant="primary" onClick={save}>
            Save
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  )
}
