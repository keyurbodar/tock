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

export const INTEGRATIONS: readonly IntegrationEntry[] = [
  {
    id: "parallel",
    name: "Parallel",
    description: "Search the web and read pages.",
    category: "Search and web",
    site: "parallel.ai",
    docs: "https://docs.parallel.ai/integrations/mcp/quickstart",
    url: "https://mcp.parallel.ai/mcp",
    auth: "none",
    key: { header: "Authorization", prefix: "Bearer ", getKey: "https://platform.parallel.ai" },
  },
  {
    id: "exa",
    name: "Exa",
    description: "Search the web and fetch pages.",
    category: "Search and web",
    site: "exa.ai",
    docs: "https://docs.exa.ai/reference/exa-mcp",
    url: "https://mcp.exa.ai/mcp",
    auth: "none",
    key: { header: "x-api-key", getKey: "https://dashboard.exa.ai/api-keys" },
  },
  {
    id: "firecrawl",
    name: "Firecrawl",
    description: "Search, scrape, and crawl sites into clean Markdown.",
    category: "Search and web",
    site: "firecrawl.dev",
    docs: "https://docs.firecrawl.dev/mcp-server",
    url: "https://mcp.firecrawl.dev/v2/mcp",
    auth: "key",
    key: { header: "Authorization", prefix: "Bearer ", getKey: "https://www.firecrawl.dev/app/api-keys" },
  },
  {
    id: "github",
    name: "GitHub",
    description: "Repositories, issues, pull requests, and code search.",
    category: "Developer tools",
    site: "github.com",
    docs: "https://github.com/github/github-mcp-server",
    url: "https://api.githubcopilot.com/mcp/",
    auth: "oauth",
  },
  {
    id: "linear",
    name: "Linear",
    description: "Issues, projects, cycles, and comments.",
    category: "Productivity",
    site: "linear.app",
    docs: "https://linear.app/docs/mcp",
    url: "https://mcp.linear.app/mcp",
    auth: "oauth",
  },
  {
    id: "notion",
    name: "Notion",
    description: "Pages, databases, and workspace search.",
    category: "Productivity",
    site: "notion.so",
    docs: "https://developers.notion.com/docs/mcp",
    url: "https://mcp.notion.com/mcp",
    auth: "oauth",
  },
  {
    id: "cloudflare-docs",
    name: "Cloudflare Docs",
    description: "Search Cloudflare developer documentation.",
    category: "Developer tools",
    site: "developers.cloudflare.com",
    docs: "https://github.com/cloudflare/mcp-server-cloudflare",
    url: "https://docs.mcp.cloudflare.com/mcp",
    auth: "none",
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "Customers, invoices, payments, and subscriptions.",
    category: "Payments",
    site: "stripe.com",
    docs: "https://docs.stripe.com/mcp",
    url: "https://mcp.stripe.com",
    auth: "oauth",
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Inspect issues, stack traces, and releases.",
    category: "Developer tools",
    site: "sentry.io",
    docs: "https://docs.sentry.io/product/sentry-mcp/",
    url: "https://mcp.sentry.dev/mcp",
    auth: "oauth",
  },
  {
    id: "supabase",
    name: "Supabase",
    description: "Query databases, edge functions, and project logs.",
    category: "Developer tools",
    site: "supabase.com",
    docs: "https://supabase.com/docs/guides/getting-started/mcp",
    url: "https://mcp.supabase.com/mcp",
    auth: "oauth",
  },
];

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
