// t3code:apps/web/src/components/chat/ThreadErrorBanner.tsx (its framework-free part, verbatim)

/** Kiko's own: the server's unknown-chat codes, as the owner would say it. */
const UNKNOWN_CHAT = /^(?:unknown_thread|unknown_channel:.*)$/;

export function getThreadErrorBannerMessage(error: string): string {
  if (UNKNOWN_CHAT.test(error.trim())) return "This chat doesn't exist or was deleted";
  let payload: unknown;
  try {
    payload = JSON.parse(error);
  } catch {
    return error;
  }
  if (typeof payload !== "object" || payload === null || !("error" in payload)) {
    return error;
  }
  const nestedError = payload.error;
  if (typeof nestedError !== "object" || nestedError === null || !("message" in nestedError)) {
    return error;
  }
  return typeof nestedError.message === "string" && nestedError.message.trim().length > 0
    ? nestedError.message
    : error;
}

export function getThreadErrorBannerKey(
  threadKey: string,
  error: string | null,
  source: string | null = null,
): string | null {
  return error === null ? null : `${threadKey}\u0000${source ?? ""}\u0000${error}`;
}

export function shouldShowThreadErrorBanner(
  threadKey: string,
  error: string | null,
  isDismissed: boolean,
): boolean {
  return getThreadErrorBannerKey(threadKey, error) !== null && !isDismissed;
}

const DISMISSED_STORAGE_KEY = "kiko.dismissed-error-banners.v1";
const MAX_DISMISSED_KEYS = 64;

function readPersistedDismissedKeys(): Set<string> {
  const set = new Set<string>();
  try {
    if (typeof localStorage === "undefined") return set;
    const raw = localStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) return set;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === "string") set.add(item);
      }
    }
  } catch {
    // storage unavailable
  }
  return set;
}

function writePersistedDismissedKeys(keys: Set<string>): void {
  try {
    if (typeof localStorage === "undefined") return;
    const list = [...keys].slice(-MAX_DISMISSED_KEYS);
    localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // storage unavailable
  }
}

const sessionDismissedThreadErrorBannerKeys = readPersistedDismissedKeys();

export function dismissThreadErrorBannerForSession(bannerKey: string | null): void {
  if (bannerKey !== null) {
    sessionDismissedThreadErrorBannerKeys.add(bannerKey);
    if (sessionDismissedThreadErrorBannerKeys.size > MAX_DISMISSED_KEYS) {
      const oldest = sessionDismissedThreadErrorBannerKeys.values().next().value;
      if (oldest !== undefined) sessionDismissedThreadErrorBannerKeys.delete(oldest);
    }
    writePersistedDismissedKeys(sessionDismissedThreadErrorBannerKeys);
  }
}

export function isThreadErrorBannerDismissedForSession(bannerKey: string | null): boolean {
  return bannerKey !== null && sessionDismissedThreadErrorBannerKeys.has(bannerKey);
}
