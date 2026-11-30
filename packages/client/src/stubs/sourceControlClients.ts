// Tock has no source-control hosts, so t3code's client registry (Effect Schema settings per host, in
// t3code:packages/client-runtime/src/sourceControlClients.ts) stays behind. presentation.ts reads two members:
// no URL parses as a change request, and the default host is GitHub, whose short label is "PR".
interface ChangeRequestTarget {
  readonly definition: { readonly changeRequest: { readonly shortLabel: string } };
  readonly link: { readonly number: number };
}

export const sourceControlClients = {
  parseChangeRequestUrl: (_url: string): ChangeRequestTarget | null => null,
  get: (_kind: undefined): ChangeRequestTarget["definition"] => ({ changeRequest: { shortLabel: "PR" } }),
};
