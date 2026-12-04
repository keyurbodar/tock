import { createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { behavior } from "~/lib/behavior"
import { announce } from "../shell/announce"
import { Icon } from "~/components/ui/icon"
import { Button, IconButton } from "~/components/ui/button"
import { Input } from "~/components/ui/field"
import { AskAnswered, AskFoot, AskOption, AskQuestion, AskShell } from "~/components/chat/ask"
import { rpc } from "../lib/rpc"
import type { Ask } from "./items"
import { answerAsk, app } from "../state/app"

/** A cached transcript can show an ask that was answered since; its actions wait for the server before they appear. */
const live = (sessionId: string) => app.threads[sessionId]?.fresh === true

/**
 * A multi-question answer is one "question: answer" line per question (what the model reads). The answered view reads it
 * back into pairs, so it can show each question with its answer instead of the raw lines.
 */
export const pairsOf = (ask: Ask, answer: string): { question: string; answer: string }[] => {
  if (ask.kind !== "question") return [{ question: ask.question, answer }]
  if (ask.questions.length <= 1) return [{ question: ask.questions[0]?.question ?? ask.question, answer }]
  const lines = answer.split("\n")
  return ask.questions.map((q, i) => {
    const line = lines[i] ?? ""
    return { question: q.question, answer: line.startsWith(q.question + ": ") ? line.slice(q.question.length + 2) : line }
  })
}

const typing = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return (target.textContent ?? "").trim().length > 0
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
}

/**
 * The ask (Capy's Clarify card, t3code's pending-input behaviour): numbered options (1 to 9, Enter), toggles and Next for a
 * question that takes several, a typed answer, several questions stepping through one card with Back (and the left
 * arrow); answered, it folds to one line with Undo until the answer is sent.
 */
export function AskCard(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  if (untrack(() => props.ask.kind) === "secret") return <SecretAsk sessionId={props.sessionId} ask={props.ask} answer={props.answer} pending={props.pending} />
  if (untrack(() => props.ask.kind) === "feedback") return <FeedbackAsk sessionId={props.sessionId} ask={props.ask} answer={props.answer} pending={props.pending} />
  return <QuestionAsk sessionId={props.sessionId} ask={props.ask} answer={props.answer} pending={props.pending} />
}

