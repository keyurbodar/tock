/**
 * Bubbles that have made their entrance this session. A bubble reveals once, as it arrives in front of you (the one you
 * send, the reply that starts streaming); the list remounting it, a chat switch or a sent message settling into its
 * saved copy shows it in place.
 */
const entered = new Set<string>()

/** True the first time a bubble with this key mounts; false after, and for any bubble that did not arrive live. */
export function entersOnce(key: string | undefined): boolean {
  if (key === undefined || entered.has(key)) return false
  entered.add(key)
  return true
}

