const ONBOARDING_DONE_KEY = "kiko.onboarding.done.v1"

/** Per Clerk user when sign-in is on; one flag for a self-hosted backend. */
const keyFor = (clerkUserId: string | null): string => (clerkUserId ? `${ONBOARDING_DONE_KEY}.${clerkUserId}` : ONBOARDING_DONE_KEY)

export function isOnboardingDone(clerkUserId: string | null): boolean {
  try {
    return localStorage.getItem(keyFor(clerkUserId)) === "1"
  } catch {
    return false
  }
}

export function markOnboardingDone(clerkUserId: string | null): void {
  try {
    localStorage.setItem(keyFor(clerkUserId), "1")
  } catch {}
}

export function clearOnboardingDone(clerkUserId: string | null): void {
  try {
    localStorage.removeItem(keyFor(clerkUserId))
  } catch {}
}
