import { describe, expect, it } from "vitest";

import {
  resolveTimelineMinimapCurrentIndex,
  resolveTimelineMinimapHasPersistentGutter,
  resolveTimelineMinimapHeightStyle,
  resolveTimelineMinimapIndexFromPointer,
  resolveTimelineMinimapMarkCount,
  resolveTimelineMinimapMarkIndex,
  resolveTimelineMinimapNavigationInteractive,
  resolveTimelineMinimapTopPercent,
  resolveTimelineMinimapVisibleRange,
  resolveWorkGroupScrollIndex,
  shouldFollowWorkGroupAppend,
} from "./MessagesTimeline.logic";

const ids = (...values: string[]) => values.map((id) => ({ id }));

describe("resolveWorkGroupScrollIndex", () => {
  it("scrolls to the anchored entry, offset back by the anchor's distance", () => {
    expect(resolveWorkGroupScrollIndex(ids("a", "b", "c"), { entryId: "b", offset: 12 })).toEqual({
      index: 1,
      viewOffset: -12,
    });
  });

  it("has no position without an anchor or once the anchored entry is gone", () => {
    expect(resolveWorkGroupScrollIndex(ids("a", "b"), undefined)).toBeUndefined();
    expect(resolveWorkGroupScrollIndex(ids("a", "b"), { entryId: "z", offset: 0 })).toBeUndefined();
  });
});

describe("shouldFollowWorkGroupAppend", () => {
  it("follows entries appended while the list sits at its end", () => {
    expect(shouldFollowWorkGroupAppend(ids("a"), ids("a", "b"), 0)).toBe(true);
    expect(shouldFollowWorkGroupAppend(ids("a"), ids("a", "b"), 1)).toBe(true);
  });

  it("stays put when scrolled away, when nothing was appended, or when the list changed", () => {
    expect(shouldFollowWorkGroupAppend(ids("a"), ids("a", "b"), 2)).toBe(false);
    expect(shouldFollowWorkGroupAppend([], ids("a"), 0)).toBe(false);
    expect(shouldFollowWorkGroupAppend(ids("a", "b"), ids("a", "b"), 0)).toBe(false);
    expect(shouldFollowWorkGroupAppend(ids("a", "b"), ids("x", "b", "c"), 0)).toBe(false);
  });
});

describe("timeline minimap geometry", () => {
  it("sizes the rail at 8px per gap between items, capped by the timeline height", () => {
    expect(resolveTimelineMinimapHeightStyle(5)).toBe("min(32px, max(4rem, calc(100% - 14.75rem)))");
    expect(resolveTimelineMinimapHeightStyle(1)).toBe("min(1px, max(4rem, calc(100% - 14.75rem)))");
  });

  it.each([
    [0, 5, 0],
    [2, 5, 50],
    [4, 5, 100],
    [9, 5, 100],
    [-1, 5, 0],
    [1, 3, 50],
    [0, 1, 0],
  ])("places item %i of %i at %i%% down the rail", (index, itemCount, percent) => {
    expect(resolveTimelineMinimapTopPercent(index, itemCount)).toBe(percent);
  });

  it("fits one strip per 5px of rail, at least two, and never more strips than items", () => {
    expect(resolveTimelineMinimapMarkCount(50, 100)).toBe(21);
    expect(resolveTimelineMinimapMarkCount(50, 1)).toBe(2);
    expect(resolveTimelineMinimapMarkCount(3, 100)).toBe(3);
  });

  it("gives each item its own strip until the rail is measured", () => {
    expect(resolveTimelineMinimapMarkCount(50, 0)).toBe(50);
  });

  it("maps an item to the strip nearest its own position", () => {
    expect(resolveTimelineMinimapMarkIndex(7, 10, 10)).toBe(7);
    expect(resolveTimelineMinimapMarkIndex(0, 50, 21)).toBe(0);
    expect(resolveTimelineMinimapMarkIndex(25, 50, 21)).toBe(10);
    expect(resolveTimelineMinimapMarkIndex(49, 50, 21)).toBe(20);
  });

  it("picks the item under the pointer, clamped to the rail", () => {
    const rail = { itemCount: 5, railTop: 100, railHeight: 200 };
    expect(resolveTimelineMinimapIndexFromPointer({ ...rail, pointerY: 200 })).toBe(2);
    expect(resolveTimelineMinimapIndexFromPointer({ ...rail, pointerY: 260 })).toBe(3);
    expect(resolveTimelineMinimapIndexFromPointer({ ...rail, pointerY: 20 })).toBe(0);
    expect(resolveTimelineMinimapIndexFromPointer({ ...rail, pointerY: 900 })).toBe(4);
  });

  it("picks the only item, or nothing on an empty or unmeasured rail", () => {
    expect(
      resolveTimelineMinimapIndexFromPointer({ itemCount: 1, railTop: 0, railHeight: 50, pointerY: 40 }),
    ).toBe(0);
    expect(
      resolveTimelineMinimapIndexFromPointer({ itemCount: 0, railTop: 0, railHeight: 50, pointerY: 0 }),
    ).toBeNull();
    expect(
      resolveTimelineMinimapIndexFromPointer({ itemCount: 4, railTop: 0, railHeight: 0, pointerY: 0 }),
    ).toBeNull();
  });
});

describe("resolveTimelineMinimapVisibleRange", () => {
  const rows = {
    startBuffered: 0,
    endBuffered: 4,
    positionAtIndex: (index: number) => index * 100,
    sizeAtIndex: () => 100,
  };

  it("spans the rendered rows that overlap the viewport", () => {
    expect(resolveTimelineMinimapVisibleRange({ ...rows, scroll: 150, scrollLength: 200 })).toEqual({
      start: 1,
      end: 3,
    });
  });

  it("is empty before the list has rendered a range", () => {
    expect(
      resolveTimelineMinimapVisibleRange({ ...rows, startBuffered: null, scroll: 0, scrollLength: 200 }),
    ).toEqual({ start: null, end: null });
  });
});

describe("resolveTimelineMinimapCurrentIndex", () => {
  const rowIndices = [0, 5, 10];

  it("prefers the first user message in view", () => {
    expect(resolveTimelineMinimapCurrentIndex({ visibleStart: 4, visibleEnd: 8, rowIndices })).toBe(1);
    expect(resolveTimelineMinimapCurrentIndex({ visibleStart: 0, visibleEnd: 3, rowIndices })).toBe(0);
  });

  it("falls back to the turn being read when no user message is in view", () => {
    expect(resolveTimelineMinimapCurrentIndex({ visibleStart: 6, visibleEnd: 8, rowIndices })).toBe(1);
    expect(resolveTimelineMinimapCurrentIndex({ visibleStart: 12, visibleEnd: 14, rowIndices })).toBe(2);
  });

  it("has no current item before the viewport is known", () => {
    expect(resolveTimelineMinimapCurrentIndex({ visibleStart: null, visibleEnd: 8, rowIndices })).toBeNull();
  });
});

describe("timeline minimap gutter", () => {
  it("keeps the minimap visible from a 48px side gutter", () => {
    expect(resolveTimelineMinimapHasPersistentGutter(48)).toBe(true);
    expect(resolveTimelineMinimapHasPersistentGutter(47)).toBe(false);
  });

  it("allows navigation once the collapsed strip is 14px wide", () => {
    expect(resolveTimelineMinimapNavigationInteractive(14)).toBe(true);
    expect(resolveTimelineMinimapNavigationInteractive(13)).toBe(false);
  });
});
