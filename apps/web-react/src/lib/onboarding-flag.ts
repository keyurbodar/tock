import { withStorage } from "./web-storage"
const ONBOARDING_DONE_KEY = "kiko.onboarding.done.v1"

/** Per Clerk user when sign-in is on; one flag for a self-hosted backend. */
const keyFor = (clerkUserId: string | null): string => (clerkUserId ? `${ONBOARDING_DONE_KEY}.${clerkUserId}` : ONBOARDING_DONE_KEY)

export function isOnboardingDone(clerkUserId: string | null): boolean {
  return withStorage("local", (storage) => storage.getItem(keyFor(clerkUserId))) === "1"
}

export function markOnboardingDone(clerkUserId: string | null): void {
  withStorage("local", (storage) => storage.setItem(keyFor(clerkUserId), "1"))
}

export function clearOnboardingDone(clerkUserId: string | null): void {
  withStorage("local", (storage) => storage.removeItem(keyFor(clerkUserId)))
}
