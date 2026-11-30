// t3code:apps/web/src/session-logic.test.ts ("labels provider retry progress, delay, recovery, and exhaustion"),
// the providerErrorPresentation assertions verbatim. Its deriveTimelineEntriesFromVisibleTurnItems assertions need
// t3code's timeline engine, which this port does not carry.
import { describe, expect, it } from "vitest";

import { providerErrorPresentation, type ProviderErrorItem } from "./session-logic";

describe("providerErrorPresentation", () => {
  it("labels provider retry progress, delay, recovery, and exhaustion", () => {
    const retryItem = {
      status: "running" as const,
      title: "Provider retry",
      type: "error" as const,
      failure: {
        class: "provider_error" as const,
        message: "Claude API overloaded.",
      },
      retry: {
        attempt: 2,
        maxAttempts: 10,
        retryDelayMs: 1_500,
      },
    } satisfies ProviderErrorItem;

    expect(
      providerErrorPresentation({
        ...retryItem,
        status: "failed",
        failure: { ...retryItem.failure, class: "usage_limit" },
      }),
    ).toMatchObject({ label: "Usage limit reached after 2/10 retries" });
    expect(providerErrorPresentation(retryItem)).toEqual({
      label: "Retrying provider (2/10)",
      detail: "Claude API overloaded. Retrying in 1.5s.",
    });
    expect(
      providerErrorPresentation({
        ...retryItem,
        status: "completed",
      }),
    ).toMatchObject({ label: "Provider recovered (2/10 retries)" });
    expect(
      providerErrorPresentation({
        ...retryItem,
        status: "failed",
        retry: { ...retryItem.retry, attempt: 10 },
      }),
    ).toMatchObject({ label: "Provider error after 10/10 retries" });
  });
});
