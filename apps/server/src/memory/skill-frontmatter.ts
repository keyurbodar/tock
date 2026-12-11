import * as Predicate from "effect/Predicate";
import { parseSkill, parseSkillName } from "agents/skills";
import * as Yaml from "effect/encoding/Yaml";
import * as Result from "effect/Result";

export interface ParsedSkillFrontmatter {
  readonly name?: string;
  readonly description?: string;
  readonly fields: Record<string, unknown>;
  readonly body: string;
}

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

const EMPTY_FRONTMATTER_RE = /^---[ \t]*\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

/** Any canonical prefixed ULID (e.g. `skl_…`, `plg_…`) stored verbatim as a name. */
const PREFIXED_ID_RE = /^[a-z]+_[0-9A-HJKMNP-TV-Z]{26}$/;

export function isPrefixedId(value: string): boolean {
  return PREFIXED_ID_RE.test(value);
}

export function slugifySkillName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-|-$/g, "");
}

/** A SKILL.md's frontmatter, or why its YAML is not a mapping. */
function decodeFrontmatter(md: string): Result.Result<ParsedSkillFrontmatter, string> {
  const emptyMatch = EMPTY_FRONTMATTER_RE.exec(md);
  if (emptyMatch) return Result.succeed({ fields: {}, body: emptyMatch[1] ?? "" });
  const m = FRONTMATTER_RE.exec(md);
  if (!m) return Result.succeed({ fields: {}, body: md });
  const body = m[2] ?? "";
  const outcome = Yaml.parse(m[1] ?? "");
  if (Result.isFailure(outcome))
    return Result.fail(`invalid_skill_frontmatter:${outcome.failure.message}`);
  const parsed = outcome.success;
  if (parsed === null || parsed === undefined) return Result.succeed({ fields: {}, body });
  if (!Predicate.isObject(parsed)) return Result.fail("invalid_skill_frontmatter:expected_mapping");
  const spec = parseSkill(md);
  if (spec.ok) {
    return Result.succeed({
      name: spec.value.name,
      description: spec.value.description,
      fields: parsed,
      body: spec.value.body,
    });
  }
  const rawName = typeof parsed.name === "string" ? parsed.name.trim() || undefined : undefined;
  const specName = rawName ? parseSkillName(rawName) : null;
  const name = specName && specName.ok ? specName.value : rawName;
  const description =
    typeof parsed.description === "string" ? parsed.description.trim() || undefined : undefined;
  return Result.succeed({ name, description, fields: parsed, body });
}

/** The frontmatter of a SKILL.md the owner is saving; invalid YAML is refused with its reason. */
export function parseFrontmatter(md: string): ParsedSkillFrontmatter {
  const decoded = decodeFrontmatter(md);
  if (Result.isFailure(decoded)) throw new Error(decoded.failure);
  return decoded.success;
}

/** The frontmatter of an upstream or uploaded file, or undefined when it does not parse (the caller falls back). */
export const frontmatterOrUndefined = (md: string): ParsedSkillFrontmatter | undefined =>
  Result.getOrUndefined(decodeFrontmatter(md));

export function parseGitHubSkillTarget(
  input: string,
): { owner: string; repo: string; ref: string; path: string } | null {
  const cleaned = input
    .trim()
    .replace(/^npx\s+skills\s+add\s+/, "")
    .trim();
  const skillFlag = cleaned.match(/--skill\s+([a-zA-Z0-9_.-]+)/)?.[1];
  const urlMatch = cleaned.match(
    /github\.com\/([^/\s]+)\/([^/\s#?]+)(?:\/tree\/([^/\s]+)\/([^\s#?]+))?/,
  );
  if (urlMatch) {
    const owner = urlMatch[1]!;
    const repo = urlMatch[2]!.replace(/\.git$/, "");
    const ref = urlMatch[3] || "main";
    const path = urlMatch[4] || (skillFlag ? `skills/${skillFlag}` : "");
    return { owner, repo, ref, path: path.replace(/\/$/, "") };
  }
  const shortMatch = cleaned.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)(?:\/([^\s]+))?/);
  if (shortMatch) {
    return {
      owner: shortMatch[1]!,
      repo: shortMatch[2]!,
      ref: "main",
      path: (shortMatch[3] || (skillFlag ? `skills/${skillFlag}` : "")).replace(/\/$/, ""),
    };
  }
  return null;
}
