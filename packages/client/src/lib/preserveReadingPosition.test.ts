import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { preserveReadingPosition } from "./preserveReadingPosition";

const TEXT_NODE = 3;
const VIEWPORT_HEIGHT = 400;

class TextLine {
  readonly nodeType = TEXT_NODE;
  constructor(readonly index: number) {}
}

/** A column of text lines whose height grows as the column narrows, the way wrapped text reflows. */
class FakeScroller {
  clientWidth = 800;
  readonly clientHeight = VIEWPORT_HEIGHT;
  scrollTop = 0;
  isContentEditable = false;
  extraOffsetAbove = 0;
  readonly lines = Array.from({ length: 400 }, (_, index) => new TextLine(index));
  private readonly listeners = new Map<string, Set<() => void>>();

  lineHeight(): number {
    return (20 * 800) / this.clientWidth;
  }

  lineTop(line: TextLine): number {
    return line.index * this.lineHeight() + this.extraOffsetAbove - this.scrollTop;
  }

  lineAt(y: number): TextLine | undefined {
    return this.lines.find((line) => {
      const top = this.lineTop(line);
      return top <= y && y < top + this.lineHeight();
    });
  }

  contains(node: unknown): boolean {
    return node instanceof TextLine && this.lines.includes(node);
  }

  getBoundingClientRect() {
    return { top: 0, left: 0, width: this.clientWidth, height: VIEWPORT_HEIGHT, bottom: VIEWPORT_HEIGHT };
  }

  addEventListener(type: string, listener: () => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: () => void) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }
}

let scroller: FakeScroller;
let now = 0;
let frames = new Map<number, () => void>();
let nextFrame = 1;
let resizeCallbacks = new Set<() => void>();
let documentListeners = new Map<string, Set<() => void>>();
let activeElement: unknown = null;
let selectionLine: TextLine | null = null;

class FakeRange {
  startContainer: TextLine | null = null;
  startOffset = 0;
  setStart(node: TextLine, offset: number) {
    this.startContainer = node;
    this.startOffset = offset;
  }
  collapse() {}
  cloneRange() {
    const copy = new FakeRange();
    if (this.startContainer) copy.setStart(this.startContainer, this.startOffset);
    return copy;
  }
  getBoundingClientRect() {
    const top = this.startContainer ? scroller.lineTop(this.startContainer) : 0;
    return { top, bottom: top + scroller.lineHeight() };
  }
}

class FakeResizeObserver {
  constructor(private readonly callback: () => void) {}
  observe() {
    resizeCallbacks.add(this.callback);
  }
  disconnect() {
    resizeCallbacks.delete(this.callback);
  }
}

function resizeTo(width: number) {
  scroller.clientWidth = width;
  for (const callback of resizeCallbacks) callback();
}

function runFrames() {
  const pending = [...frames.values()];
  frames = new Map();
  for (const frame of pending) frame();
}

function scrollTo(scrollTop: number) {
  scroller.scrollTop = scrollTop;
  scroller.dispatch("scroll");
  vi.advanceTimersByTime(150);
}

function lineIndexAt(y: number) {
  return scroller.lineAt(y)?.index;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  scroller = new FakeScroller();
  now = 0;
  frames = new Map();
  nextFrame = 1;
  resizeCallbacks = new Set();
  documentListeners = new Map();
  activeElement = null;
  selectionLine = null;
  vi.stubGlobal("Node", { TEXT_NODE });
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("performance", { now: () => now });
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
    const id = nextFrame++;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("document", {
    get activeElement() {
      return activeElement;
    },
    createRange: () => new FakeRange(),
    caretPositionFromPoint: (_x: number, y: number) => {
      const line = scroller.lineAt(y);
      return line ? { offsetNode: line, offset: 0 } : null;
    },
    getSelection: () =>
      selectionLine === null
        ? null
        : {
            isCollapsed: true,
            rangeCount: 1,
            getRangeAt: () => {
              const range = new FakeRange();
              range.setStart(selectionLine!, 0);
              return range;
            },
          },
    addEventListener: (type: string, listener: () => void) => {
      const set = documentListeners.get(type) ?? new Set();
      set.add(listener);
      documentListeners.set(type, set);
    },
    removeEventListener: (type: string, listener: () => void) => {
      documentListeners.get(type)?.delete(listener);
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function start(enabled?: () => boolean) {
  return preserveReadingPosition(scroller as unknown as HTMLElement, enabled);
}

describe("preserveReadingPosition", () => {
  it("keeps the line being read in place when the column narrows", () => {
    start();
    scrollTo(1000);
    const readLine = lineIndexAt(24);
    resizeTo(400);
    expect(lineIndexAt(24)).toBe(readLine);
    runFrames();
    expect(lineIndexAt(24)).toBe(readLine);
  });

  it("leaves the scroll position alone while it is disabled", () => {
    start(() => false);
    scrollTo(1000);
    resizeTo(400);
    expect(scroller.scrollTop).toBe(1000);
  });

  it("keeps the caret line of a focused editable in place", () => {
    scroller.isContentEditable = true;
    start();
    scroller.scrollTop = 1000;
    activeElement = scroller;
    selectionLine = scroller.lineAt(300)!;
    for (const listener of documentListeners.get("selectionchange") ?? []) listener();
    resizeTo(400);
    expect(lineIndexAt(300)).toBe(selectionLine.index);
  });

  it("gives the scroll back to the user when they wheel during the reflow", () => {
    start();
    scrollTo(1000);
    resizeTo(400);
    scroller.scrollTop = 500;
    scroller.dispatch("wheel");
    runFrames();
    expect(scroller.scrollTop).toBe(500);
  });

  it("puts the reading line back when rows above finish measuring, only while the width change settles", () => {
    const stop = start();
    scrollTo(1000);
    const readLine = lineIndexAt(24);
    resizeTo(400);
    runFrames();
    scroller.extraOffsetAbove = 120;
    stop.settle();
    expect(lineIndexAt(24)).toBe(readLine);

    now = 600;
    const settledScrollTop = scroller.scrollTop;
    scroller.extraOffsetAbove = 300;
    stop.settle();
    expect(scroller.scrollTop).toBe(settledScrollTop);
  });

  it("stops adjusting the scroll once disposed", () => {
    const stop = start();
    scrollTo(1000);
    stop();
    resizeTo(400);
    runFrames();
    expect(scroller.scrollTop).toBe(1000);
  });
});
