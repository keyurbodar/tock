import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  pasteTextToFocusComposer,
  shouldRedirectInputToComposer,
  shouldTypeToFocusComposer,
} from "./composerFocusRedirect";

function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of list) {
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  return parts;
}

class FakeElement {
  constructor(
    readonly tagName: string,
    private readonly attributes: Readonly<Record<string, string>> = {},
  ) {}

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  matches(selectorList: string): boolean {
    return splitTopLevel(selectorList).some((selector) => this.matchesCompound(selector));
  }

  closest(selectorList: string): FakeElement | null {
    return this.matches(selectorList) ? this : null;
  }

  private matchesCompound(selector: string): boolean {
    const is = /:is\((.*)\)$/.exec(selector);
    const head = is ? selector.slice(0, is.index) : selector;
    if (is && !this.matches(is[1]!)) return false;
    const tag = /^[a-z]+/.exec(head)?.[0];
    if (tag !== undefined && tag !== this.tagName) return false;
    return [...head.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) =>
      value === undefined
        ? this.getAttribute(name!) !== null
        : this.getAttribute(name!) === value,
    );
  }
}

let mounted: FakeElement[] = [];

beforeEach(() => {
  mounted = [];
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("document", {
    querySelector: (selector: string) => mounted.find((element) => element.matches(selector)) ?? null,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const plainRow = () => new FakeElement("div", { class: "timeline-row" });

function keyDown(
  key: string,
  path: ReadonlyArray<FakeElement> = [plainRow()],
  init: Partial<KeyboardEvent> = {},
): KeyboardEvent {
  return {
    key,
    code: "",
    defaultPrevented: false,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    target: path[0] ?? null,
    composedPath: () => [...path],
    getModifierState: () => false,
    ...init,
  } as unknown as KeyboardEvent;
}

function paste(
  text: string,
  path: ReadonlyArray<FakeElement> = [plainRow()],
  files: ReadonlyArray<unknown> = [],
): ClipboardEvent {
  return {
    defaultPrevented: false,
    target: path[0] ?? null,
    composedPath: () => [...path],
    clipboardData: { files, getData: (type: string) => (type === "text/plain" ? text : "") },
  } as unknown as ClipboardEvent;
}

describe("shouldTypeToFocusComposer", () => {
  it("takes a printable key typed on the timeline", () => {
    expect(shouldTypeToFocusComposer(keyDown("a"))).toBe(true);
  });

  it("leaves keys typed into an editable, a control or a secret request alone", () => {
    expect(shouldTypeToFocusComposer(keyDown("a", [new FakeElement("textarea"), plainRow()]))).toBe(false);
    expect(
      shouldTypeToFocusComposer(keyDown("a", [new FakeElement("div", { contenteditable: "true" })])),
    ).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("a", [new FakeElement("button")]))).toBe(false);
    expect(
      shouldTypeToFocusComposer(
        keyDown("a", [plainRow(), new FakeElement("div", { "data-v2-item-type": "secret_request" })]),
      ),
    ).toBe(false);
  });

  it("reads the event target when the event has no composed path", () => {
    const event = keyDown("a", [], { target: new FakeElement("input") as unknown as EventTarget });
    expect(shouldTypeToFocusComposer(event)).toBe(false);
  });

  it("leaves keys alone while a layer is open or the chat column is maximized away", () => {
    mounted.push(new FakeElement("div", { "data-slot": "popover-content" }));
    expect(shouldTypeToFocusComposer(keyDown("a"))).toBe(true);
    mounted.push(new FakeElement("div", { "data-slot": "popover-content", "data-open": "" }));
    expect(shouldTypeToFocusComposer(keyDown("a"))).toBe(false);
    mounted = [new FakeElement("div", { "data-chat-column-maximized-away": "true" })];
    expect(shouldTypeToFocusComposer(keyDown("a"))).toBe(false);
  });

  it("ignores shortcuts, named keys, composition and handled events", () => {
    expect(shouldTypeToFocusComposer(keyDown("a", undefined, { ctrlKey: true }))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("a", undefined, { metaKey: true }))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("a", undefined, { altKey: true }))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("Enter"))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("a", undefined, { isComposing: true }))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("a", undefined, { defaultPrevented: true }))).toBe(false);
  });

  it("leaves the surface launcher its letters, on Latin and non-Latin layouts", () => {
    mounted.push(new FakeElement("div", { "data-surface-launcher-keys": "GB" }));
    expect(shouldTypeToFocusComposer(keyDown("g"))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("x"))).toBe(true);
    expect(shouldTypeToFocusComposer(keyDown("п", undefined, { code: "KeyG" }))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("п", undefined, { code: "KeyX" }))).toBe(true);
    const altGraph = { getModifierState: (key: string) => key === "AltGraph" };
    expect(shouldTypeToFocusComposer(keyDown("@", undefined, altGraph))).toBe(true);
  });

  it("leaves a key to an element on the path that claims it as a shortcut, unless shifted", () => {
    const list = new FakeElement("div", { "aria-keyshortcuts": "J K" });
    expect(shouldTypeToFocusComposer(keyDown("j", [plainRow(), list]))).toBe(false);
    expect(shouldTypeToFocusComposer(keyDown("x", [plainRow(), list]))).toBe(true);
    expect(shouldTypeToFocusComposer(keyDown("J", [plainRow(), list], { shiftKey: true }))).toBe(true);
  });
});

describe("shouldRedirectInputToComposer", () => {
  it("redirects input that lands on the timeline but not input inside an editable", () => {
    expect(shouldRedirectInputToComposer(keyDown("a"))).toBe(true);
    expect(shouldRedirectInputToComposer(keyDown("a", [new FakeElement("select")]))).toBe(false);
  });
});

describe("pasteTextToFocusComposer", () => {
  it("hands pasted text on the timeline to the composer", () => {
    expect(pasteTextToFocusComposer(paste("hello"))).toBe("hello");
  });

  it("hands over nothing for an empty paste, pasted files, or a paste into an editable", () => {
    expect(pasteTextToFocusComposer(paste(""))).toBeNull();
    expect(pasteTextToFocusComposer(paste("hello", undefined, [{ name: "a.png" }]))).toBeNull();
    expect(pasteTextToFocusComposer(paste("hello", [new FakeElement("textarea")]))).toBeNull();
    const noClipboard = { ...paste("hello"), clipboardData: null } as unknown as ClipboardEvent;
    expect(pasteTextToFocusComposer(noClipboard)).toBeNull();
  });
});
