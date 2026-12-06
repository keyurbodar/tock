import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { speed } from "~/lib/motion"
import type { PendingQuestion } from "@tock/client/tock/turnItems"
import { derivePendingUserInputProgress } from "@tock/client/timeline/pendingUserInput"
import {
  buildPendingUserInputAnswers,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@tock/client/state/pendingUserInput"
import { markdownProseDirection, textDirection } from "@tock/client/timeline/textDirection"
import { ChatMarkdown } from "~/components/ChatMarkdown"
import {
  ComposerBannerActions,
  ComposerBannerAttachment,
  ComposerBannerBody,
  ComposerBannerContent,
  ComposerBannerCount,
  ComposerBannerDismiss,
  ComposerBannerRoot,
  ComposerBannerScroll,
  ComposerBannerSeparator,
  ComposerBannerToggleIcon,
  composerBannerRowClass,
} from "~/components/chat/composer-banner"
import { CheckboxMark } from "~/components/ui/checkbox"
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible"
import { Kbd } from "~/components/ui/kbd"
import { Pressable } from "~/components/ui/button"
import { cn } from "~/lib/utils"
import { answerAsk } from "../../state/app"
import { pendingAction, setPendingAction, type PendingAction } from "./pending"
import { overlayOpen } from "../reply"

const isEditableFocused = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable=true]") !== null)

/** Tock focuses the composer on open, so an empty composer still takes 1-9 as picks; one holding a draft types them. */
const isEmptyComposer = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest("[data-chat-composer-form]") !== null && (target.textContent ?? "").trim() === ""

/** Tock's ask_owner reads one answer, or one "question: answer" line per question when several were asked. */
export const askAnswerText = (ask: PendingQuestion, answers: Record<string, unknown>) =>
  ask.questions.length === 1
    ? [answers[ask.questions[0]!.id]].flat().join(", ")
    : ask.questions.map((question) => question.question + ": " + [answers[question.id]].flat().join(", ")).join("\n")

/**
 * t3code's ComposerPendingUserInputPanel (apps/web/src/components/chat/ComposerPendingUserInputPanel.tsx @66526def) and
 * the draft state ChatComposer keeps for it (answers, questionIndex, onToggleOption, onAdvance), translated to Solid.
 * Markup and classes follow t3code line for line; colours use Tock's names.
 */
