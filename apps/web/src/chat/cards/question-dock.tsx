import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { PendingQuestion } from "@tock/client/tock/turnItems"
import { ComposerBannerAttachment, ComposerBannerSurface } from "~/components/chat/composer-banner"
import { Icon } from "~/components/ui/icon"
import { Button, Pressable } from "~/components/ui/button"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { cn } from "~/lib/utils"
import { answerAsk } from "../../state/app"

/** t3code's single-select advance: the pick shows at once, then the next question after a beat. */
const ADVANCE_MS = 200

const editableFocused = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable=true]") !== null)

/** Tock focuses the composer on open, so an empty composer still takes digits as picks; one with a draft types them. */
const emptyComposer = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest("[data-chat-composer-form]") !== null && (target.textContent ?? "").trim() === ""

/** One line per question when several were asked, the way Tock's ask_owner reads them back. */
export const joinAnswers = (ask: PendingQuestion, answers: readonly string[]) =>
  ask.questions.length === 1 ? (answers[0] ?? "") : ask.questions.map((q, index) => q.question + ": " + (answers[index] ?? "")).join("\n")

/**
 * t3code's ComposerPendingUserInputPanel (apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx @66526de),
 * docked on the composer: the first waiting ask, digits 1-9 pick, a single-select pick advances after a beat, a
 * multi-select toggles, "2/3" counts the questions, and what the owner types in the composer is the free-text answer
 * (the composer routes its send here through answerWithText). Approvals arrive as a two-option question.
 */
export function QuestionDock(props: { sessionId: string; ask: PendingQuestion; answerWithText: (register: ((text: string) => boolean) | undefined) => void }) {
  const [index, setIndex] = createSignal(0)
  const [answers, setAnswers] = createSignal<readonly string[]>([])
  const [collapsed, setCollapsed] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  const question = createMemo(() => props.ask.questions[index()])
  let timer: ReturnType<typeof setTimeout> | undefined
  const clearTimer = () => timer !== undefined && (clearTimeout(timer), (timer = undefined))

  createEffect(
    () => props.ask.requestId,
    () => {
      clearTimer()
      setIndex(0)
      setAnswers([])
      setSending(false)
    },
  )
  onCleanup(clearTimer)

  const selected = (option: string) => (answers()[index()] ?? "").split(", ").includes(option)
  const setAnswer = (value: string) => setAnswers((all) => Object.assign([...all], { [index()]: value }))

  const finish = (all: readonly string[]) => {
    if (sending()) return
    setSending(true)
    void answerAsk(props.sessionId, joinAnswers(props.ask, all)).finally(() => setSending(false))
  }
  const advance = () => {
    const all = answers()
    if (index() + 1 < props.ask.questions.length) setIndex(index() + 1)
    else finish(all)
  }
  const pick = (option: string) => {
    if (sending()) return
    const current = question()
    if (!current) return
    if (current.multiSelect) {
      const now = (answers()[index()] ?? "").split(", ").filter(Boolean)
      setAnswer((now.includes(option) ? now.filter((o) => o !== option) : [...now, option]).join(", "))
      return
    }
    setAnswer(option)
    clearTimer()
    timer = setTimeout(() => ((timer = undefined), advance()), ADVANCE_MS)
  }

  // Typing in the composer answers the docked question in your own words.
  props.answerWithText((text) => {
    if (sending() || !text.trim()) return false
    setAnswer(text.trim())
    advance()
    return true
  })
  onCleanup(() => props.answerWithText(undefined))

  const onKey = (event: KeyboardEvent) => {
    if (collapsed() || sending() || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || (editableFocused(event.target) && !emptyComposer(event.target))) return
    if (event.target instanceof HTMLElement && event.target.closest('[role="dialog"], [role="menu"], [role="combobox"]')) return
    const digit = Number.parseInt(event.key, 10)
    const option = Number.isNaN(digit) ? undefined : question()?.options[digit - 1]
    if (option === undefined) return
    event.preventDefault()
    if (!event.repeat) pick(option)
  }
  // Capture, so the pick lands before the composer types the digit.
  document.addEventListener("keydown", onKey, true)
  onCleanup(() => document.removeEventListener("keydown", onKey, true))

  return (
    <ComposerBannerAttachment>
      <ComposerBannerSurface>
      <Collapsible open={!collapsed()} onOpenChange={(open: boolean) => setCollapsed(!open)} class="flex min-w-0 flex-col pb-[var(--chat-composer-attachment-overlap)]" data-v2-item-type="user_input_request">
        <CollapsibleTrigger class="flex min-w-0 items-center gap-2 px-4 py-1.5 text-left text-small" title={collapsed() ? "Show the question and its options" : "Hide the question and its options"}>
          <span class={cn("min-w-0 flex-1 text-labelBase", collapsed() ? "truncate" : "wrap-anywhere whitespace-pre-line")} dir="auto">
            {question()?.question}
          </span>
          <Show when={props.ask.questions.length > 1}>
            <span class="shrink-0 tabular-nums text-mini text-labelMuted">
              {index() + 1}/{props.ask.questions.length}
            </span>
          </Show>
          <Icon name={collapsed() ? "caret-up" : "caret-down"} class="size-3.5 shrink-0 text-labelMuted" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div class="flex flex-col px-2 pb-2">
            <For each={question()?.options ?? []}>
              {(option, i) => (
                <Pressable
                  aria-pressed={selected(option) ? "true" : "false"}
                  disabled={sending()}
                  onClick={() => pick(option)}
                  class={cn(
                    "group flex w-full items-center gap-2.5 rounded-8 px-2 py-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focusColor",
                    selected(option) ? "text-labelBase" : "text-labelBase/70 hover:bg-bgShade",
                    sending() ? "cursor-not-allowed opacity-50" : "cursor-pointer",
                  )}
                >
                  <span class={cn("flex size-4 shrink-0 items-center justify-center", question()?.multiSelect ? "rounded-4" : "rounded-full", selected(option) ? "bg-controlPrimary text-controlPrimaryLabel" : "bg-bgShade")}>
                    <Show when={selected(option)}>
                      <Icon name="check" class="size-3" />
                    </Show>
                  </span>
                  <span class="min-w-0 flex-1 text-small font-medium" dir="auto">
                    {option}
                  </span>
                  <Show when={i() < 9}>
                    <kbd class="shrink-0 rounded-4 bg-bgShade px-1.5 text-micro text-labelMuted">{i() + 1}</kbd>
                  </Show>
                </Pressable>
              )}
            </For>
            <Show when={question()?.multiSelect}>
              <Button size="xs" class="mt-1 self-end" disabled={sending() || !(answers()[index()] ?? "")} onClick={advance}>
                {index() + 1 < props.ask.questions.length ? "Next" : "Send"}
              </Button>
            </Show>
            <p class="px-2 pt-1 text-micro text-labelMuted">Or type your own answer below.</p>
          </div>
        </CollapsiblePanel>
      </Collapsible>
      </ComposerBannerSurface>
    </ComposerBannerAttachment>
  )
}
