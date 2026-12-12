import { describe, expect, it } from "vitest";
import {
  buildPendingUserInputAnswers,
  normalizeSelectedOptionValues,
  resolvePendingUserInputAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputQuestion,
} from "./pendingUserInput";

const color: PendingUserInputQuestion = {
  id: "color",
  options: [{ label: "Red", value: "red" }, { label: " Green " }, { label: "Padded", value: " pad " }],
};
const toppings: PendingUserInputQuestion = {
  id: "toppings",
  multiSelect: true,
  options: [{ label: "Cheese", value: "cheese" }, { label: "Olives", value: "olives" }, { label: "Ham", value: "ham" }],
};

describe("normalizeSelectedOptionValues", () => {
  it("keeps offered options once, in selection order, matching labels only for options without a value", () => {
    expect(normalizeSelectedOptionValues(color, ["red", "Green", "red", "blue", "Red", " pad "])).toEqual(["red", "Green", " pad "]);
    expect(normalizeSelectedOptionValues(color, ["pad", "  "])).toEqual([]);
    expect(normalizeSelectedOptionValues(color, undefined)).toEqual([]);
  });
});

describe("resolvePendingUserInputAnswer", () => {
  it("answers a single choice with the selected option", () => {
    expect(resolvePendingUserInputAnswer(color, { selectedOptionValues: ["red"] })).toBe("red");
    expect(resolvePendingUserInputAnswer(color, { selectedOptionValues: [" Green "] })).toBe("Green");
    expect(resolvePendingUserInputAnswer(color, { selectedOptionValues: ["blue"] })).toBeNull();
    expect(resolvePendingUserInputAnswer(color, undefined)).toBeNull();
  });

  it("prefers a typed answer, trimmed, unless custom answers are off", () => {
    expect(resolvePendingUserInputAnswer(color, { customAnswer: "  Teal ", selectedOptionValues: ["red"] })).toBe("Teal");
    expect(resolvePendingUserInputAnswer(color, { customAnswer: "   ", selectedOptionValues: ["red"] })).toBe("red");
    expect(resolvePendingUserInputAnswer({ ...color, allowCustomAnswer: false }, { customAnswer: "Teal", selectedOptionValues: ["red"] })).toBe("red");
    expect(resolvePendingUserInputAnswer({ ...color, allowCustomAnswer: false }, { customAnswer: "Teal" })).toBeNull();
  });

  it("keeps a prefilled answer exactly as edited", () => {
    const prefilled = { ...color, initialAnswer: "Red" };
    expect(resolvePendingUserInputAnswer(prefilled, { customAnswer: " Teal " })).toBe(" Teal ");
    expect(resolvePendingUserInputAnswer(prefilled, { customAnswer: "" })).toBe("");
  });

  it("answers an optional question without options with nothing", () => {
    expect(resolvePendingUserInputAnswer({ id: "note", options: [], required: false }, undefined)).toBe("");
    expect(resolvePendingUserInputAnswer({ id: "note", options: [] }, undefined)).toBeNull();
  });

  it("lets attachments answer, and blocked attachments hold the answer back", () => {
    expect(resolvePendingUserInputAnswer(color, { attachmentCount: 1 })).toBe("");
    expect(resolvePendingUserInputAnswer({ ...color, allowCustomAnswer: false }, { attachmentCount: 1 })).toBeNull();
    expect(resolvePendingUserInputAnswer(color, { selectedOptionValues: ["red"], attachmentsBlocked: true })).toBeNull();
  });

  it("answers a multiple choice with every checked option, or none of them", () => {
    expect(resolvePendingUserInputAnswer(toppings, { selectedOptionValues: ["olives", "cheese", "olives"] })).toEqual(["olives", "cheese"]);
    expect(resolvePendingUserInputAnswer(toppings, {})).toEqual([]);
    expect(resolvePendingUserInputAnswer({ ...toppings, required: true }, {})).toBeNull();
    expect(resolvePendingUserInputAnswer(toppings, { attachmentCount: 2 })).toBe("");
  });

  it("holds a required multiple choice until its minimum is checked, whatever is typed", () => {
    const pickTwo = { ...toppings, required: true, minSelections: 2 };
    expect(resolvePendingUserInputAnswer(pickTwo, { selectedOptionValues: ["ham"], customAnswer: "Pineapple" })).toBeNull();
    expect(resolvePendingUserInputAnswer(pickTwo, { customAnswer: "Pineapple" })).toBeNull();
    expect(resolvePendingUserInputAnswer(pickTwo, { selectedOptionValues: ["ham", "cheese"] })).toEqual(["ham", "cheese"]);
  });
});

describe("togglePendingUserInputOptionSelection", () => {
  it("checks and unchecks options of a multiple choice, clearing the typed answer", () => {
    const checked = togglePendingUserInputOptionSelection(toppings, { customAnswer: "x" }, "ham");
    expect(checked).toEqual({ customAnswer: "", selectedOptionValues: ["ham"] });
    const both = togglePendingUserInputOptionSelection(toppings, checked, "cheese");
    expect(both).toEqual({ customAnswer: "", selectedOptionValues: ["ham", "cheese"] });
    expect(togglePendingUserInputOptionSelection(toppings, both, "ham")).toEqual({ customAnswer: "", selectedOptionValues: ["cheese"] });
    expect(togglePendingUserInputOptionSelection(toppings, { selectedOptionValues: ["ham"] }, "ham")).toEqual({ customAnswer: "" });
  });

  it("replaces the choice of a single choice", () => {
    expect(togglePendingUserInputOptionSelection(color, { selectedOptionValues: ["red"], customAnswer: "x" }, "Green")).toEqual({
      customAnswer: "",
      selectedOptionValues: ["Green"],
    });
  });

  it("leaves the draft alone for an option the question does not offer", () => {
    const draft = { selectedOptionValues: ["red"] };
    expect(togglePendingUserInputOptionSelection(color, draft, "blue")).toBe(draft);
    expect(togglePendingUserInputOptionSelection(color, undefined, "blue")).toEqual({});
  });
});

describe("buildPendingUserInputAnswers", () => {
  it("collects every answer by question, skipping an optional one left open", () => {
    const note = { id: "note", options: [{ label: "A" }], required: false };
    expect(
      buildPendingUserInputAnswers([color, toppings, note], {
        color: { selectedOptionValues: ["red"] },
        toppings: { selectedOptionValues: ["ham"] },
      }),
    ).toEqual({ color: "red", toppings: ["ham"] });
  });

  it("is null while a required answer is missing or an optional one has blocked attachments", () => {
    expect(buildPendingUserInputAnswers([color, toppings], { toppings: { selectedOptionValues: ["ham"] } })).toBeNull();
    const note = { id: "note", options: [{ label: "A" }], required: false };
    expect(buildPendingUserInputAnswers([note], { note: { attachmentsBlocked: true } })).toBeNull();
    expect(buildPendingUserInputAnswers([], {})).toEqual({});
  });
});
