import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type {
  CatalogExploreResponse,
  CatalogItem,
  CatalogItemKind,
  CatalogSourceKind,
  CatalogSourceRecord,
  PluginRecord,
} from "@kiko/protocol";
import type { Env } from "../env.js";
import { runBounded, runSettledBounded } from "../lib/effect.js";
import type { Guards } from "../runtime/Guards.js";
import { deleteReturningChanged, type StoreChangeListener } from "../lib/sql.js";
import { parseFrontmatter } from "../memory/Skills.js";
import type { McpServerView, SkillRecord } from "../types.js";
import {
  githubHeaders,
  hostOf,
  isOfficialRegistryEndpoint,
  MANAGED_HUBS,
  parseGitHubRepoUrl,
  parseMcpJsonConnectors,
  sameEndpoint,
} from "./catalog.js";

const SOURCE_COLUMNS =
  "id, kind, label, url, enabled, etag, cached_json, fetched_at, last_error, commit_sha, auto_sync, warning_count";
const CATALOG_TTL_MS = 15 * 60_000;
const UPSTREAM_FETCH_TIMEOUT_MS = 12_000;
const COMPOSIO_CONNECT_MCP_URL = "https://connect.composio.dev/mcp";
const COMPOSIO_TOOLKITS_URL = "https://backend.composio.dev/api/v3.1/toolkits";
const COMPOSIO_DOCS_URL = "https://docs.composio.dev";
const COMPOSIO_MAX_PAGES = 2;

type FetchSourceResult =
  | { notModified: true; etag: string | null; commitSha?: string | null; warningCount?: number }
  | {
      notModified: false;
      items: CatalogItem[];
      etag: string | null;
      note?: string | null;
      commitSha?: string | null;
      warningCount?: number;
    };

interface ComposioToolkitApiItem {
  name?: unknown;
  slug?: unknown;
  no_auth?: unknown;
  auth_schemes?: unknown;
  composio_managed_auth_schemes?: unknown;
  meta?: {
    tools_count?: unknown;
    description?: unknown;
    logo?: unknown;
    app_url?: unknown;
    categories?: unknown;
  };
}

interface ComposioToolkitsApiResponse {
  items?: unknown;
  next_cursor?: unknown;
}

export const CANONICAL_CATEGORIES = [
  "AI",
  "Communication",
  "CRM & Sales",
  "Customer support",
  "Data & Analytics",
  "Design",
  "Developer tools",
  "Documents & Notes",
  "E-commerce",
  "Email",
  "Finance",
  "HR & Recruiting",
  "Marketing",
  "Productivity",
  "Project management",
  "Scheduling",
  "Security",
  "Social",
  "Storage",
  "Other",
] as const;

export type CanonicalCategory = (typeof CANONICAL_CATEGORIES)[number];

