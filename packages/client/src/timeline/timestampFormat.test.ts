import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  formatChatTimestampTooltip,
  formatDayAwareTimestamp,
  formatShortTimestamp,
} from "./timestampFormat";

// India is UTC+5:30 with no DST, so a wall-clock time and its UTC instant differ in hour, minute and often day.
beforeAll(() => {
  vi.stubEnv("TZ", "Asia/Kolkata");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const nowMs = Date.parse("2026-03-04T06:30:00Z"); // 12:00 PM on 4 March 2026 in Kolkata

describe("formatShortTimestamp", () => {
  it("shows the local wall-clock time", () => {
    expect(formatShortTimestamp("2026-03-04T10:35:00Z")).toBe("4:05 PM");
  });

  it("is empty for an unparseable timestamp", () => {
    expect(formatShortTimestamp("not a date")).toBe("");
  });
});

describe("formatChatTimestampTooltip", () => {
  it("shows the local time, ordinal day, month name and year", () => {
    expect(formatChatTimestampTooltip("2026-03-04T10:35:00Z")).toBe("4:05 PM, 4th March 2026");
  });

  it("dates the message by the local calendar day, month and year", () => {
    expect(formatChatTimestampTooltip("2025-12-31T19:00:00Z")).toBe("12:30 AM, 1st January 2026");
  });

  it.each([
    [1, "1st"],
    [2, "2nd"],
    [3, "3rd"],
    [4, "4th"],
    [11, "11th"],
    [12, "12th"],
    [13, "13th"],
    [21, "21st"],
    [22, "22nd"],
    [23, "23rd"],
    [30, "30th"],
    [31, "31st"],
  ])("writes day %i as %s", (day, ordinal) => {
    const iso = `2026-01-${String(day).padStart(2, "0")}T06:30:00Z`;
    expect(formatChatTimestampTooltip(iso)).toBe(`12:00 PM, ${ordinal} January 2026`);
  });

  it("is empty for an unparseable timestamp", () => {
    expect(formatChatTimestampTooltip("not a date")).toBe("");
  });
});

describe("formatDayAwareTimestamp", () => {
  it("shows only the time for earlier today, by the local calendar", () => {
    expect(formatDayAwareTimestamp("2026-03-03T19:00:00Z", nowMs)).toBe("12:30 AM");
  });

  it("shows only the time for a moment later than now", () => {
    expect(formatDayAwareTimestamp("2026-03-05T04:00:00Z", nowMs)).toBe("9:30 AM");
  });

  it("names yesterday", () => {
    expect(formatDayAwareTimestamp("2026-03-03T17:30:00Z", nowMs)).toBe("yesterday at 11:00 PM");
  });

  it("prefixes the local month and day for an older date this year", () => {
    expect(formatDayAwareTimestamp("2026-03-01T20:00:00Z", nowMs)).toBe("3/2 1:30 AM");
  });

  it("includes the year for a date in an earlier year", () => {
    expect(formatDayAwareTimestamp("2025-12-25T05:00:00Z", nowMs)).toBe("12/25/2025 10:30 AM");
  });

  it("judges the year by the local calendar", () => {
    expect(formatDayAwareTimestamp("2025-12-31T19:00:00Z", nowMs)).toBe("1/1 12:30 AM");
  });

  it("is empty for an unparseable timestamp", () => {
    expect(formatDayAwareTimestamp("not a date", nowMs)).toBe("");
  });
});
