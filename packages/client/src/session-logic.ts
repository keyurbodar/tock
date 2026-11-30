// t3code:apps/web/src/session-logic.ts (providerErrorPresentation, verbatim; gt msg() replaced by t3code's English
// strings). The item type keeps only the fields of t3code's OrchestrationV2TurnItem error that the function reads.

export type ProviderFailureClass =
  | "usage_limit"
  | "provider_error"
  | "transport_error"
  | "permission_error"
  | "validation_error"
  | "unknown";

export interface ProviderErrorItem {
  readonly type: "error";
  readonly status: "running" | "completed" | "failed" | "cancelled";
  readonly title: string | null;
  readonly failure: { readonly class: ProviderFailureClass; readonly message: string };
  readonly retry?: {
    readonly attempt: number;
    readonly maxAttempts: number | null;
    readonly retryDelayMs: number | null;
  };
}

export function providerErrorPresentation(item: ProviderErrorItem): {
  readonly label: string;
  readonly detail: string;
} {
  if (item.retry === undefined) {
    return {
      label:
        item.failure.class === "usage_limit"
          ? "Usage limit reached"
          : item.title?.trim() || "Provider error",
      detail: item.failure.message,
    };
  }
  const progress =
    item.retry.maxAttempts === null
      ? `${item.retry.attempt}`
      : `${item.retry.attempt}/${item.retry.maxAttempts}`;
  const label =
    item.status === "running"
      ? `Retrying provider (${progress})`
      : item.status === "completed"
        ? `Provider recovered (${progress} retries)`
        : item.status === "failed"
          ? item.failure.class === "usage_limit"
            ? `Usage limit reached after ${progress} retries`
            : `Provider error after ${progress} retries`
          : `Provider retry stopped (${progress})`;
  const retryDelay =
    item.status === "running" && item.retry.retryDelayMs !== null && item.retry.retryDelayMs > 0
      ? item.retry.retryDelayMs < 1_000
        ? ` Retrying in ${item.retry.retryDelayMs}ms.`
        : ` Retrying in ${(item.retry.retryDelayMs / 1_000).toFixed(1).replace(/\.0$/u, "")}s.`
      : "";
  return {
    label,
    detail: `${item.failure.message}${retryDelay}`,
  };
}
