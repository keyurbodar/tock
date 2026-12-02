/**
 * t3code:apps/web/src/bootstrap.ts. The entry chunk is only this line: the app is a separate chunk that streams in behind
 * the boot shell index.html already painted, so first content never waits on the app's module graph.
 */
export const boot = import("./main")
