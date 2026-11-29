import { createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { announce } from "../shell/announce"
import { Icon } from "@tock/ui/icon"
import { ack, TextMorph } from "@tock/ui/motion"
import { tokens } from "@tock/tokens"
import { socket } from "../lib/socket"
import type { Ask } from "./items"
import { answerAsk, app } from "../state/app"

/** A cached transcript can show an ask that was answered since; its keys wait for the server before they appear. */
const live = (sessionId: string) => app.threads[sessionId]?.fresh === true

/**
 * A multi-question answer is one "question: answer" line per question (what the model reads). The card reads it back
 * into pairs, so the answered view can show each question with its answer instead of the raw lines.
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
 * The ask, ported from t3code's pending user input and Synara's async input card into Tock's card:
 * - Options as numbered keys (1 to 4, then Enter); a question that allows several shows them as toggles and Continue.
 * - Any question also takes a typed answer ("Something else…"), Enter to send it.
 * - Several questions step through one card, with Back (and the left arrow) to change an earlier answer.
 * - Answered, it folds in place: one line for one question ("You chose …"), or Synara's chip, "3 questions · Answered",
 *   that opens each question with its answer under it. Undo stays until the answer is sent.
 */
export function AskCard(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  if (untrack(() => props.ask.kind) === "secret") return <SecretAsk sessionId={props.sessionId} ask={props.ask} answer={props.answer} pending={props.pending} />
  if (untrack(() => props.ask.kind) === "feedback") return <FeedbackAsk sessionId={props.sessionId} ask={props.ask} answer={props.answer} pending={props.pending} />
  return <QuestionAsk sessionId={props.sessionId} ask={props.ask} answer={props.answer} pending={props.pending} />
}

/**
 * t3code's SecretRequestCard: the value goes from a masked field straight into the encrypted vault, bound to the https
 * origin it is for, and only "stored" reaches the run; the model never sees it and it is never in the chat.
 */
function SecretAsk(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  const [value, setValue] = createSignal("")
  const [shown, setShown] = createSignal(false)
  const [state, setState] = createSignal<"idle" | "saving" | "failed">("idle")
  const [done, setDone] = createSignal<string>()
  const name = () => props.ask.options[0] ?? "SECRET"
  const answer = () => props.answer ?? done()
  const save = async (button: Element | null) => {
    if (state() === "saving") return
    if (!value().trim()) {
      setState("failed")
      if (button) ack.no(button)
      return
    }
    setState("saving")
    try {
      await socket.request("vault.set", { name: name(), value: value(), description: props.ask.question, scopes: "", origin: props.ask.summary ?? "" })
      setValue("")
      setDone("stored")
      announce(name() + " saved to your vault")
      await answerAsk(props.sessionId, "stored")
    } catch {
      setState("failed")
      if (button) ack.no(button)
    }
  }
  const decline = () => (setDone("declined"), void answerAsk(props.sessionId, "declined"))
  return (
    <Show
      when={!answer() && props.pending && live(props.sessionId)}
      fallback={
        <Show when={answer()}>
          {(result) => (
            <div class="tds-ask-done">
              <div class="tds-ask-line">
                <span class="tds-ask-check" data-tone={result() === "stored" ? "yes" : "no"}>
                  <Icon name={result() === "stored" ? "lock-simple" : "x"} size="chip" />
                </span>
                <span>
                  {result() === "stored" ? "Saved " : "You didn’t share "}
                  <b class="num">{name()}</b>
                  {result() === "stored" ? " to your vault" : ""}
                </span>
              </div>
            </div>
          )}
        </Show>
      }
    >
      <div class="tds-ask" data-kind="secret" ref={() => announce("Needs you: " + untrack(() => props.ask.question))}>
        <div class="tds-ask-in">
          <div class="tds-ask-k">
            <Icon name="key" size="menu" />
            Needs a secret
          </div>
          <div class="tds-ask-q" dir="auto">{props.ask.question}</div>
          <form
            class="tds-ask-secret"
            onSubmit={(event) => {
              event.preventDefault()
              void save(event.currentTarget.querySelector("button[type=submit]"))
            }}
          >
            <label class="tds-ask-secret-field" data-failed={state() === "failed" ? "" : undefined}>
              <span class="tds-ask-secret-name num">{name()}</span>
              <input type={shown() ? "text" : "password"} aria-invalid={state() === "failed" ? "true" : undefined} aria-describedby="tds-secret-note" autocomplete="off" spellcheck={false} value={value()} onInput={(event) => (setValue(event.currentTarget.value), setState("idle"))} placeholder="Paste the value" aria-label={"Value for " + name()} />
              <button type="button" class="tds-ib" aria-label={shown() ? "Hide value" : "Show value"} onClick={() => setShown((now) => !now)}>
                <Icon name={shown() ? "eye" : "lock-simple"} size="chip" />
              </button>
            </label>
            <p class="tds-ask-secret-note" id="tds-secret-note">
              {state() === "failed" ? (value().trim() ? "Couldn’t save it. Try again." : "Paste the value first.") : props.ask.summary ? "Encrypted in your vault and only ever sent to " + props.ask.summary.replace(/^https:\/\//, "") + ". toast never sees it." : "Encrypted in your vault. toast never sees it."}
            </p>
            <div class="tds-ask-ks">
              <button type="button" class="tds-key" onClick={decline}>
                Don’t share
              </button>
              <button type="submit" class="tds-key tds-key-cream" aria-disabled={state() === "saving" ? "true" : undefined}>
                <TextMorph value={state() === "saving" ? "Saving…" : "Save to vault"} mode="calm" />
              </button>
            </div>
          </form>
        </div>
      </div>
    </Show>
  )
}

/** t3code's FeedbackRequestCard, made Tock's: thumbs up or down and an optional line, answered in the card. */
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
            <div class="tds-ask-done">
              <div class="tds-ask-line">
                <span class="tds-ask-check" data-tone={value().startsWith("Good") ? "yes" : "no"}>
                  <Icon name={value().startsWith("Good") ? "check" : "arrow-counter-clockwise"} size="chip" />
                </span>
                <span dir="auto">
                  You said <b>{value()}</b>
                </span>
              </div>
            </div>
          )}
        </Show>
      }
    >
      <div class="tds-ask" data-kind="feedback">
        <div class="tds-ask-in">
          <div class="tds-ask-k">
            <Icon name="chat-circle" size="menu" />
            How did this go?
          </div>
          <div class="tds-ask-q" dir="auto">{props.ask.question}</div>
          <div class="tds-ask-thumbs" role="group" aria-label="Your verdict">
            <For each={["Good", "Needs work"] as const} keyed={false}>
              {(option) => (
                <button type="button" class="tds-key tds-ask-opt" data-on={verdict() === option() ? "" : undefined} aria-pressed={verdict() === option() ? "true" : "false"} onClick={(event) => (setVerdict(option()), ack.yes(event.currentTarget))}>
                  <span class="tds-ask-num">{option() === "Good" ? "👍" : "👎"}</span>
                  {option()}
                </button>
              )}
            </For>
          </div>
          <form class="tds-ask-other" onSubmit={(event) => (event.preventDefault(), submit())}>
            <input type="text" value={note()} onInput={(event) => setNote(event.currentTarget.value)} placeholder="Anything to add? (optional)" aria-label="Anything to add" />
          </form>
          <div class="tds-ask-nav">
            <button type="button" class="tds-key tds-key-cream tds-ask-continue" disabled={!verdict()} onClick={submit}>
              Send
            </button>
          </div>
        </div>
      </div>
    </Show>
  )
}

