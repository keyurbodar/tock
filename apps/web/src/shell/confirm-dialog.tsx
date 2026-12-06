import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { overlays, type ConfirmEntry, type ConfirmOptions } from "~/components/ui/overlays"
import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "~/components/ui/alert-dialog"
import { buttonClass } from "~/components/ui/button"

/** What `confirm()` takes here: ui-sdk's question, and whether agreeing destroys something, which paints its button as danger. */
export type ConfirmQuestion = ConfirmOptions & { variant?: "default" | "destructive" }

/**
 * The host for ui-sdk's `confirm()` (~/components/ui/overlays): it draws every question in the shared overlay registry
 * as Tock's alert dialog, one at a time in the order they were asked. Mount it once, in the shell.
 */
export function ConfirmDialogHost() {
  const [entries, setEntries] = createSignal(overlays.entries())
  onCleanup(overlays.subscribe(() => setEntries(overlays.entries())))
  onCleanup(overlays.attachHost())
  return <For each={entries().filter((entry) => entry.type === "confirm")}>{(entry) => <Question entry={entry.data as ConfirmEntry<ConfirmQuestion>} />}</For>
}

function Question(props: { entry: ConfirmEntry<ConfirmQuestion> }) {
  // ui-sdk's host contract: open the entry once its dialog is rendered, and report it done if it leaves before that.
  createEffect(
    () => props.entry,
    (entry) => {
      let waiting = true
      queueMicrotask(() => {
        if (!waiting) return
        waiting = false
        entry.open()
      })
      return () => {
        if (!waiting) return
        waiting = false
        entry.done()
      }
    },
  )
  const question = () => props.entry.payload
  return (
    <AlertDialog controller={props.entry.controller} onOpenChangeComplete={(open) => void (!open && props.entry.done())}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{question()?.title}</AlertDialogTitle>
          <Show when={question()?.description}>{(description) => <AlertDialogDescription class="whitespace-pre-line">{description()}</AlertDialogDescription>}</Show>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose class={buttonClass("outline")}>{question()?.cancelLabel ?? "Cancel"}</AlertDialogClose>
          <AlertDialogClose value="confirm" class={buttonClass(question()?.variant ?? "default")}>
            {question()?.confirmLabel ?? "Confirm"}
          </AlertDialogClose>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}
