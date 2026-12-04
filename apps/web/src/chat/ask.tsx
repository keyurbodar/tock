import { createSignal, For, Show } from "solid-js"
import { Button } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { rpc } from "../lib/rpc"
import type { Ask } from "./items"
import { answerAsk, app } from "../state/app"

/** A cached transcript can show an ask that was answered since; its controls wait for the server before they appear. */
const live = (sessionId: string) => app.threads[sessionId]?.fresh === true

const answeredText = (ask: Ask, answer: string) => {
  if (ask.kind === "secret") return answer === "stored" ? "Saved " + ask.options[0] + " to your vault." : "You didn’t share " + ask.options[0] + "."
  return "You answered: " + answer
}

/**
 * The plain control an ask needs so the run can go on: the question as text, one button per option, a typed answer, and
 * for a secret a masked field that saves to the vault. Several questions answer as one "question: answer" line each.
 */
export function PlainAsk(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  const [sent, setSent] = createSignal<string>()
  const answer = () => props.answer ?? sent()
  const send = (value: string) => {
    if (!value.trim() || sent()) return
    setSent(value.trim())
    void answerAsk(props.sessionId, value.trim())
  }
  return (
    <div class="flex flex-col gap-2 text-sm" role="group" aria-label={props.ask.question || "Needs your answer"}>
      <Show
        when={answer()}
        fallback={
          <Show when={props.pending && live(props.sessionId)} fallback={<p dir="auto">{props.ask.question}</p>}>
            <Show when={props.ask.kind === "secret"} fallback={<AnswerControl ask={props.ask} onSend={send} />}>
              <SecretControl ask={props.ask} onDone={send} />
            </Show>
          </Show>
        }
      >
        {(value) => (
          <>
            <p dir="auto">{props.ask.question}</p>
            <p class="whitespace-pre-line text-muted-foreground" dir="auto">
              {answeredText(props.ask, value())}
            </p>
          </>
        )}
      </Show>
    </div>
  )
}

function AnswerControl(props: { ask: Ask; onSend: (value: string) => void }) {
  const questions = () => (props.ask.kind === "question" ? props.ask.questions : [{ question: props.ask.question, options: props.ask.options, multiple: false }])
  const [answers, setAnswers] = createSignal<readonly string[]>([])
  const set = (index: number, value: string) => setAnswers((all) => Object.assign([...all], { [index]: value }))
  const toggle = (index: number, option: string) => {
    const now = (answers()[index] ?? "").split(", ").filter(Boolean)
    set(index, (now.includes(option) ? now.filter((o) => o !== option) : [...now, option]).join(", "))
  }
  const single = () => questions().length === 1 && !questions()[0]!.multiple
  const submit = () => {
    const all = questions()
    const typed = all.map((_, index) => (answers()[index] ?? "").trim())
    if (typed.some((value) => !value)) return
    props.onSend(all.length === 1 ? typed[0]! : all.map((q, index) => q.question + ": " + typed[index]).join("\n"))
  }
  return (
    <>
      <Show when={props.ask.summary}>{(summary) => <pre class="whitespace-pre-wrap font-mono text-xs">{summary()}</pre>}</Show>
      <For each={questions()}>
        {(question, index) => (
          <div class="flex flex-col gap-1">
            <p dir="auto">{question.question}</p>
            <div class="flex flex-wrap gap-1">
              <For each={question.options}>
                {(option) => (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-pressed={question.multiple ? String((answers()[index()] ?? "").split(", ").includes(option)) as "true" | "false" : undefined}
                    onClick={() => (single() ? props.onSend(option) : question.multiple ? toggle(index(), option) : set(index(), option))}
                  >
                    {option}
                  </Button>
                )}
              </For>
            </div>
            <Show when={props.ask.kind !== "approval"}>
              <Input value={answers()[index()] ?? ""} onValueChange={(value) => set(index(), value)} placeholder="Type an answer" aria-label={"Answer to " + question.question} />
            </Show>
          </div>
        )}
      </For>
      <Show when={props.ask.kind !== "approval"}>
        <Button size="xs" class="self-start" onClick={submit}>
          Send
        </Button>
      </Show>
    </>
  )
}

function SecretControl(props: { ask: Ask; onDone: (value: string) => void }) {
  const [value, setValue] = createSignal("")
  const [failed, setFailed] = createSignal(false)
  const name = () => props.ask.options[0]!
  const save = async () => {
    if (!value().trim()) return void setFailed(true)
    try {
      await rpc.call("vault.set", { name: name(), value: value(), description: props.ask.question, scopes: "", origin: props.ask.summary ?? "" })
      setValue("")
      props.onDone("stored")
    } catch {
      setFailed(true)
    }
  }
  return (
    <form class="flex flex-col gap-1" onSubmit={(event) => (event.preventDefault(), void save())}>
      <p dir="auto">{props.ask.question || "Provide " + name()}</p>
      <Show when={props.ask.summary}>{(origin) => <p class="text-muted-foreground">Only ever sent to {origin()}.</p>}</Show>
      <Input type="password" autocomplete="off" spellcheck={false} value={value()} onValueChange={(next) => (setValue(next), setFailed(false))} placeholder={name()} aria-label={"Value for " + name()} aria-invalid={failed() ? "true" : undefined} />
      <Show when={failed()}>
        <p class="text-destructive-foreground">Couldn’t save it. Paste the value and try again.</p>
      </Show>
      <div class="flex gap-1">
        <Button size="xs" type="submit">
          Save to vault
        </Button>
        <Button size="xs" type="button" variant="ghost-muted" onClick={() => props.onDone("declined")}>
          Don’t share
        </Button>
      </div>
    </form>
  )
}
