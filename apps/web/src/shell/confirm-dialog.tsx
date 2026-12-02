import { createSignal, onCleanup, Show } from "solid-js"
import { completeConfirmDialogClose, readConfirmDialogState, respondToConfirmDialog, subscribeConfirmDialogHost } from "@tock/client/confirmDialog"
import { AlertDialog, AlertDialogClose, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogPopup, AlertDialogTitle } from "~/components/ui/alert-dialog"
import { Button, buttonClass } from "~/components/ui/button"

const QUESTION_MARK = /[?？]/

/** t3code ConfirmDialogHost resolveConfirmDialogCopy: the question line is the title, the rest the description. */
function copyOf(message: string): { title: string; description: string | null } {
  const normalized = message.trim()
  const lines = normalized.split("\n")
  const question = lines.findIndex((line) => QUESTION_MARK.test(line.trim().slice(-1)))
  if (question >= 0) return { title: lines[question]!.trim(), description: lines.filter((_, index) => index !== question).join("\n").trim() || null }
  const mark = normalized.search(QUESTION_MARK)
  if (mark >= 0) return { title: normalized.slice(0, mark + 1).trim(), description: normalized.slice(mark + 1).trim() || null }
  return { title: "Confirm action", description: normalized || "This action requires your confirmation." }
}

/** t3code:apps/web/src/components/ConfirmDialogHost.tsx: the one themed host requestConfirmDialog answers through. */
export function ConfirmDialogHost() {
  const [state, setState] = createSignal(readConfirmDialogState())
  onCleanup(subscribeConfirmDialogHost(() => setState(readConfirmDialogState())))
  const copy = () => copyOf(state().status === "idle" ? "" : (state() as { message: string }).message)
  const variant = () => (state().status === "idle" ? "default" : (state() as { variant: "default" | "destructive" }).variant)
  return (
    <AlertDialog open={state().status === "confirming"} onOpenChange={(open) => void (!open && respondToConfirmDialog(false))} onOpenChangeComplete={(open) => void (!open && completeConfirmDialogClose())}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy().title}</AlertDialogTitle>
          <Show when={copy().description}>{(description) => <AlertDialogDescription class="whitespace-pre-line">{description()}</AlertDialogDescription>}</Show>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose class={buttonClass("outline")}>Cancel</AlertDialogClose>
          <Button variant={variant()} onClick={() => respondToConfirmDialog(true)}>
            Confirm
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  )
}
