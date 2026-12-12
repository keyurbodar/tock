import { describe, expect, it } from "vitest";

import type { OrchestrationV2UserInputQuestion } from "../contracts";
import { derivePendingUserInputProgress } from "./pendingUserInput";

const question = (
  id: string,
  fields: Partial<OrchestrationV2UserInputQuestion> = {},
): OrchestrationV2UserInputQuestion => ({
  id,
  header: id,
  question: `Question ${id}?`,
  options: [
    { label: "Yes", description: "", value: "yes" },
    { label: "No", description: "", value: "no" },
  ],
  ...fields,
});

const questions = [question("color"), question("size"), question("notes", { options: [] })];

describe("derivePendingUserInputProgress", () => {
  it("starts on an unanswered first question that cannot advance", () => {
    const progress = derivePendingUserInputProgress(questions, {}, 0);
    expect(progress).toMatchObject({
      questionIndex: 0,
      activeQuestion: questions[0],
      selectedOptionValues: [],
      customAnswer: "",
      resolvedAnswer: null,
      usingCustomAnswer: false,
      answeredQuestionCount: 0,
      isLastQuestion: false,
      isComplete: false,
      canAdvance: false,
    });
  });

  it("counts every answered question while the active one is answered", () => {
    const progress = derivePendingUserInputProgress(
      questions,
      { color: { selectedOptionValues: ["no"] }, size: { customAnswer: "  large " } },
      1,
    );
    expect(progress).toMatchObject({
      questionIndex: 1,
      activeQuestion: questions[1],
      customAnswer: "  large ",
      resolvedAnswer: "large",
      usingCustomAnswer: true,
      answeredQuestionCount: 2,
      isLastQuestion: false,
      isComplete: false,
      canAdvance: true,
    });
  });

  it("is complete on the last question once all three are answered", () => {
    const progress = derivePendingUserInputProgress(
      questions,
      {
        color: { selectedOptionValues: ["yes", "yes", "unknown"] },
        size: { selectedOptionValues: ["no"] },
        notes: { customAnswer: "none" },
      },
      2,
    );
    expect(progress).toMatchObject({
      answeredQuestionCount: 3,
      isLastQuestion: true,
      isComplete: true,
      canAdvance: true,
    });
  });

  it("keeps each offered selection once and drops values no option offers", () => {
    const progress = derivePendingUserInputProgress(
      questions,
      { color: { selectedOptionValues: ["no", "unknown", "no"] } },
      0,
    );
    expect(progress).toMatchObject({
      selectedOptionValues: ["no"],
      resolvedAnswer: "no",
      answeredQuestionCount: 1,
    });
  });

  it("clamps an out-of-range index to the first or last question", () => {
    expect(derivePendingUserInputProgress(questions, {}, -3)).toMatchObject({
      questionIndex: 0,
      activeQuestion: questions[0],
      isLastQuestion: false,
    });
    expect(derivePendingUserInputProgress(questions, {}, 9)).toMatchObject({
      questionIndex: 2,
      activeQuestion: questions[2],
      isLastQuestion: true,
    });
  });

  it("treats whitespace as no custom answer unless the question starts from an initial answer", () => {
    expect(
      derivePendingUserInputProgress([question("q")], { q: { customAnswer: "   " } }, 0)
        .usingCustomAnswer,
    ).toBe(false);
    expect(
      derivePendingUserInputProgress(
        [question("q", { initialAnswer: "" })],
        { q: { customAnswer: "   " } },
        0,
      ).usingCustomAnswer,
    ).toBe(true);
  });

  it("ignores typed text when the question allows no custom answer", () => {
    const progress = derivePendingUserInputProgress(
      [question("q", { allowCustomAnswer: false })],
      { q: { customAnswer: "maybe" } },
      0,
    );
    expect(progress).toMatchObject({
      customAnswer: "",
      usingCustomAnswer: false,
      resolvedAnswer: null,
      canAdvance: false,
    });
  });

  it("has no active question and nothing left to answer when there are no questions", () => {
    expect(derivePendingUserInputProgress([], {}, 4)).toEqual({
      questionIndex: 0,
      activeQuestion: null,
      activeDraft: undefined,
      selectedOptionValues: [],
      customAnswer: "",
      resolvedAnswer: null,
      usingCustomAnswer: false,
      answeredQuestionCount: 0,
      isLastQuestion: true,
      isComplete: true,
      canAdvance: false,
    });
  });
});
