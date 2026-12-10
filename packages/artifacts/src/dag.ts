import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type { FormulaNode, ProvenanceEntry, ProvenanceMap, SourceSpec } from "./schema";

const utf8Encoder = new TextEncoder();

export class ArtifactDagCycleError extends Schema.TaggedError<
  ArtifactDagCycleError,
  { readonly brand: unique symbol }
>()(
  "ArtifactDagCycleError",
  {
    cycle: Schema.Array(Schema.String),
  },
) {
  override get message(): string {
    return `Cycle detected in artifact formula DAG: ${this.cycle.join(" -> ")}`;
  }
}

export interface RunArtifactDagOptions<ESource = Error, EFormula = Error> {
  readonly sources: readonly SourceSpec[];
  readonly formulas: readonly FormulaNode[];
  readonly previous?: ProvenanceMap;
  readonly loadSource: (
    source: SourceSpec,
  ) => Effect.Effect<readonly Record<string, unknown>[], ESource>;
  readonly evalFormula: (
    formula: FormulaNode,
    args: readonly (readonly Record<string, unknown>[])[],
  ) => Effect.Effect<readonly Record<string, unknown>[], EFormula>;
  readonly concurrency?: number;
}

function stableSerializeInner(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  if (value === undefined) return '"__undefined__"';
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return '"__NaN__"';
    if (value === Number.POSITIVE_INFINITY) return '"__Infinity__"';
    if (value === Number.NEGATIVE_INFINITY) return '"__-Infinity__"';
    return String(value);
  }
  if (typeof value === "bigint") return `"${value.toString()}n"`;
  if (typeof value === "string") return JSON.stringify(value);
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? '"__InvalidDate__"'
      : JSON.stringify(value.toISOString());
  }
  if (typeof value === "object") {
    if (seen.has(value)) return '"__circular__"';
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return `[${value.map((item) => stableSerializeInner(item, seen)).join(",")}]`;
      }
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      const parts: string[] = [];
      for (const key of keys) {
        const entry = record[key];
        if (entry === undefined) continue;
        parts.push(`${JSON.stringify(key)}:${stableSerializeInner(entry, seen)}`);
      }
      return `{${parts.join(",")}}`;
    } finally {
      seen.delete(value);
    }
  }
  return JSON.stringify(String(value));
}

export function stableSerialize(value: unknown): string {
  return stableSerializeInner(value, new Set());
}

export async function hashNode(payload: unknown): Promise<string> {
  const bytes = utf8Encoder.encode(stableSerialize(payload));
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Hex.encode(new Uint8Array(digest));
}

function hashNodeEffect(payload: unknown): Effect.Effect<string> {
  return Effect.promise(() => hashNode(payload));
}

function extractColumns(rows: readonly Record<string, unknown>[]): string[] {
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      seen.add(key);
    }
  }
  return Array.from(seen);
}

function formatCauseError(cause: Cause.Cause<unknown>): string {
  for (const reason of cause.reasons) {
    if (Cause.isFailReason(reason)) {
      const err = reason.error;
      if (err instanceof Error) return err.message;
      if (typeof err === "string") return err;
      return stableSerialize(err);
    }
    if (Cause.isDieReason(reason)) {
      const defect = reason.defect;
      if (defect instanceof Error) return defect.message;
      if (typeof defect === "string") return defect;
      return stableSerialize(defect);
    }
  }
  return Cause.pretty(cause);
}