const CANONICAL_CATEGORY_MAP: Readonly<Record<string, CanonicalCategory>> = {
  ai: "AI",
  "ai-and-media": "AI",
  "ai-ml": "AI",
  "artificial-intelligence": "AI",
  "machine-learning": "AI",
  ml: "AI",
  llm: "AI",
  llms: "AI",
  agent: "AI",
  agents: "AI",
  automation: "AI",
  audio: "AI",
  video: "AI",
  voice: "AI",
  media: "AI",
  image: "AI",
  "image-generation": "AI",
  search: "AI",
  "search-and-web": "AI",
  "web-search": "AI",
  "enterprise-search": "AI",
  research: "AI",
  rag: "AI",
  nlp: "AI",
  "generative-ai": "AI",
  communication: "Communication",
  communications: "Communication",
  messaging: "Communication",
  chat: "Communication",
  "team-chat": "Communication",
  collaboration: "Communication",
  meeting: "Communication",
  meetings: "Communication",
  "video-conferencing": "Communication",
  conferencing: "Communication",
  sms: "Communication",
  phone: "Communication",
  telephony: "Communication",
  notification: "Communication",
  notifications: "Communication",
  crm: "CRM & Sales",
  sales: "CRM & Sales",
  "crm-and-sales": "CRM & Sales",
  "crm-sales": "CRM & Sales",
  "sales-and-crm": "CRM & Sales",
  "lead-generation": "CRM & Sales",
  lead: "CRM & Sales",
  leads: "CRM & Sales",
  pipeline: "CRM & Sales",
  revenue: "CRM & Sales",
  outreach: "CRM & Sales",
  "business-development": "CRM & Sales",
  "account-management": "CRM & Sales",
  "deal-management": "CRM & Sales",
  "customer-support": "Customer support",
  support: "Customer support",
  helpdesk: "Customer support",
  "help-desk": "Customer support",
  ticketing: "Customer support",
  "customer-service": "Customer support",
  "customer-success": "Customer support",
  "service-desk": "Customer support",
  "live-chat": "Customer support",
  feedback: "Customer support",
  analytics: "Data & Analytics",
  data: "Data & Analytics",
  "data-analytics": "Data & Analytics",
  "data-and-analytics": "Data & Analytics",
  database: "Data & Analytics",
  databases: "Data & Analytics",
  db: "Data & Analytics",
  sql: "Data & Analytics",
  nosql: "Data & Analytics",
  bi: "Data & Analytics",
  "business-intelligence": "Data & Analytics",
  reporting: "Data & Analytics",
  metrics: "Data & Analytics",
  monitoring: "Data & Analytics",
  observability: "Data & Analytics",
  logging: "Data & Analytics",
  telemetry: "Data & Analytics",
  warehouse: "Data & Analytics",
  "data-warehouse": "Data & Analytics",
  etl: "Data & Analytics",
  scraping: "Data & Analytics",
  "web-scraping": "Data & Analytics",
  spreadsheet: "Data & Analytics",
  spreadsheets: "Data & Analytics",
  design: "Design",
  ui: "Design",
  ux: "Design",
  "ui-ux": "Design",
  graphics: "Design",
  prototyping: "Design",
  creative: "Design",
  brand: "Design",
  branding: "Design",
  illustration: "Design",
  whiteboard: "Design",
  diagramming: "Design",
  "developer-tools": "Developer tools",
  developer: "Developer tools",
  development: "Developer tools",
  dev: "Developer tools",
  devtools: "Developer tools",
  "dev-tools": "Developer tools",
  devops: "Developer tools",
  engineering: "Developer tools",
  code: "Developer tools",
  coding: "Developer tools",
  programming: "Developer tools",
  git: "Developer tools",
  "version-control": "Developer tools",
  "ci-cd": "Developer tools",
  cloud: "Developer tools",
  infrastructure: "Developer tools",
  hosting: "Developer tools",
  deployment: "Developer tools",
  containers: "Developer tools",
  kubernetes: "Developer tools",
  testing: "Developer tools",
  qa: "Developer tools",
  api: "Developer tools",
  apis: "Developer tools",
  sdk: "Developer tools",
  cli: "Developer tools",
  mcp: "Developer tools",
  "mcp-registry": "Developer tools",
  "mcp-server": "Developer tools",
  "mcp-servers": "Developer tools",
  "software-development": "Developer tools",
  it: "Developer tools",
  operations: "Developer tools",
  ops: "Developer tools",
  "incident-management": "Developer tools",
  document: "Documents & Notes",
  documents: "Documents & Notes",
  "documents-and-notes": "Documents & Notes",
  "documents-notes": "Documents & Notes",
  docs: "Documents & Notes",
  documentation: "Documents & Notes",
  note: "Documents & Notes",
  notes: "Documents & Notes",
  "note-taking": "Documents & Notes",
  wiki: "Documents & Notes",
  "knowledge-base": "Documents & Notes",
  "knowledge-management": "Documents & Notes",
  writing: "Documents & Notes",
  content: "Documents & Notes",
  cms: "Documents & Notes",
  publishing: "Documents & Notes",
  blog: "Documents & Notes",
  blogging: "Documents & Notes",
  pdf: "Documents & Notes",
  form: "Documents & Notes",
  forms: "Documents & Notes",
  survey: "Documents & Notes",
  surveys: "Documents & Notes",
  signature: "Documents & Notes",
  signatures: "Documents & Notes",
  "e-signature": "Documents & Notes",
  esignature: "Documents & Notes",
  contract: "Documents & Notes",
  contracts: "Documents & Notes",
  legal: "Documents & Notes",
  ecommerce: "E-commerce",
  "e-commerce": "E-commerce",
  commerce: "E-commerce",
  retail: "E-commerce",
  shopping: "E-commerce",
  store: "E-commerce",
  storefront: "E-commerce",
  marketplace: "E-commerce",
  inventory: "E-commerce",
  shipping: "E-commerce",
  logistics: "E-commerce",
  fulfillment: "E-commerce",
  orders: "E-commerce",
  email: "Email",
  emails: "Email",
  mail: "Email",
  "email-marketing": "Email",
  newsletter: "Email",
  newsletters: "Email",
  inbox: "Email",
  "transactional-email": "Email",
  finance: "Finance",
  financial: "Finance",
  accounting: "Finance",
  payment: "Finance",
  payments: "Finance",
  billing: "Finance",
  invoice: "Finance",
  invoicing: "Finance",
  bank: "Finance",
  banking: "Finance",
  crypto: "Finance",
  cryptocurrency: "Finance",
  blockchain: "Finance",
  web3: "Finance",
  trading: "Finance",
  stocks: "Finance",
  investing: "Finance",
  tax: "Finance",
  taxes: "Finance",
  expense: "Finance",
  expenses: "Finance",
  payroll: "Finance",
  erp: "Finance",
  treasury: "Finance",
  fintech: "Finance",
  subscriptions: "Finance",
  hr: "HR & Recruiting",
  "hr-and-recruiting": "HR & Recruiting",
  "hr-recruiting": "HR & Recruiting",
  "human-resources": "HR & Recruiting",
  recruiting: "HR & Recruiting",
  recruitment: "HR & Recruiting",
  hiring: "HR & Recruiting",
  ats: "HR & Recruiting",
  talent: "HR & Recruiting",
  people: "HR & Recruiting",
  "people-ops": "HR & Recruiting",
  onboarding: "HR & Recruiting",
  employee: "HR & Recruiting",
  employees: "HR & Recruiting",
  workforce: "HR & Recruiting",
  benefits: "HR & Recruiting",
  marketing: "Marketing",
  "marketing-and-sales": "Marketing",
  advertising: "Marketing",
  ads: "Marketing",
  adtech: "Marketing",
  seo: "Marketing",
  sem: "Marketing",
  growth: "Marketing",
  campaign: "Marketing",
  campaigns: "Marketing",
  pr: "Marketing",
  "public-relations": "Marketing",
  affiliate: "Marketing",
  webinars: "Marketing",
  conversion: "Marketing",
  attribution: "Marketing",
  productivity: "Productivity",
  "personal-productivity": "Productivity",
  workspace: "Productivity",
  office: "Productivity",
  utility: "Productivity",
  utilities: "Productivity",
  tools: "Productivity",
  workflow: "Productivity",
  workflows: "Productivity",
  browser: "Productivity",
  bookmarks: "Productivity",
  "time-tracking": "Productivity",
  focus: "Productivity",
  "project-management": "Project management",
  project: "Project management",
  projects: "Project management",
  "task-management": "Project management",
  task: "Project management",
  tasks: "Project management",
  todo: "Project management",
  todos: "Project management",
  "to-do": "Project management",
  "issue-tracking": "Project management",
  issues: "Project management",
  agile: "Project management",
  scrum: "Project management",
  kanban: "Project management",
  roadmap: "Project management",
  "product-management": "Project management",
  product: "Project management",
  planning: "Project management",
  tracking: "Project management",
  scheduling: "Scheduling",
  calendar: "Scheduling",
  calendars: "Scheduling",
  appointment: "Scheduling",
  appointments: "Scheduling",
  booking: "Scheduling",
  bookings: "Scheduling",
  "time-management": "Scheduling",
  reminders: "Scheduling",
  event: "Scheduling",
  events: "Scheduling",
  "event-management": "Scheduling",
  travel: "Scheduling",
  security: "Security",
  cybersecurity: "Security",
  auth: "Security",
  authentication: "Security",
  identity: "Security",
  iam: "Security",
  sso: "Security",
  compliance: "Security",
  privacy: "Security",
  encryption: "Security",
  secrets: "Security",
  vault: "Security",
  fraud: "Security",
  risk: "Security",
  governance: "Security",
  audit: "Security",
  "access-control": "Security",
  social: "Social",
  "social-media": "Social",
  community: "Social",
  communities: "Social",
  forum: "Social",
  forums: "Social",
  creator: "Social",
  influencer: "Social",
  networking: "Social",
  entertainment: "Social",
  gaming: "Social",
  music: "Social",
  news: "Social",
  sports: "Social",
  storage: "Storage",
  "cloud-storage": "Storage",
  "file-storage": "Storage",
  file: "Storage",
  files: "Storage",
  "file-management": "Storage",
  "file-sharing": "Storage",
  drive: "Storage",
  backup: "Storage",
  backups: "Storage",
  sync: "Storage",
  cdn: "Storage",
  assets: "Storage",
  dam: "Storage",
  "object-storage": "Storage",
  other: "Other",
  general: "Other",
  popular: "Other",
  featured: "Other",
  plugins: "Other",
  plugin: "Other",
  skills: "Other",
  skill: "Other",
  composio: "Other",
};

const KEYWORD_CATEGORY_RULES: ReadonlyArray<readonly [RegExp, CanonicalCategory]> = [
  [/\b(?:email|mail|inbox|newsletter)\b/, "Email"],
  [/\b(?:calendar|schedul|booking|appointment)\b/, "Scheduling"],
  [/\b(?:security|auth|identity|compliance|privacy|iam|vault)\b/, "Security"],
  [/\b(?:crm|sales|lead|revenue|deal|outreach)\b/, "CRM & Sales"],
  [
    /\b(?:support|helpdesk|help-desk|customer-service|customer-success|service-desk)\b/,
    "Customer support",
  ],
  [/\b(?:hr|recruit|hiring|talent|human-resource|people-ops|workforce)\b/, "HR & Recruiting"],
  [
    /\b(?:ecommerce|e-commerce|commerce|retail|shop|store|shipping|inventory|logistics)\b/,
    "E-commerce",
  ],
  [
    /\b(?:finance|financial|accounting|payment|billing|invoic|bank|crypto|fintech|tax|expense|erp|payroll)\b/,
    "Finance",
  ],
  [/\b(?:market|advertis|seo|campaign|growth|adtech)\b/, "Marketing"],
  [/\b(?:social|community|forum|creator|influencer)\b/, "Social"],
  [/\b(?:storage|drive|backup|file-shar|file-manag|files)\b/, "Storage"],
  [
    /\b(?:project|task|issue|agile|scrum|kanban|roadmap|product-management|todo)\b/,
    "Project management",
  ],
  [
    /\b(?:document|docs|note|wiki|knowledge|writing|cms|content|publish|pdf|form|survey|signature|contract|legal)\b/,
    "Documents & Notes",
  ],
  [/\b(?:design|ui|ux|graphic|prototyp|creative|whiteboard|brand)\b/, "Design"],
  [
    /\b(?:data|analytic|database|sql|bi|metric|monitor|observability|warehouse|etl|scrap|spreadsheet|report)\b/,
    "Data & Analytics",
  ],
  [
    /\b(?:dev|developer|devops|engineer|code|coding|program|git|ci|cd|cloud|infra|deploy|test|api|sdk|cli|mcp|ops|it)\b/,
    "Developer tools",
  ],
  [/\b(?:communicat|chat|messag|collaborat|meeting|conferenc|sms|phone|notif)\b/, "Communication"],
  [
    /\b(?:ai|ml|llm|agent|machine-learning|artificial-intelligence|search|research|automat|media|audio|video|voice|image)\b/,
    "AI",
  ],
  [/\b(?:productiv|workspace|office|workflow|utilit|time-track)\b/, "Productivity"],
];

