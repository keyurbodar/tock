import { describe, expect, it } from "vitest";

import { resolveDisclosureRevealScrollDelta } from "./timelineScrollAnchoring";

const viewport = { viewportTop: 0, viewportBottom: 600, composerOverlayHeight: 0, anchorOffset: 24 };

describe("resolveDisclosureRevealScrollDelta", () => {
  it("does not scroll when the opened row already fits in view", () => {
    expect(resolveDisclosureRevealScrollDelta({ ...viewport, rowTop: 100, rowBottom: 600 })).toBe(0);
  });

  it("scrolls just far enough to reveal the bottom of the opened row", () => {
    expect(resolveDisclosureRevealScrollDelta({ ...viewport, rowTop: 300, rowBottom: 700 })).toBe(100);
  });

  it("counts the part behind the composer overlay as hidden", () => {
    expect(
      resolveDisclosureRevealScrollDelta({
        ...viewport,
        composerOverlayHeight: 150,
        rowTop: 300,
        rowBottom: 500,
      }),
    ).toBe(50);
  });

  it("never scrolls the row's top above the anchor offset", () => {
    expect(resolveDisclosureRevealScrollDelta({ ...viewport, rowTop: 104, rowBottom: 1000 })).toBe(80);
    expect(resolveDisclosureRevealScrollDelta({ ...viewport, rowTop: 10, rowBottom: 1000 })).toBe(0);
  });
});