/** t3code's SecretRequestCard: the value goes from a masked field into the encrypted vault, and only "stored" reaches the run. */
function SecretAsk(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  const [value, setValue] = createSignal("")
  const [shown, setShown] = createSignal(false)
  const [state, setState] = createSignal<"idle" | "saving" | "failed">("idle")
  const [done, setDone] = createSignal<string>()
  const name = () => props.ask?.options?.[0] || "SECRET"
  const answer = () => props.answer ?? done()
  const save = async () => {
    if (state() === "saving") return
    if (!value().trim()) return void setState("failed")
    setState("saving")
    try {
      await rpc.call("vault.set", { name: name(), value: value(), description: props.ask.question ?? "", scopes: "", origin: props.ask.summary ?? "" })
      setValue("")
      setDone("stored")
      announce(name() + " saved to your vault")
      await answerAsk(props.sessionId, "stored")
    } catch {
      setState("failed")
    }
  }
  return (
    <Show
      when={!answer() && props.pending && live(props.sessionId)}
      fallback={
        <Show when={answer()}>
          {(result) => (
            <AskAnswered tone={result() === "stored" ? "yes" : "no"} icon={result() === "stored" ? "lock-simple" : "x"}>
              {result() === "stored" ? "Saved " : "You didn’t share "}
              <b class="tabular-nums">{name()}</b>
              {result() === "stored" ? " to your vault" : ""}
            </AskAnswered>
          )}
        </Show>
      }
    >
      <AskShell label="Needs a secret" icon="key">
        <AskQuestion>{props.ask.question || `Provide ${name()}`}</AskQuestion>
        <form class="flex flex-col gap-2" onSubmit={(event) => (event.preventDefault(), void save())}>
          <div class="flex items-center gap-1.5">
            <div class="flex h-8 w-full min-w-0 items-center rounded-8 border border-bgBorder bg-bgBase px-2.5 focus-within:border-focusColor focus-within:ring-2 focus-within:ring-focusColor/25">
              <Input
                bare
                type={shown() ? "text" : "password"}
                autocomplete="off"
                spellcheck={false}
                value={value()}
                onValueChange={(next) => {
                  setValue(next)
                  setState("idle")
                }}
                placeholder={"Paste the value of " + name()}
                aria-label={"Value for " + name()}
                aria-invalid={state() === "failed" ? "true" : undefined}
              />
            </div>
            <IconButton type="button" size="icon-sm" label={shown() ? "Hide value" : "Show value"} onClick={() => setShown((now) => !now)}>
              <Icon class="size-3.5" name={shown() ? "eye" : "lock-simple"} />
            </IconButton>
          </div>
          <p class={"text-mini " + (state() === "failed" ? "text-redText" : "text-labelMuted/72")}>
            {state() === "failed" ? (value().trim() ? "Couldn’t save it. Try again." : "Paste the value first.") : props.ask.summary ? "Encrypted in your vault and only ever sent to " + props.ask.summary.replace(/^https:\/\//, "") + ". toast never sees it." : "Encrypted in your vault. toast never sees it."}
          </p>
          <AskFoot
            start={
              <Button type="button" size="xs" variant="ghost-muted" onClick={() => (setDone("declined"), void answerAsk(props.sessionId, "declined"))}>
                Don’t share
              </Button>
            }
            end={
              <Button size="xs" variant="default" type="submit" aria-busy={state() === "saving" ? "true" : undefined}>
                {state() === "saving" ? "Saving…" : "Save to vault"}
              </Button>
            }
          />
        </form>
      </AskShell>
    </Show>
  )
}

/** t3code's FeedbackRequestCard: Good or Needs work, an optional line, answered in the card. */
function FeedbackAsk(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  const [verdict, setVerdict] = createSignal<"Good" | "Needs work">()
  const [note, setNote] = createSignal("")
  const [done, setDone] = createSignal<string>()
  const answer = () => props.answer ?? done()
  const submit = () => {
    const v = verdict()
    if (!v) return
    const value = note().trim() ? v + ": " + note().trim() : v
    setDone(value)
    void answerAsk(props.sessionId, value)
  }
  return (
    <Show
      when={!answer() && props.pending && live(props.sessionId)}
      fallback={
        <Show when={answer()}>
          {(value) => (
            <AskAnswered tone={value().startsWith("Good") ? "yes" : "no"} icon={value().startsWith("Good") ? "check" : "arrow-counter-clockwise"}>
              You said <b>{value()}</b>
            </AskAnswered>
          )}
        </Show>
      }
    >
      <AskShell label="How did this go?" icon="chat-circle">
        <AskQuestion>{props.ask.question}</AskQuestion>
        <div class="flex flex-col">
          <For each={["Good", "Needs work"] as const} keyed={false}>
            {(option, index) => <AskOption index={index} label={option()} on={verdict() === option()} onClick={() => setVerdict(option())} />}
          </For>
        </div>
        <form onSubmit={(event) => (event.preventDefault(), submit())}>
          <Input value={note()} onValueChange={setNote} placeholder="Anything to add? (optional)" aria-label="Anything to add" />
        </form>
        <AskFoot
          end={
            <Button size="xs" variant="default" disabled={!verdict()} onClick={submit}>
              Send
            </Button>
          }
        />
      </AskShell>
    </Show>
  )
}

function QuestionAsk(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  const [chosen, setChosen] = createSignal<string>()
  const [step, setStep] = createSignal(0)
  const [picked, setPicked] = createSignal<number>()
  const [ticks, setTicks] = createSignal<readonly string[]>([])
  const [other, setOther] = createSignal("")
  const [held, setHeld] = createSignal(false)
  const [answers, setAnswers] = createSignal<readonly string[]>([])
  let timer: ReturnType<typeof setTimeout> | undefined
  const answer = () => props.answer ?? chosen()
  const many = () => props.ask.kind === "question" && props.ask.questions.length > 1
  const current = () => props.ask.questions[step()] ?? props.ask.questions[0] ?? { question: props.ask.question, options: props.ask.options, multiple: false }
  const options = () => (props.ask.kind === "approval" ? props.ask.options : current().options)
  const flush = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    setHeld(false)
    const value = chosen()
    if (value !== undefined) void answerAsk(props.sessionId, value)
  }
  const fold = (value: string) => {
    setChosen(value)
    setHeld(true)
    timer = setTimeout(flush, behavior.askUndoMs)
  }
  /** One question answered (an option, several, or typed): the next question, or the fold. */
  const settle = (value: string) => {
    if (chosen() || !props.pending || !value.trim()) return
    const index = step()
    const next = [...answers()]
    next[index] = many() ? current().question + ": " + value.trim() : value.trim()
    setAnswers(next)
    setPicked(undefined)
    setTicks([])
    setOther("")
    if (many() && index < props.ask.questions.length - 1) return void setStep(index + 1)
    fold(many() ? next.join("\n") : next[0]!)
  }
  const choose = (option: string) => {
    if (current().multiple && props.ask.kind === "question") return void setTicks((all) => (all.includes(option) ? all.filter((o) => o !== option) : [...all, option]))
    settle(option)
  }
  const back = () => {
    if (step() === 0) return
    setStep(step() - 1)
    setPicked(undefined)
    setTicks([])
    setOther("")
  }
  const undo = () => {
    clearTimeout(timer)
    timer = undefined
    setAnswers([])
    setHeld(false)
    setStep(0)
    setPicked(undefined)
    setTicks([])
    setOther("")
    setChosen(undefined)
  }
  const onKey = (event: KeyboardEvent) =>
    untrack(() => {
      if (answer() || !props.pending || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return
      const digit = Number(event.key)
      if (Number.isInteger(digit) && digit >= 1 && digit <= options().length) {
        event.preventDefault()
        if (current().multiple) return choose(options()[digit - 1]!)
        return void setPicked(digit - 1)
      }
      if (event.key === "ArrowLeft" && step() > 0) return void (event.preventDefault(), back())
      const index = picked()
      if (event.key === "Enter" && (index !== undefined || ticks().length)) {
        event.preventDefault()
        event.stopPropagation()
        if (current().multiple) settle(ticks().join(", "))
        else choose(options()[index!]!)
      }
    })
  window.addEventListener("keydown", onKey, true)
  onCleanup(() => window.removeEventListener("keydown", onKey, true))
  onCleanup(flush)
  const approval = () => props.ask.kind === "approval"
  return (
    <Show when={!answer() && props.pending && live(props.sessionId)} fallback={<Show when={answer()}>{(value) => <Answered ask={props.ask} value={value()} held={held()} onUndo={undo} />}</Show>}>
      <div class="contents" ref={() => announce("Needs you: " + untrack(() => props.ask.question))}>
        <AskShell label={approval() ? "Needs your approval" : "Needs your answer"} icon="hand" step={many() ? { at: step(), of: props.ask.questions.length } : undefined}>
          <AskQuestion>{approval() ? props.ask.question : current().question}</AskQuestion>
          <Show when={props.ask.summary}>{(summary) => <pre class="max-h-40 overflow-auto rounded-6 bg-conversationCardBg px-2.5 py-2 font-monospace text-mini whitespace-pre-wrap text-labelMuted">{summary()}</pre>}</Show>
          <Show
            when={!approval()}
            fallback={
              <AskFoot
                end={
                  <For each={props.ask.options.toReversed()} keyed={false}>
                    {(option) => (
                      <Button size="xs" variant={option() === "Approve" ? "default" : "ghost-muted"} data-option={option()} onClick={() => choose(option())}>
                        {option()}
                      </Button>
                    )}
                  </For>
                }
              />
            }
          >
            <div class="flex flex-col" role={current().multiple ? "group" : undefined}>
              <For each={options()} keyed={false}>
                {(option, index) => <AskOption index={index} label={option()} multiple={current().multiple} on={picked() === index} checked={ticks().includes(option())} onClick={() => choose(option())} />}
              </For>
            </div>
            <form onSubmit={(event) => (event.preventDefault(), settle(other()))}>
              <Input value={other()} onValueChange={setOther} placeholder="Or type an answer" aria-label="Type your own answer" />
            </form>
            <Show when={step() > 0 || current().multiple || other().trim()}>
              <AskFoot
                start={
                  <Show when={step() > 0}>
                    <Button size="xs" variant="ghost-muted" onClick={back}>
                      Back
                    </Button>
                  </Show>
                }
                end={
                  <Button size="xs" variant="default" disabled={!(current().multiple ? ticks().length : other().trim())} onClick={() => settle(current().multiple ? ticks().join(", ") : other())}>
                    {many() && step() < props.ask.questions.length - 1 ? "Next" : "Send"}
                  </Button>
                }
              />
            </Show>
          </Show>
        </AskShell>
      </div>
    </Show>
  )
}

/** The answered ask: "You chose X" (or "You approved …"); several questions list each with its answer. */
function Answered(props: { ask: Ask; value: string; held: boolean; onUndo: () => void }) {
  const pairs = () => pairsOf(props.ask, props.value)
  const denied = () => props.ask.kind === "approval" && props.value === "Deny"
  const undo = () => (
    <Show when={props.held}>
      <Button size="xs" variant="ghost-muted" onClick={() => props.onUndo()}>
        Undo
      </Button>
    </Show>
  )
  return (
    <Show
      when={pairs().length > 1}
      fallback={
        <AskAnswered tone={denied() ? "no" : "yes"} icon={denied() ? "x" : "check"} undo={undo()}>
          <Show when={props.ask.kind === "approval"} fallback={<>You chose <b>{props.value}</b></>}>
            {denied() ? "You declined " : "You approved "}
            <b>{props.ask.question.replace(/\?$/, "")}</b>
          </Show>
        </AskAnswered>
      }
    >
      <div class="flex flex-col gap-1 self-start">
        <AskAnswered tone="yes" icon="check" undo={undo()}>
          Answered <b>{pairs().length} questions</b>
        </AskAnswered>
        <dl class="flex flex-col gap-1 pl-6 text-small">
          <For each={pairs()} keyed={false}>
            {(pair) => (
              <div>
                <dt class="text-labelMuted/72" dir="auto">{pair().question}</dt>
                <dd class="text-labelBase" dir="auto">{pair().answer}</dd>
              </div>
            )}
          </For>
        </dl>
      </div>
    </Show>
  )
}
