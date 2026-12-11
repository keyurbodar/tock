import type { ArtifactRecord } from "@kiko/protocol";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { publicUrl, readCappedStream } from "../lib/http.js";
import { getFollowingPublicRedirects } from "../lib/public-fetch.js";
import { formulasOf, isPlainRecord, sourcesOf, type ArtifactSourceSpec } from "./artifact-model.js";
import { Workspace } from "./Workspace.js";

const MAX_SOURCE_HTTP_BYTES = 2 * 1024 * 1024;
const SOURCE_TIMEOUT = Duration.seconds(20);

/** A data source the evaluation could not read. */
export class ArtifactSourceFailed extends Schema.TaggedError<ArtifactSourceFailed>()("ArtifactSourceFailed", {
  reason: Schema.Literals(["disallowed_url", "http", "too_large", "unreachable", "timeout", "invalid_json", "invalid_path"]),
  sourceId: Schema.String,
  status: Schema.optional(Schema.Number),
}) {
  override get message(): string {
    return this.reason === "http"
      ? `artifact_source_http_${this.status}:${this.sourceId}`
      : `artifact_source_${this.reason}:${this.sourceId}`;
  }
}

/** A formula the sandbox rejected or could not run. */
export class ArtifactFormulaFailed extends Schema.TaggedError<ArtifactFormulaFailed>()("ArtifactFormulaFailed", {
  detail: Schema.String,
}) {
  override get message(): string {
    return `artifact_formula_failed:${this.detail}`;
  }
}

/** Runs one formula's code with its params (source data, data so far, the artifact's identity) and returns its value. */
export type FormulaRunner = (
  code: string,
  params: Record<string, unknown>,
) => Effect.Effect<unknown, ArtifactFormulaFailed>;

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** Text that parses as JSON becomes that value; anything else stays text. */
const jsonOrText = (text: string): unknown => Option.getOrElse(decodeJson(text), () => text);

/**
 * Recomputes an artifact's manifest data: its stored data, overlaid with fresh source data (inline values, workspace
 * files, public URLs), overlaid with formula results.
 */
export const makeEvaluate = Effect.gen(function* () {
  const workspace = yield* Workspace;
  const http = yield* HttpClient.HttpClient;

  const fetchSource = Effect.fnUntraced(function* (source: ArtifactSourceSpec, rawUrl: string) {
    const failed = (reason: ArtifactSourceFailed["reason"], status?: number) =>
      new ArtifactSourceFailed({ reason, sourceId: source.id, ...(status === undefined ? {} : { status }) });
    const url = publicUrl(rawUrl);
    if (!url) return yield* failed("disallowed_url");
    const body = yield* Effect.gen(function* () {
      const fetched = yield* getFollowingPublicRedirects(http, url, { ...source.headers });
      if (!fetched.ok) return yield* failed("disallowed_url", fetched.status);
      const { response } = fetched;
      if (response.status < 200 || response.status >= 300) return yield* failed("http", response.status);
      const bytes = yield* readCappedStream(response.stream, MAX_SOURCE_HTTP_BYTES);
      if (bytes === null) return yield* failed("too_large");
      return { text: new TextDecoder().decode(bytes), json: (response.headers["content-type"] ?? "").includes("json") };
    }).pipe(
      Effect.catchTag("HttpClientError", () => Effect.fail(failed("unreachable"))),
      Effect.timeoutOrElse({ duration: SOURCE_TIMEOUT, orElse: () => Effect.fail(failed("timeout")) }),
    );
    const parsed = decodeJson(body.text);
    if (body.json && Option.isNone(parsed)) return yield* failed("invalid_json");
    return Option.getOrElse(parsed, (): unknown => body.text);
  });

  const evaluateSources = Effect.fnUntraced(function* (sources: readonly ArtifactSourceSpec[]) {
    const out: Record<string, unknown> = {};
    for (const source of sources) {
      if (!source || typeof source.id !== "string" || !source.id) continue;
      if (source.kind === "inline") {
        out[source.id] = source.data;
      } else if (source.kind === "workspace" && source.path) {
        const raw = yield* workspace
          .read(source.path)
          .pipe(Effect.mapError(() => new ArtifactSourceFailed({ reason: "invalid_path", sourceId: source.id })));
        if (raw !== null) out[source.id] = jsonOrText(raw);
      } else if (source.kind === "http" && source.url) {
        out[source.id] = yield* fetchSource(source, source.url);
      }
    }
    return out;
  });

  return Effect.fnUntraced(function* (artifact: ArtifactRecord, runFormula: FormulaRunner) {
    const sources = yield* evaluateSources(sourcesOf(artifact.manifest));
    const computed: Record<string, unknown> = {};
    for (const formula of formulasOf(artifact.manifest)) {
      if (!formula || typeof formula.id !== "string" || !formula.id || typeof formula.code !== "string") continue;
      computed[formula.id] = yield* runFormula(formula.code, {
        sources,
        data: { ...sources, ...computed },
        artifact: { id: artifact.id, slug: artifact.slug, title: artifact.title, kind: artifact.kind },
      });
    }
    const stored = isPlainRecord(artifact.manifest.data) ? artifact.manifest.data : {};
    return { ...artifact.manifest, data: { ...stored, ...sources, ...computed } };
  });
});
