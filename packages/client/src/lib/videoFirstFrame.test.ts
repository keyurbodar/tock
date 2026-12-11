import { describe, expect, it } from "vitest";

import { prepareVideoFirstFrame } from "./videoFirstFrame";

function video(overrides: Partial<Parameters<typeof prepareVideoFirstFrame>[0]> = {}) {
  return {
    autoplay: false,
    currentTime: 0,
    duration: 12,
    paused: true,
    played: { length: 0 } as TimeRanges,
    seeking: false,
    src: "https://cdn.example.com/demo.mp4",
    ...overrides,
  };
}

describe("prepareVideoFirstFrame", () => {
  it("seeks an untouched video a moment in so its first frame shows instead of a blank poster", () => {
    const long = video();
    const short = video({ duration: 0.1 });

    prepareVideoFirstFrame(long);
    prepareVideoFirstFrame(short);

    expect(long.currentTime).toBe(0.1);
    expect(short.currentTime).toBe(0.05);
  });

  it.each([
    ["it autoplays", { autoplay: true }],
    ["it is playing", { paused: false }],
    ["it is seeking", { seeking: true }],
    ["it was moved", { currentTime: 3 }],
    ["it has played", { played: { length: 1 } as TimeRanges }],
    ["its length is unknown", { duration: Number.NaN }],
    ["it is a live stream", { duration: Number.POSITIVE_INFINITY }],
    ["it is empty", { duration: 0 }],
    ["its URL names a start time", { src: "https://cdn.example.com/demo.mp4#t=5" }],
  ])("leaves the video where it is when %s", (_reason, overrides) => {
    const element = video(overrides);
    const before = element.currentTime;

    prepareVideoFirstFrame(element);

    expect(element.currentTime).toBe(before);
  });

  it("keeps the video usable when the browser rejects the seek", () => {
    const element = {
      ...video(),
      get currentTime() {
        return 0;
      },
      set currentTime(_value: number) {
        throw new DOMException("seek rejected", "InvalidStateError");
      },
    };

    expect(() => prepareVideoFirstFrame(element)).not.toThrow();
  });
});