export function ComposerPendingUserInputPanel(props: {
  sessionId: string
  ask: PendingQuestion
  disabled?: boolean
  /** The composer hands its text here while a question waits: the typed custom answer. Returns the registration's release. */
  answerWithText: (answer: (text: string) => boolean | Promise<unknown>) => () => void
}) {
  const [answers, setAnswers] = createSignal<Record<string, PendingUserInputDraftAnswer>>({})
  const [questionIndex, setQuestionIndex] = createSignal(0)
  const [isResponding, setResponding] = createSignal(false)
  createEffect(
    () => props.ask.requestId,
    () => {
      setAnswers({})
      setQuestionIndex(0)
      setResponding(false)
    },
  )

  const submit = () => {
    const built = buildPendingUserInputAnswers(props.ask.questions, answers())
    if (built === null || isResponding()) return
    setResponding(true)
    void answerAsk(props.sessionId, askAnswerText(props.ask, built)).finally(() => setResponding(false))
  }
  const onToggleOption = (questionId: string, optionValue: string) => {
    const question = props.ask.questions.find((q) => q.id === questionId)
    if (!question) return
    setAnswers((all) => ({ ...all, [questionId]: togglePendingUserInputOptionSelection(question, all[questionId], optionValue) }))
  }
  const onAdvance = () => {
    const progress = derivePendingUserInputProgress(props.ask.questions, answers(), questionIndex())
    if (!progress.canAdvance) return
    if (progress.isLastQuestion) submit()
    else setQuestionIndex(progress.questionIndex + 1)
  }

  // Keyur: a typed message is a message, never folded into the question. With picks made, the picks are answered and the
  // message follows in the same moment; with none, sending the message declines the question (the server does that).
  const releaseAnswer = props.answerWithText((text) => {
    const active = derivePendingUserInputProgress(props.ask.questions, answers(), questionIndex()).activeQuestion
    if (!active || isResponding()) return false
    // t3code's composer submit while a question waits: an empty send is Next or Submit for the picks made so far.
    if (!text.trim()) {
      if (!derivePendingUserInputProgress(props.ask.questions, answers(), questionIndex()).canAdvance) return false
      onAdvance()
      return true
    }
    const picked = props.ask.questions.filter((question) => (answers()[question.id]?.selectedOptionValues?.length ?? 0) > 0 || (answers()[question.id]?.customAnswer ?? "").trim() !== "")
    if (picked.length === 0) return false
    const partial = Object.fromEntries(
      props.ask.questions.map((question) => {
        const draft = answers()[question.id]
        const chosen = [...(draft?.selectedOptionValues ?? []), ...((draft?.customAnswer ?? "").trim() ? [draft!.customAnswer!.trim()] : [])]
        return [question.id, chosen.length ? chosen : ["(no answer)"]]
      }),
    )
    setResponding(true)
    return answerAsk(props.sessionId, askAnswerText(props.ask, partial)).finally(() => setResponding(false))
  })
  onCleanup(releaseAnswer)

  // t3code's pendingAction: the composer's primary action reads where the question stands.
  let action: PendingAction | undefined
  createEffect(
    () => {
      const progress = derivePendingUserInputProgress(props.ask.questions, answers(), questionIndex())
      return { questionIndex: progress.questionIndex, isLastQuestion: progress.isLastQuestion, canAdvance: progress.canAdvance, isComplete: progress.isComplete, isResponding: isResponding() }
    },
    (state) => {
      action = { ...state, onPrevious: () => setQuestionIndex((index) => Math.max(0, index - 1)) }
      setPendingAction(props.sessionId, action)
    },
  )
  // A dock that replaced this one has already set its own action: only this dock's is cleared.
  onCleanup(() => void (pendingAction(props.sessionId) === action && setPendingAction(props.sessionId, undefined)))

  const onDismiss = () => {
    if (isResponding()) return
    setResponding(true)
    void answerAsk(props.sessionId, "declined").finally(() => setResponding(false))
  }

  return (
    <ComposerBannerAttachment>
      <ComposerBannerRoot data-chat-composer-top-drawer="true" variant="info">
        <ComposerPendingUserInputCard
          ask={props.ask}
          disabled={props.disabled ?? false}
          isResponding={isResponding()}
          answers={answers()}
          questionIndex={questionIndex()}
          onToggleOption={onToggleOption}
          onAdvance={onAdvance}
          onDismiss={onDismiss}
        />
      </ComposerBannerRoot>
    </ComposerBannerAttachment>
  )
}