function QuestionAsk(props: { sessionId: string; ask: Ask; answer: string | undefined; pending: boolean }) {
  const [chosen, setChosen] = createSignal<string>()
  const [folding, setFolding] = createSignal(false)
  const [height, setHeight] = createSignal<number>()
  const [step, setStep] = createSignal(0)
  const [picked, setPicked] = createSignal<number>()
  const [ticks, setTicks] = createSignal<readonly string[]>([])
  /** The option you pressed stays lit while the card folds, so the answer is visibly the one you chose. */
  const [chosenOption, setChosenOption] = createSignal<string>()
  const [other, setOther] = createSignal("")
  const [held, setHeld] = createSignal(false)
  const [answers, setAnswers] = createSignal<readonly string[]>([])
  let timer: ReturnType<typeof setTimeout> | undefined
  let card!: HTMLDivElement
  let field: HTMLInputElement | undefined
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
    setHeight(card.offsetHeight)
    setFolding(true)
    requestAnimationFrame(() => setHeight(tokens.size["ask-done"]))
    setTimeout(() => {
      setChosen(value)
      setHeld(true)
      timer = setTimeout(flush, tokens.motion.duration["ask-undo"])
    }, tokens.motion.duration.layout)
  }
  /** One question answered (an option, several, or typed): the next question, or the fold. */
  const settle = (value: string) => {
    if (chosen() || folding() || !props.pending || !value.trim()) return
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
    setChosenOption(option)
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
    setHeight(undefined)
    setFolding(false)
    setChosen(undefined)
  }
  {
    const onKey = (event: KeyboardEvent) =>
      untrack(() => {
        if (props.ask.kind !== "question" || answer() || folding() || !props.pending || event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return
        const digit = Number(event.key)
        if (Number.isInteger(digit) && digit >= 1 && digit <= options().length) {
          event.preventDefault()
          if (current().multiple) return choose(options()[digit - 1]!)
          setPicked(digit - 1)
          return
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
  }
  onCleanup(flush)
  return (
    <Show
      when={!answer() && props.pending && live(props.sessionId)}
      fallback={<Show when={answer()}>{(value) => <Answered ask={props.ask} value={value()} held={held()} onUndo={undo} />}</Show>}
    >
      <div ref={(el) => ((card = el), announce("Needs you: " + untrack(() => props.ask.question)))} class="tds-ask" data-kind={props.ask.kind} data-folding={folding() ? "" : undefined} style={height() === undefined ? undefined : { height: height() + "px" }}>
        <div class="tds-ask-in">
          <div class="tds-ask-k">
            <Icon name="hand" size="menu" />
            {props.ask.kind === "approval" ? "Needs your approval" : "Needs your answer"}
            <Show when={many()}>
              <span class="tds-ask-step">
                <TextMorph value={step() + 1 + " of " + props.ask.questions.length} mode="roll" />
                <span class="tds-ask-dots">
                  <For each={props.ask.questions} keyed={false}>{(_, index) => <i data-on={index === step() ? "" : undefined} data-done={answers()[index] !== undefined && index !== step() ? "" : undefined} />}</For>
                </span>
              </span>
            </Show>
          </div>
          <div class="tds-ask-q">
            <TextMorph value={props.ask.kind === "question" ? current().question : props.ask.question} mode="calm" />
          </div>
          <Show when={props.ask.summary}>{(summary) => <div class="tds-ask-pre">{summary()}</div>}</Show>
          <Show
            when={props.ask.kind === "question"}
            fallback={
              <div class="tds-ask-ks">
                <For each={props.ask.options.toReversed()} keyed={false}>
                  {(option) => (
                    <button type="button" class={"tds-key" + (option() === "Approve" ? " tds-key-cream" : "")} data-option={option()} onClick={() => choose(option())}>
                      {option()}
                    </button>
                  )}
                </For>
              </div>
            }
          >
            <div class="tds-ask-opts" role={current().multiple ? "group" : undefined}>
              <For each={options()} keyed={false}>
                {(option, index) => (
                  <button
                    type="button"
                    class="tds-key tds-ask-opt"
                    data-option={option()}
                    data-on={picked() === index || ticks().includes(option()) || chosenOption() === option() ? "" : undefined}
                    aria-pressed={current().multiple ? (ticks().includes(option()) ? "true" : "false") : undefined}
                    onClick={() => choose(option())}
                  >
                    <span class="tds-ask-num">
                      <Show when={current().multiple && ticks().includes(option())} fallback={index + 1}>
                        <Icon name="check" size="chip" />
                      </Show>
                    </span>
                    {option()}
                  </button>
                )}
              </For>
              <form
                class="tds-ask-other"
                onSubmit={(event) => {
                  event.preventDefault()
                  settle(other())
                }}
              >
                <input ref={field} type="text" value={other()} onInput={(event) => setOther(event.currentTarget.value)} placeholder="Something else…" aria-label="Type your own answer" />
                <Show when={other().trim()}>
                  <button type="submit" class="tds-ask-send tds-press" aria-label="Send answer">
                    <Icon name="arrow-up" size="chip" />
                  </button>
                </Show>
              </form>
            </div>
            <Show when={step() > 0 || current().multiple}>
              <div class="tds-ask-nav">
                <Show when={step() > 0}>
                  <button type="button" class="tds-ask-back tds-press" onClick={back}>
                    <Icon name="caret-left" size="chip" />
                    Back
                  </button>
                </Show>
                <Show when={current().multiple}>
                  <button type="button" class="tds-key tds-key-cream tds-ask-continue" disabled={ticks().length === 0} onClick={() => settle(ticks().join(", "))}>
                    {many() && step() < props.ask.questions.length - 1 ? "Continue" : "Send"}
                  </button>
                </Show>
              </div>
            </Show>
          </Show>
        </div>
      </div>
    </Show>
  )
}

/**
 * The answered ask, Synara's way: one question folds to "You chose X" (or "You approved …"); several fold to a chip,
 * "3 questions · Answered", that opens each question with its answer under it, muted. Never the raw "Q: A" lines.
 */
function Answered(props: { ask: Ask; value: string; held: boolean; onUndo: () => void }) {
  const [open, setOpen] = createSignal(false)
  const pairs = () => pairsOf(props.ask, props.value)
  const denied = () => props.ask.kind === "approval" && props.value === "Deny"
  return (
    <div class="tds-ask-done" data-answer={props.value} data-open={open() ? "" : undefined}>
      <Show
        when={pairs().length > 1}
        fallback={
          <div class="tds-ask-line">
            <span class="tds-ask-check" data-tone={denied() ? "no" : "yes"}>
              <Icon name={denied() ? "x" : "check"} size="chip" />
            </span>
            <span>
              <Show when={props.ask.kind === "approval"} fallback={<>You chose <b>{props.value}</b></>}>
                {denied() ? "You declined " : "You approved "}
                <b>{props.ask.question.replace(/\?$/, "")}</b>
              </Show>
            </span>
            <Show when={props.held}>
              <button type="button" class="tds-undo" onClick={() => props.onUndo()}>
                Undo
              </button>
            </Show>
          </div>
        }
      >
        <div class="tds-ask-line">
          <button type="button" class="tds-ask-chip tds-press" aria-expanded={open() ? "true" : "false"} onClick={() => setOpen((now) => !now)}>
            <Icon name="question" size="chip" />
            {pairs().length} questions
            <span class="tds-ask-chip-done">
              <Icon name="check" size="chip" />
              Answered
            </span>
            <Icon name={open() ? "caret-up" : "caret-down"} size="chip" />
          </button>
          <Show when={props.held}>
            <button type="button" class="tds-undo" onClick={() => props.onUndo()}>
              Undo
            </button>
          </Show>
        </div>
        <Show when={open()}>
          <dl class="tds-ask-pairs">
            <For each={pairs()} keyed={false}>
              {(pair) => (
                <div>
                  <dt dir="auto">{pair().question}</dt>
                  <dd dir="auto">{pair().answer}</dd>
                </div>
              )}
            </For>
          </dl>
        </Show>
      </Show>
    </div>
  )
}

/** TDS WorklogLive .wa: the ask inside the work log, answered with pill buttons. */
export function AskButtons(props: { sessionId: string; ask: Ask }) {
  const [sent, setSent] = createSignal(false)
  return (
    <Show when={live(props.sessionId)}>
    <div class="tds-wa" data-sent={sent() ? "" : undefined}>
      <For each={props.ask.options} keyed={false}>
        {(option, index) => (
          <button
            type="button"
            class="tds-wbtn"
            data-primary={index === 0 ? "" : undefined}
            disabled={sent()}
            onClick={() => {
              setSent(true)
              void answerAsk(props.sessionId, option())
            }}
          >
            {option()}
          </button>
        )}
      </For>
    </div>
    </Show>
  )
}
