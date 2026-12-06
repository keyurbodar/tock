import { createSignal } from "solid-js"
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "~/components/ui/form-field"
import { PasswordInput } from "~/components/ui/password-input"
import { Button } from "~/components/ui/button"
import { rpc } from "../lib/rpc"

const ERROR = {
  empty: "Enter your access key.",
  offline: "Couldn’t reach Tock. Check your connection and try again.",
  wrong: "That key didn’t work. Check it and try again.",
} as const

/** The lock over the app while it has no session: a modal dialog nothing dismisses but the right access key. */
export function Gate() {
  const [key, setKey] = createSignal("")
  const [state, setState] = createSignal<"idle" | "checking" | keyof typeof ERROR>("idle")
  const error = () => {
    const now = state()
    return now === "idle" || now === "checking" ? undefined : ERROR[now]
  }
  const unlock = async (e: SubmitEvent) => {
    e.preventDefault()
    if (state() === "checking") return
    if (!key().trim()) return setState("empty")
    setState("checking")
    const res = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: key() }), signal: AbortSignal.timeout(10_000) }).catch(() => null)
    if (!res) return setState("offline")
    if (!res.ok) return setState("wrong")
    rpc.start()
  }
  return (
    <Dialog open modal dismissible={false}>
      <DialogPopup class="max-w-85" showCloseButton={false} bottomStickOnMobile={false} initialFocus="input">
        <form class="flex flex-col items-center gap-1.5 px-5 pt-5.5 pb-4.5 text-center text-body text-secondary" novalidate onSubmit={unlock}>
          <span class="mb-2 font-serif text-page-title text-primary">Tock</span>
          <DialogTitle class="text-heading">Unlock Tock</DialogTitle>
          <DialogDescription>Enter your access key to open your chats.</DialogDescription>
          <Field class="mt-3.5 w-full items-start" name="key" invalid={error() !== undefined && state() !== "offline"}>
            <FieldLabel>Access key</FieldLabel>
            <PasswordInput autoComplete="current-password" placeholder="Paste your key" value={key()} onValueChange={(next) => (setKey(next), setState("idle"))} />
            <FieldError match={error() !== undefined}>{error()}</FieldError>
          </Field>
          <Button type="submit" variant="default" size="default" class="mt-2 w-full" aria-disabled={state() === "checking" ? "true" : undefined}>
            {state() === "checking" ? "Checking…" : "Unlock"}
          </Button>
        </form>
      </DialogPopup>
    </Dialog>
  )
}
