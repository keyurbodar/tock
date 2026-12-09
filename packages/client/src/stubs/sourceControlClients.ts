// Kiko has no source-control hosts, so t3code's client registry (Effect Schema settings per host, in
// t3code:packages/client-runtime/src/sourceControlClients.ts) stays behind. Only the reference-autolink
// shape reaches Kiko (wordsHast.ts).

/** t3code:packages/source-control-core/src/shared/definition.ts */
export interface ReferenceAutolink {
  /** Where `text` starts in the string that was searched. */
  readonly index: number;
  readonly text: string;
  /** What to show for the link, which can be shorter than `text`, as for a commit SHA. */
  readonly label: string;
  readonly url: string;
  readonly kind: "reference" | "commit" | "mention";
}
