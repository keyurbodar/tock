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
      <form class="bg-surface-raised shadow-high flex w-[min(21.25rem,calc(100vw-2rem))] flex-col items-center gap-1.5 rounded-16 px-5 pt-5.5 pb-4.5 text-center text-fg-muted text-sm" novalidate onSubmit={unlock}>
        <img src="/brand/toast-mascot-128.svg" alt="" class="mb-2 size-10 rounded-8" />
        <b class="font-semibold text-fg text-lg leading-snug">Unlock Tock</b>
        <span>Enter your access key to open your chats.</span>
        <label for="gate-key" class="mt-3.5 self-start font-medium text-fg text-sm">
          Access key
        </label>
        <div class="relative flex w-full items-center gap-2 rounded-6 bg-border-strong px-3 text-base text-fg ring-focus transition-shadow duration-(--speed-feedback) has-focus-visible:ring-1 has-aria-invalid:ring-1 has-aria-invalid:ring-danger-solid pointer-fine:text-sm [&_input]:h-8.5 [&_input]:min-w-0 [&_input]:flex-1 [&_input]:bg-transparent [&_input]:outline-none [&_input]:placeholder:text-fg-faint sm:[&_input]:h-7.5">
          <Icon name="key" class="size-4 text-fg-muted" />
          <Input bare id="gate-key" type="password" name="key" autocomplete="current-password" placeholder="Paste your key" aria-invalid={state() === "wrong" || state() === "empty" ? "true" : undefined} aria-describedby={failed() ? "gate-error" : undefined} value={key()} onValueChange={(next) => (setKey(next), setState("idle"))} autofocus />
        </div>
        <Show when={failed()}>
          <span id="gate-error" role="alert" class="text-danger text-xs">{state() === "empty" ? "Enter your access key." : state() === "offline" ? "Couldn’t reach Tock. Check your connection and try again." : "That key didn’t work. Check it and try again."}</span>
        </Show>
        <Button type="submit" variant="default" size="default" class="mt-2 w-full" aria-disabled={state() === "checking" ? "true" : undefined}>
          {state() === "checking" ? "Checking…" : "Unlock"}
        </Button>
      </form>
    </div>
  )
}