function ComposerPendingUserInputCard(props: {
  ask: PendingQuestion
  disabled: boolean
  isResponding: boolean
  answers: Record<string, PendingUserInputDraftAnswer>
  questionIndex: number
  onToggleOption: (questionId: string, optionValue: string) => void
  onAdvance: () => void
  onDismiss: () => void
}) {
  const responseDisabled = () => props.disabled || props.isResponding
  let autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null
  const [optimisticSingleSelect, setOptimisticSingleSelect] = createSignal<{ questionId: string; optionValue: string } | null>(null)
  const [collapsedQuestionId, setCollapsedQuestionId] = createSignal<string | null>(null)
  // Every ask numbers its questions q0, q1...: a new ask must not inherit the last one's collapsed question.
  createEffect(
    () => props.ask.requestId,
    () => void setCollapsedQuestionId(null),
  )
  const progress = createMemo(() => derivePendingUserInputProgress(props.ask.questions, props.answers, props.questionIndex))
  const activeQuestion = () => progress().activeQuestion
  const customAnswerActive = () => progress().customAnswer.trim().length > 0
  const isCollapsed = () => collapsedQuestionId() !== null && collapsedQuestionId() === activeQuestion()?.id
  const clearAutoAdvance = () => {
    if (autoAdvanceTimer !== null) {
      clearTimeout(autoAdvanceTimer)
      autoAdvanceTimer = null
    }
  }
  // t3code clears the optimistic pick once the draft holds it or the question moved on.
  createEffect(
    () => [optimisticSingleSelect(), activeQuestion()?.id, progress().selectedOptionValues] as const,
    ([optimistic, activeId, selected]) => {
      const active = activeQuestion()
      if (optimistic && active && !active.multiSelect && (optimistic.questionId !== activeId || (!customAnswerActive() && selected.includes(optimistic.optionValue)))) setOptimisticSingleSelect(null)
    },
  )
  createEffect(
    () => [activeQuestion()?.id, props.disabled] as const,
    ([activeId, disabled]) => {
      if (disabled || activeId === undefined) clearAutoAdvance()
    },
  )
  onCleanup(clearAutoAdvance)

  const handleOptionSelection = (questionId: string, optionValue: string) => {
    if (props.disabled || props.isResponding) return
    if (activeQuestion()?.multiSelect) {
      props.onToggleOption(questionId, optionValue)
      return
    }
    setOptimisticSingleSelect({ questionId, optionValue })
    props.onToggleOption(questionId, optionValue)
    clearAutoAdvance()
    autoAdvanceTimer = setTimeout(() => {
      autoAdvanceTimer = null
      props.onAdvance()
    }, speed("snap"))
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const active = activeQuestion()
    if (!active || responseDisabled() || isCollapsed()) return
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target
    if (isEditableFocused(target) && !isEmptyComposer(target)) return
    // ui-sdk names its popups *-content; a key typed in one, or while one owns the keyboard, is never a pick.
    if (target instanceof HTMLElement && target.closest('[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [role="combobox"], [data-slot$="-content"], [data-slot$="popup"]')) return
    if (overlayOpen()) return
    const digit = Number.parseInt(event.key, 10)
    if (Number.isNaN(digit) || digit < 1 || digit > 9) return
    const option = active.options[digit - 1]
    if (!option) return
    event.preventDefault()
    if (event.repeat) return
    handleOptionSelection(active.id, option.value ?? option.label)
  }
  // Capture, so the pick lands before the composer types the digit.
  document.addEventListener("keydown", onKeyDown, true)
  onCleanup(() => document.removeEventListener("keydown", onKeyDown, true))

  const promptDirection = createMemo(() =>
    markdownProseDirection(props.ask.questions.flatMap((question) => [question.header, question.question, ...question.options.flatMap((option) => [option.label, option.description ?? ""])]).join(" ")),
  )
  const questionTextAlign = () => (promptDirection() === "rtl" ? "text-right" : "text-left")

  return (
    <Show when={activeQuestion()}>
      {(active) => (
        <Collapsible dir={promptDirection()} open={!isCollapsed()} onOpenChange={(open: boolean) => setCollapsedQuestionId(open ? null : active().id)}>
          {/* Dismiss sits beside the trigger, over the room the trigger leaves at its end: a button never holds a button. */}
          <div class="relative">
          <CollapsibleTrigger
            data-composer-banner-row="true"
            data-composer-banner-layout="inline"
            data-pending-user-input-toggle={isCollapsed() ? "collapsed" : "expanded"}
            title={isCollapsed() ? "Show the question and its options" : "Hide the question and its options"}
            class={composerBannerRowClass("inline", cn("px-4 py-1.5", props.ask.dismissible && "pe-10"))}
          >
            <ComposerBannerContent>
              <span class={cn("min-w-0 text-secondary", isCollapsed() ? "max-w-1/2 truncate" : "wrap-anywhere")} dir={textDirection(active().header)}>
                {active().header}
              </span>
              <Show when={isCollapsed()}>
                <ComposerBannerSeparator />
                <span class={cn("min-w-0 flex-1 truncate text-secondary", questionTextAlign())} dir={markdownProseDirection(active().question)}>
                  {active().question}
                </span>
              </Show>
            </ComposerBannerContent>
            <ComposerBannerActions class="gap-0">
              <Show when={props.ask.questions.length > 1}>
                <ComposerBannerCount>
                  {props.questionIndex + 1}/{props.ask.questions.length}
                </ComposerBannerCount>
              </Show>
              <ComposerBannerToggleIcon expanded={!isCollapsed()} />
            </ComposerBannerActions>
          </CollapsibleTrigger>
          <Show when={props.ask.dismissible}>
            <ComposerBannerDismiss class="absolute end-4 top-1/2 -translate-y-1/2" label="Dismiss question without answering" disabled={props.isResponding} onDismiss={() => props.onDismiss()} />
          </Show>
          </div>
          <CollapsiblePanel>
            <ComposerBannerScroll>
              <ComposerBannerBody class="ps-6 pe-4 pb-1 wrap-anywhere sm:ps-5.5">
                <ChatMarkdown text={active().question} lineBreaks class={cn("pt-0.5 text-primary", questionTextAlign())} />
                {/* Rows span the header row's width so the radios align with the question text and the shortcut column sits under the toggle. */}
                <div class="-ms-2 mt-1.5 sm:-ms-1.5">
                  <For each={active().options} keyed={(option) => option.value ?? option.label}>
                    {(option, index) => {
                      const optionValue = () => option().value ?? option().label
                      const isSelected = () => {
                        const optimistic = optimisticSingleSelect()
                        return (optimistic?.questionId === active().id && optimistic.optionValue === optionValue()) || (!customAnswerActive() && progress().selectedOptionValues.includes(optionValue()))
                      }
                      return (
                        <div>
                          <Pressable
                            type="button"
                            aria-pressed={isSelected() ? "true" : "false"}
                            disabled={props.disabled || props.isResponding}
                            onClick={() => handleOptionSelection(active().id, optionValue())}
                            class={cn(
                              questionTextAlign(),
                              "group relative hit-coarse flex w-full items-start gap-2.5 rounded-md bg-transparent py-1.5 ps-2 sm:ps-1.5 outline-none active:bg-fill-secondary focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-fill-accent",
                              isSelected() ? "text-primary" : "text-primary hover:bg-fill-ghost-hover",
                              (props.disabled || props.isResponding) && "opacity-50 cursor-not-allowed",
                              !props.disabled && !props.isResponding && "cursor-pointer",
                            )}
                          >
                            {/* The h-5 slots match the label's line box, so the indicator and shortcut stay on its first line. */}
                            <span class="pointer-events-none flex h-5 shrink-0 items-center">
                              <Show when={active().multiSelect} fallback={<OptionRadio checked={isSelected()} />}>
                                <CheckboxMark checked={isSelected()} variant="contrast" />
                              </Show>
                            </span>
                            <div class="min-w-0 flex-1 flex flex-col gap-0.5">
                              <span class="text-body font-medium" dir={textDirection(option().label)}>
                                {option().label}
                              </span>
                              <Show when={option().description && option().description !== option().label}>
                                <span class="text-secondary text-2xs" dir={textDirection(option().description ?? "")}>
                                  {option().description}
                                </span>
                              </Show>
                            </div>
                            <span class="flex h-5 w-7 shrink-0 items-center justify-center sm:w-6">
                              <Show when={index() < 9}>
                                <Kbd>{index() + 1}</Kbd>
                              </Show>
                            </span>
                          </Pressable>
                          <Show when={option().preview}>
                            {(preview) => <ChatMarkdown text={preview()} lineBreaks class="ps-9 pe-2 pb-1.5 text-caption text-primary sm:ps-8" />}
                          </Show>
                        </div>
                      )
                    }}
                  </For>
                </div>
              </ComposerBannerBody>
            </ComposerBannerScroll>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </Show>
  )
}

// A filled well with the selected dot, instead of ui/radio-group's Radio: Radio only checks inside a RadioGroup, whose
// arrow keys select options and would trip the single-select auto-advance.
function OptionRadio(props: { checked: boolean }) {
  return (
    <span aria-hidden="true" class="relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full bg-fill-control sm:size-4">
      <Show when={props.checked}>
        <span class="absolute inset-0 flex items-center justify-center rounded-full bg-fill-accent before:size-2 before:rounded-full before:bg-fill-primary sm:before:size-1.5" />
      </Show>
    </span>
  )
}