const UPPERCASE_WORDS = new Set([
  "ai",
  "api",
  "bi",
  "cms",
  "crm",
  "erp",
  "hr",
  "it",
  "mcp",
  "pr",
  "qa",
  "seo",
  "sql",
  "ui",
  "ux",
]);

function categorySlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function categoryMatchKeys(value: string): readonly [string, string] {
  return [categorySlug(value), categorySlug(value.replace(/&/g, " and "))];
}

function matchesCategoryFilter(category: string, filter: string): boolean {
  const [catDash, catAnd] = categoryMatchKeys(category);
  const [fltDash, fltAnd] = categoryMatchKeys(filter);
  return catDash === fltDash || catDash === fltAnd || catAnd === fltDash || catAnd === fltAnd;
}

export function canonicalizeCategory(raw: string): CanonicalCategory {
  const key = categorySlug(raw.replace(/&/g, " and "));
  if (!key) return "Other";
  const direct = CANONICAL_CATEGORY_MAP[key];
  if (direct) return direct;
  if (key.endsWith("s") && key.length > 3) {
    const singular = CANONICAL_CATEGORY_MAP[key.slice(0, -1)];
    if (singular) return singular;
  }
  const spaced = key.replace(/-/g, " ");
  for (const [pattern, target] of KEYWORD_CATEGORY_RULES) {
    if (pattern.test(key) || pattern.test(spaced)) return target;
  }
  return "Other";
}

function canonicalizeCategories(
  rawCategories: unknown,
  fallback: CanonicalCategory = "Other",
): CanonicalCategory[] {
  const entries = Array.isArray(rawCategories)
    ? rawCategories
    : typeof rawCategories === "string" && rawCategories.trim()
      ? [rawCategories]
      : [];
  const out: CanonicalCategory[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const rawName =
      typeof entry === "string"
        ? entry
        : entry && typeof entry === "object"
          ? typeof (entry as Record<string, unknown>).name === "string"
            ? ((entry as Record<string, unknown>).name as string)
            : typeof (entry as Record<string, unknown>).id === "string"
              ? ((entry as Record<string, unknown>).id as string)
              : ""
          : "";
    if (!rawName.trim()) continue;
    const label = canonicalizeCategory(rawName);
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  if (out.length > 1 && out.includes("Other")) {
    return out.filter((c) => c !== "Other");
  }
  return out.length > 0 ? out : [fallback];
}

function extractAuthorName(raw: unknown): string | undefined {
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (raw && typeof raw === "object") {
    const name = (raw as { name?: unknown }).name;
    if (typeof name === "string" && name.trim()) return name.trim();
  }
  return undefined;
}

function humanizePluginName(rawName: string, slug: string): string {
  const trimmed = rawName.trim() || slug.trim();
  if (!trimmed) return slug;
  const isRawSlugLike = trimmed === slug || /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(trimmed);
  if (!isRawSlugLike) return trimmed;
  const words = trimmed
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (UPPERCASE_WORDS.has(lower)) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
  return words.length > 0 ? words.join(" ") : trimmed;
}

function normalizeComposioToolkits(
  source: CatalogSourceRecord,
  body: ComposioToolkitsApiResponse,
): CatalogItem[] {
  const list = Array.isArray(body.items) ? (body.items as ComposioToolkitApiItem[]) : [];
  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const rawSlug = typeof raw.slug === "string" ? raw.slug.trim() : "";
    const rawName = typeof raw.name === "string" ? raw.name.trim() : "";
    if (!rawSlug && !rawName) continue;
    const slug = slugify(rawSlug || rawName);
    if (!slug || slug === "composio") continue;
    const id = `composio:${slug}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const meta = raw.meta && typeof raw.meta === "object" ? raw.meta : undefined;
    const description =
      typeof meta?.description === "string" ? meta.description.trim().slice(0, 240) : "";
    const logoUrl =
      typeof meta?.logo === "string" && meta.logo.trim().startsWith("https://")
        ? meta.logo.trim()
        : undefined;
    const websiteUrl =
      typeof meta?.app_url === "string" &&
      (meta.app_url.trim().startsWith("https://") || meta.app_url.trim().startsWith("http://"))
        ? meta.app_url.trim()
        : undefined;
    const toolCount =
      typeof meta?.tools_count === "number" && Number.isFinite(meta.tools_count)
        ? meta.tools_count
        : undefined;
    const rawSchemes = Array.isArray(raw.auth_schemes)
      ? raw.auth_schemes.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : Array.isArray(raw.composio_managed_auth_schemes)
        ? raw.composio_managed_auth_schemes.filter(
            (s): s is string => typeof s === "string" && s.trim().length > 0,
          )
        : [];
    const authSchemes = [...new Set(rawSchemes.map((s) => s.trim().toUpperCase()))];
    const isNoAuth =
      raw.no_auth === true ||
      (authSchemes.length > 0 && authSchemes.every((s) => s === "NO_AUTH" || s === "NONE"));
    const hasOAuth = authSchemes.some((s) => s === "OAUTH2" || s === "OAUTH1");
    const hasKeyAuth = authSchemes.some(
      (s) => s === "API_KEY" || s === "BEARER_TOKEN" || s === "BASIC" || s === "BASIC_WITH_JWT",
    );
    const authMode = isNoAuth ? "none" : hasOAuth ? "oauth" : hasKeyAuth ? "headers" : "oauth";

    items.push({
      id,
      slug,
      kind: "connector",
      name: rawName || rawSlug,
      description,
      publisher: "Composio",
      verified: true,
      official: true,
      categories: canonicalizeCategories(meta?.categories),
      sourceId: source.id,
      sourceLabel: source.label,
      connectorUrl: COMPOSIO_CONNECT_MCP_URL,
      authMode,
      ...(authSchemes.length > 0 ? { authSchemes } : {}),
      docsUrl: COMPOSIO_DOCS_URL,
      ...(websiteUrl ? { websiteUrl } : {}),
      ...(logoUrl ? { logoUrl } : {}),
      ...(toolCount !== undefined ? { toolCount } : {}),
    });
  }
  return items;
}

function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (trimmed) {
      out = out.split(trimmed).join("[redacted]");
    }
  }
  return out;
}

interface SourceRow extends CatalogSourceRecord {
  cachedJson: string | null;
}

interface CatalogStoreDeps {
  readonly listMcpViews: () => McpServerView[];
  readonly listConnectedComposioToolkits?: () => readonly string[];
  readonly syncComposioConnectedToolkits?: (
    candidateSlugs: readonly string[],
  ) => Promise<readonly string[]>;
  readonly listPlugins: () => PluginRecord[];
  readonly listSkills: () => SkillRecord[];
  readonly uninstallPluginsBySource?: (sourceId: string) => number;
}

const GITHUB_SHORTHAND_RE = /^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38}))\/([a-zA-Z0-9_.-]+?)(?:\.git)?$/;

function normalizeSourceUrlInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.includes("://")) {
    const short = trimmed.match(GITHUB_SHORTHAND_RE);
    if (short) {
      const owner = short[1]!;
      const repo = short[2]!;
      if (owner.toLowerCase() !== "localhost" && repo !== "." && repo !== "..") {
        return `https://github.com/${owner}/${repo}`;
      }
    }
    if (trimmed.startsWith("github.com/")) {
      return `https://${trimmed.replace(/\.git$/, "")}`;
    }
  }
  return trimmed;
}