function findCyclePath(
  remaining: ReadonlySet<string>,
  depsByFormula: ReadonlyMap<string, readonly string[]>,
): string[] {
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];

  const visit = (node: string): string[] | undefined => {
    state.set(node, 1);
    stack.push(node);
    const deps = depsByFormula.get(node) ?? [];
    for (const dep of deps) {
      if (!remaining.has(dep)) continue;
      const depState = state.get(dep);
      if (depState === 1) {
        const idx = stack.indexOf(dep);
        return [...stack.slice(idx), dep];
      }
      if (depState === undefined) {
        const found = visit(dep);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(node, 2);
    return undefined;
  };

  for (const id of remaining) {
    if (state.get(id) === undefined) {
      const found = visit(id);
      if (found) return found;
    }
  }

  return Array.from(remaining);
}

export type TopologicalSortResult =
  | { readonly ok: true; readonly tiers: readonly (readonly FormulaNode[])[] }
  | { readonly ok: false; readonly cycle: readonly string[] };

export function topologicalTiers(
  formulas: readonly FormulaNode[],
): TopologicalSortResult {
  const byId = new Map<string, FormulaNode>();
  for (const formula of formulas) {
    if (byId.has(formula.id)) {
      return { ok: false, cycle: [formula.id, formula.id] };
    }
    byId.set(formula.id, formula);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  const depsByFormula = new Map<string, string[]>();

  for (const formula of formulas) {
    const uniqueFormulaDeps = new Set<string>();
    for (const inputId of formula.inputs) {
      if (byId.has(inputId)) {
        uniqueFormulaDeps.add(inputId);
      }
    }
    const depList = Array.from(uniqueFormulaDeps);
    depsByFormula.set(formula.id, depList);
    inDegree.set(formula.id, depList.length);
    for (const dep of depList) {
      const list = dependents.get(dep);
      if (list) list.push(formula.id);
      else dependents.set(dep, [formula.id]);
    }
  }

  const tiers: FormulaNode[][] = [];
  let ready = formulas.filter((f) => (inDegree.get(f.id) ?? 0) === 0);
  let visitedCount = 0;

  while (ready.length > 0) {
    tiers.push(ready);
    visitedCount += ready.length;
    const nextReady: FormulaNode[] = [];
    for (const node of ready) {
      for (const dependentId of dependents.get(node.id) ?? []) {
        const nextDegree = (inDegree.get(dependentId) ?? 0) - 1;
        inDegree.set(dependentId, nextDegree);
        if (nextDegree === 0) {
          const depNode = byId.get(dependentId);
          if (depNode) nextReady.push(depNode);
        }
      }
    }
    ready = nextReady;
  }

  if (visitedCount < formulas.length) {
    const remaining = new Set<string>();
    for (const formula of formulas) {
      if ((inDegree.get(formula.id) ?? 0) > 0) {
        remaining.add(formula.id);
      }
    }
    return { ok: false, cycle: findCyclePath(remaining, depsByFormula) };
  }

  return { ok: true, tiers };
}

export const runArtifactDag = Effect.fn("runArtifactDag")(function* <
  ESource = Error,
  EFormula = Error,
>(
  options: RunArtifactDagOptions<ESource, EFormula>,
): Effect.fn.Return<ProvenanceMap, ArtifactDagCycleError> {
  const sorted = topologicalTiers(options.formulas);
  if (!sorted.ok) {
    return yield* new ArtifactDagCycleError({ cycle: sorted.cycle });
  }

  // Node ids must be unique across sources and formulas (provenance is keyed by id).
  const seenNodeIds = new Set<string>();
  for (const source of options.sources) {
    if (seenNodeIds.has(source.id)) {
      return yield* Effect.die(new Error(`Duplicate node id "${source.id}" in artifact sources`));
    }
    seenNodeIds.add(source.id);
  }
  for (const formula of options.formulas) {
    if (seenNodeIds.has(formula.id)) {
      return yield* Effect.die(new Error(`Duplicate node id "${formula.id}" in artifact DAG`));
    }
    seenNodeIds.add(formula.id);
  }

  const concurrency = options.concurrency ?? 4;
  const previous = options.previous ?? {};
  const provenance: Record<string, ProvenanceEntry> = {};

  const sourceEntries = yield* Effect.forEach(
    options.sources,
    (source) =>
      Effect.gen(function* () {
        const start = yield* Clock.currentTimeMillis;
        const exit = yield* Effect.exit(options.loadSource(source));
        const end = yield* Clock.currentTimeMillis;

        if (Exit.isFailure(exit)) {
          const entry: ProvenanceEntry = {
            id: source.id,
            name: source.name,
            kind: "source",
            columns: [],
            rows: [],
            rowCount: 0,
            hash: "",
            updatedAt: end,
            durationMs: Math.max(0, end - start),
            cached: false,
            error: formatCauseError(exit.cause),
          };
          return entry;
        }

        const rows = exit.value;
        const hashExit = yield* Effect.exit(
          hashNodeEffect({
            kind: "source",
            id: source.id,
            rows,
          }),
        );
        if (Exit.isFailure(hashExit)) {
          const entry: ProvenanceEntry = {
            id: source.id,
            name: source.name,
            kind: "source",
            columns: [],
            rows: [],
            rowCount: 0,
            hash: "",
            updatedAt: end,
            durationMs: Math.max(0, end - start),
            cached: false,
            error: formatCauseError(hashExit.cause),
          };
          return entry;
        }
        const hash = hashExit.value;
        const prev = previous[source.id];
        if (prev && !prev.error && prev.hash === hash) {
          const cachedEntry: ProvenanceEntry = {
            ...prev,
            cached: true,
            durationMs: 0,
          };
          return cachedEntry;
        }

        const entry: ProvenanceEntry = {
          id: source.id,
          name: source.name,
          kind: "source",
          columns: extractColumns(rows),
          rows: [...rows],
          rowCount: rows.length,
          hash,
          updatedAt: end,
          durationMs: Math.max(0, end - start),
          cached: false,
        };
        return entry;
      }),
    { concurrency },
  );

  for (const entry of sourceEntries) {
    provenance[entry.id] = entry;
  }

  for (const tier of sorted.tiers) {
    const tierEntries = yield* Effect.forEach(
      tier,
      (formula) =>
        Effect.gen(function* () {
          const start = yield* Clock.currentTimeMillis;
          const inputHashes: string[] = [];
          const inputArgs: (readonly Record<string, unknown>[])[] = [];

          for (const inputId of formula.inputs) {
            const upstream = provenance[inputId];
            if (!upstream) {
              const entry: ProvenanceEntry = {
                id: formula.id,
                name: formula.name,
                kind: "formula",
                columns: [],
                rows: [],
                rowCount: 0,
                hash: "",
                updatedAt: start,
                durationMs: 0,
                cached: false,
                error: `Missing input "${inputId}" for formula "${formula.id}"`,
              };
              return entry;
            }
            if (upstream.error) {
              const entry: ProvenanceEntry = {
                id: formula.id,
                name: formula.name,
                kind: "formula",
                columns: [],
                rows: [],
                rowCount: 0,
                hash: "",
                updatedAt: start,
                durationMs: 0,
                cached: false,
                error: `Upstream node "${inputId}" failed: ${upstream.error}`,
              };
              return entry;
            }
            inputHashes.push(upstream.hash);
            inputArgs.push(upstream.rows);
          }

          const formulaHashExit = yield* Effect.exit(
            hashNodeEffect({
              kind: "formula",
              id: formula.id,
              code: formula.code,
              inputHashes,
            }),
          );
          if (Exit.isFailure(formulaHashExit)) {
            const entry: ProvenanceEntry = {
              id: formula.id,
              name: formula.name,
              kind: "formula",
              columns: [],
              rows: [],
              rowCount: 0,
              hash: "",
              updatedAt: start,
              durationMs: 0,
              cached: false,
              error: formatCauseError(formulaHashExit.cause),
            };
            return entry;
          }
          const formulaHash = formulaHashExit.value;
          const prev = previous[formula.id];
          if (prev && !prev.error && prev.hash === formulaHash) {
            const cachedEntry: ProvenanceEntry = {
              ...prev,
              cached: true,
              durationMs: 0,
            };
            return cachedEntry;
          }

          const evalStart = yield* Clock.currentTimeMillis;
          const exit = yield* Effect.exit(options.evalFormula(formula, inputArgs));
          const evalEnd = yield* Clock.currentTimeMillis;

          if (Exit.isFailure(exit)) {
            const entry: ProvenanceEntry = {
              id: formula.id,
              name: formula.name,
              kind: "formula",
              columns: [],
              rows: [],
              rowCount: 0,
              hash: formulaHash,
              updatedAt: evalEnd,
              durationMs: Math.max(0, evalEnd - evalStart),
              cached: false,
              error: formatCauseError(exit.cause),
            };
            return entry;
          }

          const rows = exit.value;
          const entry: ProvenanceEntry = {
            id: formula.id,
            name: formula.name,
            kind: "formula",
            columns: extractColumns(rows),
            rows: [...rows],
            rowCount: rows.length,
            hash: formulaHash,
            updatedAt: evalEnd,
            durationMs: Math.max(0, evalEnd - evalStart),
            cached: false,
          };
          return entry;
        }),
      { concurrency },
    );

    for (const entry of tierEntries) {
      provenance[entry.id] = entry;
    }
  }

  return provenance;
});
