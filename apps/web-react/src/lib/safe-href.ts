/** Allowlists http(s) URLs and Kiko's own `/api/files/` paths, rejecting javascript:/data:/protocol-relative URLs. */
export function safeHref(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const s = raw.trim()
  if (/^https?:\/\//i.test(s) || s.startsWith("/api/files/")) return s
  return undefined
}