function validateSourceUrl(url: string): string {
  const normalized = normalizeSourceUrlInput(url);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("invalid_catalog_source_url");
  }
  const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal)) {
    throw new Error("catalog_source_url_must_be_https");
  }
  return normalized;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseCachedItems(raw: string | null): CatalogItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CatalogItem[]) : [];
  } catch {
    return [];
  }
}

function normalizeRegistryServers(
  source: CatalogSourceRecord,
  body: { servers?: Array<{ server?: Record<string, unknown> }> },
): CatalogItem[] {
  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const entry of body.servers ?? []) {
    const srv = entry?.server;
    if (!srv || typeof srv.name !== "string" || !Array.isArray(srv.remotes)) continue;
    const remote = (srv.remotes as Array<Record<string, unknown>>).find(
      (r) =>
        (r.type === "streamable-http" || r.type === "sse") &&
        typeof r.url === "string" &&
        r.url.startsWith("https://"),
    );
    if (!remote || typeof remote.url !== "string") continue;
    const key = remote.url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const headers = Array.isArray(remote.headers)
      ? (remote.headers as Array<Record<string, unknown>>)
      : [];
    const hasSecret = headers.some((h) => Boolean(h.isSecret || h.isRequired));
    const official = isOfficialRegistryEndpoint(srv.name, remote.url);
    const websiteUrl = typeof srv.websiteUrl === "string" ? srv.websiteUrl : undefined;
    const repoObj =
      srv.repository && typeof srv.repository === "object"
        ? (srv.repository as Record<string, unknown>)
        : undefined;
    const repoUrl = typeof repoObj?.url === "string" ? repoObj.url : undefined;
    const publisher =
      (srv.name.split("/")[0] ?? "").split(".").reverse().join(".") || hostOf(remote.url);
    const title =
      typeof srv.title === "string" && srv.title.trim()
        ? srv.title.trim()
        : srv.name.split("/").pop() || srv.name;
    items.push({
      id: `connector:${source.id}:${srv.name}`,
      slug: slugify(srv.name),
      kind: "connector",
      name: title,
      description: typeof srv.description === "string" ? srv.description.trim().slice(0, 240) : "",
      publisher,
      verified: official,
      official,
      categories: [canonicalizeCategory("MCP Registry")],
      sourceId: source.id,
      sourceLabel: source.label,
      ...(repoUrl ? { repoUrl } : {}),
      ...(websiteUrl ? { websiteUrl, docsUrl: websiteUrl } : repoUrl ? { docsUrl: repoUrl } : {}),
      connectorUrl: remote.url,
      authMode: hasSecret ? "headers" : remote.type === "sse" ? "sse" : "oauth",
    });
  }
  return items;
}

function resolveMarketplacePluginRepoUrl(
  rawSource: unknown,
  ownerRepoUrl: string,
  explicitRepoUrl?: unknown,
): string {
  if (typeof explicitRepoUrl === "string" && explicitRepoUrl.trim()) {
    return explicitRepoUrl.trim().replace(/\.git$/, "");
  }
  const cleanOwner = ownerRepoUrl.replace(/\.git$/, "").replace(/\/+$/, "");
  if (typeof rawSource === "string") {
    const trimmed = rawSource.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed.replace(/\.git$/, "").replace(/\/+$/, "");
    }
    const rel = trimmed.replace(/^\.\/+/, "").replace(/^\/+|\/+$/g, "");
    if (rel && cleanOwner.includes("github.com/")) {
      return `${cleanOwner}/tree/main/${rel}`;
    }
    return cleanOwner;
  }
  if (rawSource && typeof rawSource === "object") {
    const src = rawSource as Record<string, unknown>;
    const rawUrl = typeof src.url === "string" ? src.url.trim() : "";
    const rawRepo = typeof src.repo === "string" ? src.repo.trim().replace(/^\/+|\/+$/g, "") : "";
    const ref = (typeof src.ref === "string" && src.ref.trim()) || "main";
    const subPath =
      typeof src.path === "string"
        ? src.path
            .trim()
            .replace(/^\.\/+/, "")
            .replace(/^\/+|\/+$/g, "")
        : "";
    const baseUrl = rawUrl
      ? rawUrl.replace(/\.git$/, "").replace(/\/+$/, "")
      : rawRepo
        ? `https://github.com/${rawRepo}`
        : cleanOwner;
    if (subPath && baseUrl.includes("github.com/")) {
      return `${baseUrl}/tree/${ref}/${subPath}`;
    }
    if (baseUrl.includes("github.com/") && ref !== "main" && !baseUrl.includes("/tree/")) {
      return `${baseUrl}/tree/${ref}`;
    }
    return baseUrl;
  }
  return cleanOwner;
}

function normalizeMarketplacePlugins(
  source: CatalogSourceRecord,
  ownerRepoUrl: string,
  body: Record<string, unknown>,
): { items: CatalogItem[]; warningCount: number } {
  const list = Array.isArray(body.plugins)
    ? body.plugins
    : Array.isArray(body.items)
      ? body.items
      : [];
  const items: CatalogItem[] = [];
  let warningCount = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== "object") {
      warningCount += 1;
      continue;
    }
    const rec = raw as Record<string, unknown>;
    const rawName = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!rawName) {
      warningCount += 1;
      continue;
    }
    const slug = slugify(typeof rec.slug === "string" && rec.slug ? rec.slug : rawName);
    const name = humanizePluginName(rawName, slug);
    const repoUrl = resolveMarketplacePluginRepoUrl(rec.source, ownerRepoUrl, rec.repoUrl);
    const kind: CatalogItemKind =
      rec.kind === "connector" || rec.kind === "skill" || rec.kind === "plugin"
        ? rec.kind
        : "plugin";
    const categories = canonicalizeCategories(rec.categories ?? rec.category, "Other");
    const connectors = rec.mcpServers
      ? parseMcpJsonConnectors({ mcpServers: rec.mcpServers })
      : Array.isArray(rec.connectors)
        ? (rec.connectors as CatalogItem["connectors"])
        : undefined;
    items.push({
      id: `${kind}:${source.id}:${slug}`,
      slug,
      kind,
      name,
      description: typeof rec.description === "string" ? rec.description.trim() : "",
      ...(typeof rec.longDescription === "string" ? { longDescription: rec.longDescription } : {}),
      publisher:
        typeof rec.publisher === "string"
          ? rec.publisher
          : (extractAuthorName(rec.author) ?? source.label),
      verified: Boolean(rec.verified ?? source.id.startsWith("default:")),
      official: Boolean(rec.official ?? source.id.startsWith("default:")),
      categories,
      sourceId: source.id,
      sourceLabel: source.label,
      repoUrl,
      ...(typeof rec.version === "string" ? { version: rec.version } : {}),
      ...(typeof rec.docsUrl === "string" ? { docsUrl: rec.docsUrl } : {}),
      ...(typeof rec.websiteUrl === "string" ? { websiteUrl: rec.websiteUrl } : {}),
      ...(typeof rec.connectorUrl === "string" ? { connectorUrl: rec.connectorUrl } : {}),
      ...(connectors ? { connectors } : {}),
      ...(Array.isArray(rec.skills) ? { skills: rec.skills as CatalogItem["skills"] } : {}),
      ...(Array.isArray(rec.tryPrompts)
        ? { tryPrompts: rec.tryPrompts.filter((p): p is string => typeof p === "string") }
        : {}),
    });
  }
  return { items, warningCount };
}

