export type IntegrationCategory =
  | "Search and web"
  | "Productivity"
  | "Developer tools"
  | "Design"
  | "Payments"
  | "Marketing and sales"
  | "Data and analytics"
  | "AI and media"
  | "MCP Registry";

export interface IntegrationEntry {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category: IntegrationCategory;
  readonly site: string;
  readonly docs: string;
  readonly url: string;
  readonly auth: "none" | "oauth" | "key";
  readonly key?: {
    readonly header: string;
    readonly prefix?: string;
    readonly getKey: string;
  };
  readonly registry?: {
    readonly name: string;
    readonly official: boolean;
  };
}

export const REGISTRY_API = "https://registry.modelcontextprotocol.io/v0";

export function sameEndpoint(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    return (
      ua.origin.toLowerCase() === ub.origin.toLowerCase() &&
      ua.pathname.replace(/\/+$/, "") === ub.pathname.replace(/\/+$/, "")
    );
  } catch {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
  }
}

export function publisherOf(name: string): string {
  return (name.split("/")[0] ?? "").split(".").reverse().join(".").toLowerCase();
}

export function isOfficialRegistryEndpoint(name: string, url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    const domain = publisherOf(name);
    const host = parsed.hostname.toLowerCase();
    if (!domain || domain.endsWith("github.io")) return false;
    return host === domain || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

interface RegistryHeader {
  name: string;
  value?: string;
  isRequired?: boolean;
  isSecret?: boolean;
}

interface RegistryRemote {
  type: string;
  url: string;
  headers?: RegistryHeader[];
}

interface RegistryServer {
  name: string;
  title?: string;
  description?: string;
  websiteUrl?: string;
  repository?: { url?: string };
  remotes?: RegistryRemote[];
}

interface RegistryResponse {
  servers?: Array<{ server?: RegistryServer }>;
  metadata?: { nextCursor?: string };
}

export async function searchMcpRegistry(
  query: string,
  cursor?: string,
  fetcher: typeof fetch = fetch,
): Promise<{ results: IntegrationEntry[]; cursor?: string }> {
  const params = new URLSearchParams({ limit: "25" });
  if (query.trim()) params.set("search", query.trim());
  if (cursor) params.set("cursor", cursor);
  const res = await fetcher(`${REGISTRY_API}/servers?${params.toString()}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`mcp_registry_http_${res.status}`);
  }
  const body = (await res.json()) as RegistryResponse;
  const results: IntegrationEntry[] = [];
  const seen = new Set<string>();
  for (const item of body.servers ?? []) {
    const srv = item.server;
    if (!srv?.name || !Array.isArray(srv.remotes)) continue;
    const remote = srv.remotes.find(
      (r) =>
        (r.type === "streamable-http" || r.type === "sse") &&
        typeof r.url === "string" &&
        r.url.startsWith("https://"),
    );
    if (!remote) continue;
    const key = remote.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const secretHeader = remote.headers?.find((h) => h.isSecret || h.isRequired);
    const site = (() => {
      try {
        return new URL(srv.websiteUrl ?? remote.url).hostname.replace(/^www\./, "");
      } catch {
        return publisherOf(srv.name);
      }
    })();
    results.push({
      id: `r:${srv.name}`,
      name: srv.title?.trim() || srv.name.split("/").pop() || srv.name,
      description: (srv.description ?? "").trim().slice(0, 180),
      category: "MCP Registry",
      site,
      docs: srv.websiteUrl ?? srv.repository?.url ?? remote.url,
      url: remote.url,
      auth: secretHeader ? "key" : "oauth",
      ...(secretHeader
        ? {
            key: {
              header: secretHeader.name,
              prefix: secretHeader.name.toLowerCase() === "authorization" ? "Bearer " : undefined,
              getKey: srv.websiteUrl ?? remote.url,
            },
          }
        : {}),
      registry: {
        name: srv.name,
        official: isOfficialRegistryEndpoint(srv.name, remote.url),
      },
    });
  }
  return { results, cursor: body.metadata?.nextCursor };
}
