// Ported verbatim from t3code:packages/client-runtime/src/uploadProgress.test.ts @66526def.
import { describe, expect, it } from "vitest";

import { wholeUploadPercent } from "./uploadProgress";

describe("wholeUploadPercent", () => {
  it("shows exact whole percentages without rounding partial percentages up", () => {
    expect(
      [475136 / 1638400, 57 / 100, 475135 / 1638400, 0.2899999999999999].map(wholeUploadPercent),
    ).toEqual([29, 57, 28, 28]);
  });
});
