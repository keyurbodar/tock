import { createSignal, Show } from "solid-js"
import { Input } from "~/components/ui/field"
import { Button } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"
import { rpc } from "../lib/rpc"

export function Gate() {
  const [key, setKey] = createSignal("")
  const [state, setState] = createSignal<"idle" | "checking" | "wrong" | "empty" | "offline">("idle")
  const failed = () => state() === "wrong" || state() === "empty" || state() === "offline"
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
    <div class="fixed inset-0 z-(--z-dialog) grid place-items-center dialog-backdrop">
      <form class="bg-surface-panel shadow-lg flex w-[min(21.25rem,calc(100vw-2rem))] flex-col items-center gap-1.5 rounded-2xl px-5 pt-5.5 pb-4.5 text-center text-secondary text-body" novalidate onSubmit={unlock}>
        <span class="mb-2 font-serif text-page-title text-primary">Tock</span>
        <b class="font-semibold text-primary text-heading leading-snug">Unlock Tock</b>
        <span>Enter your access key to open your chats.</span>
        <label for="gate-key" class="mt-3.5 self-start font-medium text-primary text-body">
          Access key
        </label>
        <div class="relative flex w-full items-center gap-2 rounded-md bg-line-strong px-3 text-base text-primary ring-fill-accent transition-shadow duration-snap has-focus-visible:ring-1 has-aria-invalid:ring-1 has-aria-invalid:ring-fill-danger pointer-fine:text-body [&_input]:h-8.5 [&_input]:min-w-0 [&_input]:flex-1 [&_input]:bg-transparent [&_input]:outline-none [&_input]:placeholder:text-muted sm:[&_input]:h-7.5">
          <Icon name="key" class="size-4 text-secondary" />
          <Input bare id="gate-key" type="password" name="key" autocomplete="current-password" placeholder="Paste your key" aria-invalid={state() === "wrong" || state() === "empty" ? "true" : undefined} aria-describedby={failed() ? "gate-error" : undefined} value={key()} onValueChange={(next) => (setKey(next), setState("idle"))} autofocus />
        </div>
        <Show when={failed()}>
          <span id="gate-error" role="alert" class="text-danger text-caption">{state() === "empty" ? "Enter your access key." : state() === "offline" ? "Couldn’t reach Tock. Check your connection and try again." : "That key didn’t work. Check it and try again."}</span>
        </Show>
        <Button type="submit" variant="default" size="default" class="mt-2 w-full" aria-disabled={state() === "checking" ? "true" : undefined}>
          {state() === "checking" ? "Checking…" : "Unlock"}
        </Button>
      </form>
    </div>
  )
}
