// Ported from t3code:packages/client-runtime/src/markdownImages.ts (declarations Tock reaches; bodies verbatim).
import { normalizeMarkdownLinkDestination, splitMarkdownLinkSearchAndHash } from "./shared/markdownLinks";

export { classifyMarkdownImageSource, type MarkdownImageSource } from "./shared/markdownLinks";

export function markdownImageSourceFragment(source: string): string {
  return splitMarkdownLinkSearchAndHash(normalizeMarkdownLinkDestination(source)).hash;
}
