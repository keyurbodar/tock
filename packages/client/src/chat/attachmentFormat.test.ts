// formatAttachmentSize cases ported from t3code:packages/client-runtime/src/state/attachments.test.ts @66526def.
import { describe, expect, it } from "vitest"

import { formatAttachmentSize, formatAttachmentUploadProgress, middleTruncateAttachmentName } from "./attachmentFormat"

describe("formatAttachmentSize", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 KB"],
    [1_047_552, "1023 KB"],
    [1_047_553, "1.0 MB"],
    [1_048_575, "1.0 MB"],
    [1_048_576, "1.0 MB"],
  ])("formats %d bytes as %s", (sizeBytes, label) => {
    expect(formatAttachmentSize(sizeBytes, "en-US")).toBe(label)
  })

  it.each([
    ["en-US", 1_572_864, "1.5 MB"],
    ["de", 1_572_864, "1,5 MB"],
    ["de", 2_147_483_648, "2048,0 MB"],
  ])("formats sizes in %s: %d bytes as %s", (locale, sizeBytes, label) => {
    expect(formatAttachmentSize(sizeBytes, locale)).toBe(label)
  })
})

describe("middleTruncateAttachmentName", () => {
  it("keeps short names and the extension end of long ones", () => {
    expect(middleTruncateAttachmentName("pfp.jpg")).toBe("pfp.jpg")
    const long = "a-very-long-screenshot-name-from-the-desktop-2026-12-04.png"
    const cut = middleTruncateAttachmentName(long)
    expect(Array.from(cut)).toHaveLength(36)
    expect(cut.endsWith("2026-12-04.png")).toBe(true)
    expect(cut).toContain("…")
  })
})

describe("formatAttachmentUploadProgress", () => {
  it("shows whole percentages without rounding up", () => {
    expect(formatAttachmentUploadProgress(57 / 100)).toBe("57%")
    expect(formatAttachmentUploadProgress(0.2899999999999999)).toBe("28%")
  })
})