export class CatalogStore {
  private readonly sql: SqlStorage;
  private readonly guards: Guards["Service"];
  private readonly env: Pick<Env, "GITHUB_TOKEN" | "COMPOSIO_API_KEY">;
  private readonly deps: CatalogStoreDeps;
  private readonly fetcher: typeof fetch;
  private onChange?: StoreChangeListener;
  private readonly toolkitToolsCache = new Map<
    string,
    { fetchedAt: number; tools: Array<{ name: string; slug?: string; description?: string }> }
  >();

  constructor(
    private readonly domain: DomainRuntime,
    sql: SqlStorage,
    guards: Guards["Service"],
    env: Pick<Env, "GITHUB_TOKEN" | "COMPOSIO_API_KEY">,
    deps: CatalogStoreDeps,
    fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {
    this.sql = sql;
    this.guards = guards;
    this.env = env;
    this.deps = deps;
    this.fetcher = fetcher;
    this.migrateParserVersion();
  }

  private migrateParserVersion(): void {
    try {
      const row = this.sql
        .exec("SELECT value FROM tock_meta WHERE key = 'catalog_parser_v'")
        .toArray()[0] as { value?: string } | undefined;
      if (row?.value === "2") return;
      this.sql.exec(
        "UPDATE tock_catalog_sources SET etag = NULL, last_fetched_at = NULL WHERE kind = 'github-marketplace'",
      );
      this.sql.exec(
        "INSERT OR REPLACE INTO tock_meta (key, value) VALUES ('catalog_parser_v', '2')",
      );
    } catch {
      // ignore if tables are not initialized yet in minimal unit-test mocks
    }
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  listSources(): CatalogSourceRecord[] {
    return this.listSourceRows().map(({ cachedJson: _cached, ...rec }) => rec);
  }

  private listSourceRows(): SourceRow[] {
    return this.sql
      .exec(`SELECT ${SOURCE_COLUMNS} FROM tock_catalog_sources ORDER BY id ASC`)
      .toArray()
      .map((r) => this.mapRow(r));
  }

  private getSourceRow(id: string): SourceRow | undefined {
    const row = this.sql
      .exec(`SELECT ${SOURCE_COLUMNS} FROM tock_catalog_sources WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  async addSource(input: {
    kind: CatalogSourceKind;
    label: string;
    url: string;
  }): Promise<CatalogSourceRecord & { itemCount: number }> {
    const url = validateSourceUrl(input.url);
    const label = input.label.trim();
    if (!label) throw new Error("catalog_source_label_required");
    const id = `src:${crypto.randomUUID().slice(0, 8)}`;
    const candidate: SourceRow = {
      id,
      kind: input.kind,
      label,
      url,
      enabled: true,
      etag: null,
      fetchedAt: null,
      lastError: null,
      commitSha: null,
      autoSync: false,
      warningCount: 0,
      cachedJson: null,
    };

    let result: FetchSourceResult;
    try {
      result = await this.fetchSourceResult(candidate, null);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = redactSecrets(rawMsg, [this.env.COMPOSIO_API_KEY, this.env.GITHUB_TOKEN]);
      throw new Error(
        `Could not find any plugins, skills, or marketplace.json at ${url} (${safeMsg}). Check the repository URL or branch.`,
      );
    }

    if (result.notModified || result.items.length === 0) {
      throw new Error(
        `Could not find any plugins, skills, or marketplace.json at ${url}. Check the repository URL or branch.`,
      );
    }

    const now = Date.now();
    this.sql.exec(
      `INSERT INTO tock_catalog_sources
        (id, kind, label, url, enabled, etag, cached_json, fetched_at, last_error, commit_sha, warning_count)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
      id,
      input.kind,
      label,
      url,
      result.etag,
      JSON.stringify(result.items),
      now,
      result.note ?? null,
      result.commitSha ?? null,
      result.warningCount ?? 0,
    );
    this.onChange?.({ action: "upsert", id });
    const { cachedJson: _cached, ...rec } = this.getSourceRow(id)!;
    return { ...rec, itemCount: result.items.length };
  }

  toggleSource(
    id: string,
    opts: boolean | { enabled?: boolean; autoSync?: boolean },
  ): CatalogSourceRecord {
    const existing = this.getSourceRow(id);
    if (!existing) throw new Error(`catalog_source_not_found:${id}`);
    const patch = typeof opts === "boolean" ? { enabled: opts } : opts;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    const nextAutoSync = patch.autoSync !== undefined ? patch.autoSync : Boolean(existing.autoSync);
    this.sql.exec(
      `UPDATE tock_catalog_sources SET enabled = ?, auto_sync = ? WHERE id = ?`,
      nextEnabled ? 1 : 0,
      nextAutoSync ? 1 : 0,
      id,
    );
    this.onChange?.({ action: "upsert", id });
    const { cachedJson: _cached, ...rec } = this.getSourceRow(id)!;
    return rec;
  }

  removeSource(id: string, uninstallPlugins = false): boolean {
    const deleted = deleteReturningChanged(
      this.sql,
      `DELETE FROM tock_catalog_sources WHERE id = ?`,
      id,
    );
    if (deleted) {
      if (uninstallPlugins && this.deps.uninstallPluginsBySource) {
        this.deps.uninstallPluginsBySource(id);
      }
      this.onChange?.({ action: "delete", id });
    }
    return deleted;
  }

  async refresh(sourceId?: string): Promise<{ refreshed: number; sources: CatalogSourceRecord[] }> {
    const targets = sourceId
      ? this.listSourceRows().filter((s) => s.id === sourceId)
      : this.listSourceRows().filter((s) => s.enabled);
    if (sourceId && targets.length === 0) {
      throw new Error(`catalog_source_not_found:${sourceId}`);
    }
    const settled = await runSettledBounded(targets, 4, (source) => this.fetchSource(source, true));
    const refreshed = settled.filter((r) => r.ok).length;
    this.onChange?.({ action: "refresh", id: sourceId ?? null });
    return { refreshed, sources: this.listSources() };
  }

  async explore(opts?: {
    query?: string;
    kind?: "all" | "connector" | "plugin" | "skill";
    category?: string;
    forceRefresh?: boolean;
  }): Promise<CatalogExploreResponse> {
    const now = Date.now();
    const hasComposioKey = Boolean(this.env.COMPOSIO_API_KEY?.trim());
    const enabledSources = this.listSourceRows().filter((s) => s.enabled);
    const stale = enabledSources.filter(
      (s) =>
        opts?.forceRefresh ||
        !s.cachedJson ||
        !s.fetchedAt ||
        now - s.fetchedAt > CATALOG_TTL_MS ||
        (s.kind === "composio-toolkits" && hasComposioKey && Boolean(s.lastError)),
    );
    if (stale.length > 0) {
      await runSettledBounded(stale, 4, (source) => this.fetchSource(source, !opts?.forceRefresh));
    }

    const freshRows = this.listSourceRows();
    const mcpViews = this.deps.listMcpViews();
    const composioCandidateSlugs: string[] = [];
    for (const row of freshRows) {
      if (!row.enabled || row.kind !== "composio-toolkits") continue;
      for (const item of parseCachedItems(row.cachedJson)) {
        if (item.id.startsWith("composio:")) composioCandidateSlugs.push(item.slug);
        if (composioCandidateSlugs.length >= 12) break;
      }
    }
    const syncedComposio =
      composioCandidateSlugs.length > 0 && this.deps.syncComposioConnectedToolkits
        ? await this.deps
            .syncComposioConnectedToolkits(composioCandidateSlugs)
            .catch(() => this.deps.listConnectedComposioToolkits?.() ?? [])
        : (this.deps.listConnectedComposioToolkits?.() ?? []);
    const composioConnected = new Set(syncedComposio.map((s) => s.toLowerCase()));
    const plugins = this.deps.listPlugins();
    const skills = this.deps.listSkills();
    const pluginBySlug = new Map(plugins.map((p) => [p.slug, p]));
    const skillByName = new Map(skills.map((s) => [s.name, s]));

    const annotateItem = (rawItem: CatalogItem): CatalogItem => {
      const item: CatalogItem = {
        ...rawItem,
        name:
          rawItem.kind === "plugin" || rawItem.kind === "skill"
            ? humanizePluginName(rawItem.name, rawItem.slug)
            : rawItem.name,
        categories: canonicalizeCategories(rawItem.categories),
      };
      if (item.kind === "connector" && item.connectorUrl) {
        if (item.id.startsWith("composio:")) {
          const hub = mcpViews.find((v) => sameEndpoint(v.url, COMPOSIO_CONNECT_MCP_URL));
          return {
            ...item,
            connected: Boolean(
              hub && hub.enabled && composioConnected.has(item.slug.toLowerCase()),
            ),
            enabled: hub?.enabled,
          };
        }
        const match = mcpViews.find((v) => sameEndpoint(v.url, item.connectorUrl!));
        return {
          ...item,
          connected: Boolean(match && match.enabled),
          enabled: match?.enabled,
        };
      }
      if (item.kind === "plugin") {
        const match = pluginBySlug.get(item.slug);
        return {
          ...item,
          installed: Boolean(match),
          enabled: match?.enabled,
        };
      }
      if (item.kind === "skill") {
        const match =
          skillByName.get(item.slug) ?? skillByName.get(rawItem.name) ?? skillByName.get(item.name);
        return {
          ...item,
          installed: Boolean(match),
          enabled: match?.enabled,
        };
      }
      return item;
    };

    const allItems: CatalogItem[] = [];
    const seenItemIds = new Set<string>();
    for (const row of freshRows) {
      if (!row.enabled) continue;
      for (const item of parseCachedItems(row.cachedJson)) {
        if (item.id === "composio:composio") continue;
        if (seenItemIds.has(item.id)) continue;
        seenItemIds.add(item.id);
        allItems.push(annotateItem(item));
      }
    }

    const trimmedQuery = opts?.query?.trim() ?? "";
    const q = trimmedQuery.toLowerCase();
    const kindFilter = opts?.kind && opts.kind !== "all" ? opts.kind : null;
    const categoryFilter = opts?.category?.trim() ?? "";

    const liveMatchedIds = new Set<string>();
    if (trimmedQuery && (!kindFilter || kindFilter === "connector") && hasComposioKey) {
      const composioSources = freshRows.filter((r) => r.enabled && r.kind === "composio-toolkits");
      if (composioSources.length > 0) {
        const liveLists = await runSettledBounded(composioSources, 2, (source) =>
          this.searchComposioToolkits(source, trimmedQuery),
        );
        for (const res of liveLists) {
          if (!res.ok) continue;
          for (const item of res.value) {
            liveMatchedIds.add(item.id);
            if (seenItemIds.has(item.id)) continue;
            seenItemIds.add(item.id);
            allItems.push(annotateItem(item));
          }
        }
      }
    }

    const categoryMap = new Map<string, string>();
    for (const item of allItems) {
      for (const cat of item.categories) {
        const key = cat.toLowerCase();
        if (!categoryMap.has(key)) categoryMap.set(key, cat);
      }
    }

    const filtered = allItems.filter((item) => {
      if (kindFilter && item.kind !== kindFilter) return false;
      if (
        categoryFilter &&
        !item.categories.some((c) => matchesCategoryFilter(c, categoryFilter))
      ) {
        return false;
      }
      if (q && !liveMatchedIds.has(item.id)) {
        const hay =
          `${item.name} ${item.slug} ${item.description} ${item.publisher} ${item.categories.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return {
      items: filtered,
      categories: [...categoryMap.values()].sort((a, b) => a.localeCompare(b)),
      sources: freshRows.map(({ cachedJson: _c, ...rec }) => rec),
      managedHubs: [...MANAGED_HUBS],
      fetchedAt: Date.now(),
    };
  }

  private async fetchSourceResult(
    source: SourceRow,
    etagToSend: string | null,
  ): Promise<FetchSourceResult> {
    switch (source.kind) {
      case "mcp-registry":
        return await this.fetchMcpRegistry(source, etagToSend);
      case "github-marketplace":
        return await this.fetchGitHubMarketplace(source, etagToSend);
      case "github-skills":
        return await this.fetchGitHubSkills(source, etagToSend);
      case "manifest-url":
        return await this.fetchManifestUrl(source, etagToSend);
      case "composio-toolkits":
        return await this.fetchComposioToolkits(source);
    }
  }

  private async fetchSource(source: SourceRow, useEtag: boolean): Promise<void> {
    const now = Date.now();
    try {
      const etagToSend = useEtag ? source.etag : null;
      const result = await this.fetchSourceResult(source, etagToSend);
      if (result.notModified) {
        this.sql.exec(
          `UPDATE tock_catalog_sources
           SET fetched_at = ?, last_error = NULL, etag = COALESCE(?, etag), commit_sha = COALESCE(?, commit_sha), warning_count = COALESCE(?, warning_count)
           WHERE id = ?`,
          now,
          result.etag,
          result.commitSha ?? null,
          result.warningCount ?? null,
          source.id,
        );
      } else {
        this.sql.exec(
          `UPDATE tock_catalog_sources
           SET etag = ?, cached_json = ?, fetched_at = ?, last_error = ?, commit_sha = COALESCE(?, commit_sha), warning_count = ?
           WHERE id = ?`,
          result.etag,
          JSON.stringify(result.items),
          now,
          result.note ?? null,
          result.commitSha ?? null,
          result.warningCount ?? 0,
          source.id,
        );
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = redactSecrets(rawMsg, [this.env.COMPOSIO_API_KEY, this.env.GITHUB_TOKEN]);
      this.sql.exec(
        `UPDATE tock_catalog_sources SET last_error = ?, warning_count = MAX(1, warning_count) WHERE id = ?`,
        safeMsg.slice(0, 500),
        source.id,
      );
      throw safeMsg === rawMsg ? err : new Error(safeMsg);
    }
  }

  private async fetchMcpRegistry(
    source: SourceRow,
    etag: string | null,
  ): Promise<
    | { notModified: true; etag: string | null }
    | { notModified: false; items: CatalogItem[]; etag: string | null }
  > {
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed)
      throw new Error("subrequest_budget_exceeded");
    const sep = source.url.includes("?") ? "&" : "?";
    const res = await this.fetcher(`${source.url}${sep}limit=50`, {
      headers: {
        accept: "application/json",
        "user-agent": "kiko-agent",
        ...(etag ? { "if-none-match": etag } : {}),
      },
      signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
    });
    if (res.status === 304) return { notModified: true, etag: res.headers.get("etag") };
    if (!res.ok) throw new Error(`mcp_registry_http_${res.status}`);
    const body = (await res.json()) as { servers?: Array<{ server?: Record<string, unknown> }> };
    return {
      notModified: false,
      items: normalizeRegistryServers(source, body),
      etag: res.headers.get("etag"),
    };
  }

  private async fetchGitHubCommitSha(
    owner: string,
    repo: string,
    ref: string,
  ): Promise<string | null> {
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) return null;
    try {
      const res = await this.fetcher(
        `https://api.github.com/repos/${owner}/${repo}/commits/${ref}`,
        {
          headers: githubHeaders(this.env),
          signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
        },
      );
      if (!res.ok) return null;
      const body = (await res.json()) as { sha?: unknown };
      return typeof body.sha === "string" && body.sha.trim() ? body.sha.trim() : null;
    } catch {
      return null;
    }
  }

  private async fetchGitHubMarketplace(
    source: SourceRow,
    etag: string | null,
  ): Promise<FetchSourceResult> {
    const gh = parseGitHubRepoUrl(source.url);
    if (!gh) throw new Error("invalid_github_marketplace_url");
    const commitSha = await this.fetchGitHubCommitSha(gh.owner, gh.repo, gh.ref);
    const basePrefix = gh.subpath ? `${gh.subpath}/` : "";
    const rawRoot = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.ref}/${basePrefix}`;

    for (const candidate of [
      ".claude-plugin/marketplace.json",
      ".cursor-plugin/marketplace.json",
    ] as const) {
      if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed)
        throw new Error("subrequest_budget_exceeded");
      const res = await this.fetcher(`${rawRoot}${candidate}`, {
        headers: {
          accept: "application/json",
          "user-agent": "kiko-agent",
          ...(etag ? { "if-none-match": etag } : {}),
        },
        signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      });
      if (res.status === 304)
        return { notModified: true, etag: res.headers.get("etag"), commitSha };
      if (res.ok) {
        const body = (await res.json()) as Record<string, unknown>;
        const normalized = normalizeMarketplacePlugins(source, source.url, body);
        return {
          notModified: false,
          items: normalized.items,
          etag: res.headers.get("etag"),
          commitSha,
          warningCount: normalized.warningCount,
        };
      }
      if (res.status !== 404) {
        throw new Error(`github_marketplace_http_${res.status}`);
      }
    }

    // Check if the URL itself points to a single plugin subfolder or single-plugin repo.
    const pluginManifestCandidates = [
      ".claude-plugin/plugin.json",
      ".cursor-plugin/plugin.json",
      ".yuki-plugin/plugin.json",
      "plugin.json",
    ] as const;

    for (const candidate of pluginManifestCandidates) {
      if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed)
        throw new Error("subrequest_budget_exceeded");
      const pRes = await this.fetcher(`${rawRoot}${candidate}`, {
        headers: {
          accept: "application/json",
          "user-agent": "kiko-agent",
          ...(etag ? { "if-none-match": etag } : {}),
        },
        signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      });
      if (pRes.status === 304)
        return { notModified: true, etag: pRes.headers.get("etag"), commitSha };
      if (pRes.status === 404) continue;
      if (!pRes.ok) throw new Error(`github_marketplace_plugin_http_${pRes.status}`);
      const manifest = (await pRes.json()) as Record<string, unknown>;
      const fallbackSlug = gh.subpath ? (gh.subpath.split("/").pop() ?? gh.repo) : gh.repo;
      const rawName =
        typeof manifest.name === "string" && manifest.name.trim()
          ? manifest.name.trim()
          : fallbackSlug;
      const slug = slugify(
        typeof manifest.slug === "string" && manifest.slug.trim()
          ? manifest.slug.trim()
          : rawName || fallbackSlug,
      );
      const connectors = manifest.mcpServers
        ? parseMcpJsonConnectors({ mcpServers: manifest.mcpServers })
        : undefined;
      const item: CatalogItem = {
        id: `plugin:${source.id}:${slug}`,
        slug,
        kind: "plugin",
        name: humanizePluginName(rawName, slug),
        description: typeof manifest.description === "string" ? manifest.description.trim() : "",
        publisher: extractAuthorName(manifest.author) ?? gh.owner,
        verified: source.id.startsWith("default:"),
        official: source.id.startsWith("default:"),
        categories: canonicalizeCategories(manifest.categories ?? manifest.category, "Other"),
        sourceId: source.id,
        sourceLabel: source.label,
        repoUrl: source.url,
        ...(typeof manifest.version === "string" && manifest.version.trim()
          ? { version: manifest.version.trim() }
          : {}),
        ...(connectors && connectors.length > 0 ? { connectors } : {}),
      };
      return {
        notModified: false,
        items: [item],
        etag: pRes.headers.get("etag"),
        commitSha,
        warningCount: 0,
      };
    }

    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed)
      throw new Error("subrequest_budget_exceeded");
    const contentsPath = gh.subpath ? `/${gh.subpath}` : "";
    const apiRes = await this.fetcher(
      `https://api.github.com/repos/${gh.owner}/${gh.repo}/contents${contentsPath}?ref=${gh.ref}`,
      {
        headers: githubHeaders(this.env, etag),
        signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      },
    );
    if (apiRes.status === 304)
      return { notModified: true, etag: apiRes.headers.get("etag"), commitSha };
    if (!apiRes.ok) throw new Error(`github_marketplace_http_${apiRes.status}`);
    const entries = (await apiRes.json()) as Array<{ name: string; type: string }>;
    const dirs = Array.isArray(entries)
      ? entries.filter((e) => e.type === "dir" && !e.name.startsWith(".")).slice(0, 12)
      : [];
    const items: CatalogItem[] = [];
    let warningCount = 0;
    const fetched = await runBounded(dirs, 4, async (dir) => {
      for (const candidate of pluginManifestCandidates) {
        if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
          throw new Error("subrequest_budget_exceeded");
        }
        const pRes = await this.fetcher(`${rawRoot}${dir.name}/${candidate}`, {
          headers: { "user-agent": "kiko-agent" },
          signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
        });
        if (pRes.status === 404) continue;
        if (!pRes.ok) throw new Error(`github_marketplace_plugin_http_${pRes.status}`);
        try {
          const manifest = (await pRes.json()) as Record<string, unknown>;
          return { dir: dir.name, manifest };
        } catch {
          warningCount += 1;
          return null;
        }
      }
      return null;
    });
    for (const hit of fetched) {
      if (!hit) continue;
      const slug = slugify(hit.dir);
      const rawName =
        typeof hit.manifest.name === "string" && hit.manifest.name.trim()
          ? hit.manifest.name.trim()
          : hit.dir;
      items.push({
        id: `plugin:${source.id}:${slug}`,
        slug,
        kind: "plugin",
        name: humanizePluginName(rawName, slug),
        description: typeof hit.manifest.description === "string" ? hit.manifest.description : "",
        publisher: extractAuthorName(hit.manifest.author) ?? gh.owner,
        verified: source.id.startsWith("default:"),
        official: source.id.startsWith("default:"),
        categories: canonicalizeCategories(
          hit.manifest.categories ?? hit.manifest.category,
          "Other",
        ),
        sourceId: source.id,
        sourceLabel: source.label,
        repoUrl: `https://github.com/${gh.owner}/${gh.repo}/tree/${gh.ref}/${basePrefix}${hit.dir}`,
        ...(typeof hit.manifest.version === "string" ? { version: hit.manifest.version } : {}),
      });
    }
    return { notModified: false, items, etag: apiRes.headers.get("etag"), commitSha, warningCount };
  }

