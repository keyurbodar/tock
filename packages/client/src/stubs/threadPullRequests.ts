import type { ThreadPullRequestLink } from "../contracts";

// t3code builds this from its source-control host registry (t3code:packages/source-control-core/src/shared/threadPullRequests.ts).
// Tock threads link no pull requests, so only the stored list remains.
export function threadPullRequestsOf(thread: {
  readonly pullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
}): ReadonlyArray<ThreadPullRequestLink> {
  return thread.pullRequests ?? [];
}