  private async fetchGitHubSkills(
    source: SourceRow,
    etag: string | null,
  ): Promise<FetchSourceResult> {
    const gh = parseGitHubRepoUrl(source.url);
    if (!gh) throw new Error("invalid_github_skills_url");
    const commitSha = await this.fetchGitHubCommitSha(gh.owner, gh.repo, gh.ref);
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed)
      throw new Error("subrequest_budget_exceeded");
    const listUrl = `https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/${gh.subpath || "skills"}?ref=${gh.ref}`;
    const listRes = await this.fetcher(listUrl, {
      headers: githubHeaders(this.env, etag),
      signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
    });
    if (listRes.status === 304)
      return { notModified: true, etag: listRes.headers.get("etag"), commitSha };
    if (!listRes.ok) throw new Error(`github_skills_http_${listRes.status}`);
    const entries = (await listRes.json()) as Array<{ name: string; type: string; path: string }>;
    const dirs = Array.isArray(entries) ? entries.filter((e) => e.type === "dir").slice(0, 16) : [];
    let warningCount = 0;
    const loaded = await runBounded(dirs, 4, async (dir) => {
      if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
        throw new Error("subrequest_budget_exceeded");
      }
      const rawUrl = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${gh.ref}/${dir.path}/SKILL.md`;
      const res = await this.fetcher(rawUrl, {
        headers: { "user-agent": "kiko-agent" },
        signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      });
      if (res.status === 404) {
        warningCount += 1;
        return null;
      }
      if (!res.ok) throw new Error(`github_skills_file_http_${res.status}`);
      const bodyMd = await res.text();
      let name = dir.name;
      let description = "";
      let rawCategory: unknown;
      try {
        const fm = parseFrontmatter(bodyMd);
        if (fm.name) name = fm.name;
        if (fm.description) description = fm.description;
        rawCategory = fm.fields.categories ?? fm.fields.category;
      } catch {
        warningCount += 1;
      }
      const slug = slugify(name);
      const item: CatalogItem = {
        id: `skill:${source.id}:${slug}`,
        slug,
        kind: "skill",
        name,
        description,
        publisher: gh.owner,
        verified: source.id.startsWith("default:"),
        official: source.id.startsWith("default:"),
        categories: canonicalizeCategories(rawCategory, "Other"),
        sourceId: source.id,
        sourceLabel: source.label,
        repoUrl: `https://github.com/${gh.owner}/${gh.repo}/tree/${gh.ref}/${dir.path}`,
        files: { "SKILL.md": bodyMd.slice(0, 64_000) },
      };
      return item;
    });
    return {
      notModified: false,
      items: loaded.filter((x): x is CatalogItem => x !== null),
      etag: listRes.headers.get("etag"),
      commitSha,
      warningCount,
    };
  }

  private async fetchManifestUrl(
    source: SourceRow,
    etag: string | null,
  ): Promise<FetchSourceResult> {
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed)
      throw new Error("subrequest_budget_exceeded");
    const res = await this.fetcher(source.url, {
      headers: {
        accept: "application/json",
        "user-agent": "kiko-agent",
        ...(etag ? { "if-none-match": etag } : {}),
      },
      signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
    });
    if (res.status === 304) return { notModified: true, etag: res.headers.get("etag") };
    if (!res.ok) throw new Error(`manifest_http_${res.status}`);
    const body = (await res.json()) as Record<string, unknown>;
    const normalized = normalizeMarketplacePlugins(source, source.url, body);
    return {
      notModified: false,
      items: normalized.items,
      etag: res.headers.get("etag"),
      warningCount: normalized.warningCount,
    };
  }

  private async fetchComposioToolkits(source: SourceRow): Promise<FetchSourceResult> {
    const apiKey = this.env.COMPOSIO_API_KEY?.trim();
    if (!apiKey) {
      return {
        notModified: false,
        items: [],
        etag: null,
        note: "COMPOSIO_API_KEY not configured; set it in Worker secrets to browse Composio Toolkits.",
      };
    }

    const items: CatalogItem[] = [];
    const seenIds = new Set<string>();
    let cursor: string | null = null;

    for (let page = 0; page < COMPOSIO_MAX_PAGES; page += 1) {
      if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) {
        throw new Error("subrequest_budget_exceeded");
      }
      // Hardcoded Composio API host: never attach COMPOSIO_API_KEY to a
      // DB/configured source URL, and never follow redirects with the key.
      const pageUrl = cursor
        ? `${COMPOSIO_TOOLKITS_URL}?limit=100&sort_by=usage&cursor=${encodeURIComponent(cursor)}`
        : `${COMPOSIO_TOOLKITS_URL}?limit=100&sort_by=usage`;
      const res = await this.fetcher(pageUrl, {
        headers: {
          accept: "application/json",
          "user-agent": "kiko-agent",
          "x-api-key": apiKey,
        },
        redirect: "error",
        signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`composio_toolkits_http_${res.status}`);
      const body = (await res.json()) as ComposioToolkitsApiResponse;
      for (const item of normalizeComposioToolkits(source, body)) {
        if (seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        items.push(item);
      }
      cursor =
        typeof body.next_cursor === "string" && body.next_cursor.trim()
          ? body.next_cursor.trim()
          : null;
      if (!cursor) break;
    }

    return {
      notModified: false,
      items,
      etag: null,
    };
  }

  async fetchItemTools(
    itemId: string,
  ): Promise<Array<{ name: string; slug?: string; description?: string }>> {
    if (!itemId.startsWith("composio:")) return [];
    const slug = itemId.slice("composio:".length).trim().toLowerCase();
    if (!slug) return [];

    const now = Date.now();
    const cached = this.toolkitToolsCache.get(slug);
    if (cached && now - cached.fetchedAt < CATALOG_TTL_MS) {
      return cached.tools;
    }

    const apiKey = this.env.COMPOSIO_API_KEY?.trim();
    if (!apiKey) return [];
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) return cached?.tools ?? [];

    const url = `https://backend.composio.dev/api/v3.1/tools?toolkit_slug=${encodeURIComponent(slug)}&limit=60`;
    try {
      const res = await this.fetcher(url, {
        headers: {
          accept: "application/json",
          "user-agent": "kiko-agent",
          "x-api-key": apiKey,
        },
        redirect: "error",
        signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return cached?.tools ?? [];

      const body = (await res.json()) as { items?: unknown };
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const tools: Array<{ name: string; slug?: string; description?: string }> = [];
      for (const raw of rawItems) {
        if (!raw || typeof raw !== "object") continue;
        const rec = raw as Record<string, unknown>;
        const toolSlug = typeof rec.slug === "string" ? rec.slug.trim() : "";
        const toolName = typeof rec.name === "string" ? rec.name.trim() : "";
        const description =
          typeof rec.description === "string" ? rec.description.trim().slice(0, 260) : "";
        if (!toolName && !toolSlug) continue;
        tools.push({
          name: toolName || toolSlug,
          ...(toolSlug ? { slug: toolSlug } : {}),
          ...(description ? { description } : {}),
        });
      }
      this.toolkitToolsCache.set(slug, { fetchedAt: now, tools });
      return tools;
    } catch {
      return cached?.tools ?? [];
    }
  }

  private async searchComposioToolkits(source: SourceRow, query: string): Promise<CatalogItem[]> {
    const apiKey = this.env.COMPOSIO_API_KEY?.trim();
    if (!apiKey) return [];
    if (!this.domain.runSync(this.guards.recordSubrequest(1)).allowed) return [];
    const searchUrl = `${COMPOSIO_TOOLKITS_URL}?search=${encodeURIComponent(query)}&limit=40&sort_by=usage`;
    const res = await this.fetcher(searchUrl, {
      headers: {
        accept: "application/json",
        "user-agent": "kiko-agent",
        "x-api-key": apiKey,
      },
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const body = (await res.json()) as ComposioToolkitsApiResponse;
    return normalizeComposioToolkits(source, body);
  }

  private mapRow(r: Record<string, SqlStorageValue>): SourceRow {
    const rawKind = String(r.kind);
    const kind: CatalogSourceKind =
      rawKind === "mcp-registry" ||
      rawKind === "github-marketplace" ||
      rawKind === "github-skills" ||
      rawKind === "manifest-url" ||
      rawKind === "composio-toolkits"
        ? rawKind
        : "manifest-url";
    return {
      id: String(r.id),
      kind,
      label: String(r.label),
      url: String(r.url),
      enabled: Number(r.enabled) === 1,
      etag: r.etag ? String(r.etag) : null,
      fetchedAt: r.fetched_at === null || r.fetched_at === undefined ? null : Number(r.fetched_at),
      lastError: r.last_error ? String(r.last_error) : null,
      commitSha: r.commit_sha ? String(r.commit_sha) : null,
      autoSync: Number(r.auto_sync ?? 0) === 1,
      warningCount: Number(r.warning_count ?? 0),
      cachedJson: r.cached_json ? String(r.cached_json) : null,
    };
  }
}
