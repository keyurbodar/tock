import * as Schema from "effect/Schema";

export const ArtifactKind = Schema.Literals(["data", "page", "markdown"]);
export type ArtifactKind = typeof ArtifactKind.Type;

export const ArtifactFormat = Schema.Literals([
  "dashboard",
  "scrollyteller",
  "visual-short",
  "visual-analysis",
  "report",
  "page",
]);
export type ArtifactFormat = typeof ArtifactFormat.Type;

export const RefreshPolicy = Schema.Literals([
  "on-visit",
  "5m",
  "1h",
  "1d",
  "1w",
  "manual",
]);
export type RefreshPolicy = typeof RefreshPolicy.Type;

export const SourceKind = Schema.Literals([
  "inline",
  "csv",
  "json",
  "http",
  "mcp",
  "workspace",
]);
export type SourceKind = typeof SourceKind.Type;

export const SourceSpec = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optional(Schema.String),
  kind: SourceKind,
  data: Schema.optional(Schema.Unknown),
  url: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
  server: Schema.optional(Schema.String),
  tool: Schema.optional(Schema.String),
  args: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
export type SourceSpec = typeof SourceSpec.Type;

export const FormulaNode = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optional(Schema.String),
  inputs: Schema.Array(Schema.String),
  code: Schema.String,
});
export type FormulaNode = typeof FormulaNode.Type;

export const CustomPaletteColors = Schema.Struct({
  "chart-1": Schema.String,
  "chart-2": Schema.String,
  "chart-3": Schema.String,
  "chart-4": Schema.String,
  "chart-5": Schema.String,
});
export type CustomPaletteColors = typeof CustomPaletteColors.Type;

export const CustomPalette = Schema.Struct({
  light: CustomPaletteColors,
  dark: CustomPaletteColors,
});
export type CustomPalette = typeof CustomPalette.Type;

export const TextSize = Schema.Literals(["sm", "md", "lg"]);
export type TextSize = typeof TextSize.Type;

export const ThemeSpec = Schema.Struct({
  designSystem: Schema.String,
  palette: Schema.String,
  customPalette: Schema.optional(CustomPalette),
  pageColor: Schema.String,
  font: Schema.String,
  corners: Schema.Number,
  textSize: TextSize,
});
export type ThemeSpec = typeof ThemeSpec.Type;

export const ArtifactManifest = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  title: Schema.String,
  kind: ArtifactKind,
  format: ArtifactFormat,
  channelId: Schema.optional(Schema.String),
  refreshPolicy: RefreshPolicy,
  publishedVersion: Schema.Number,
  activeDraftId: Schema.optional(Schema.String),
  theme: ThemeSpec,
  sources: Schema.Array(SourceSpec),
  formulas: Schema.Array(FormulaNode),
  entryFile: Schema.String,
  updatedAt: Schema.Number,
  createdAt: Schema.Number,
});
export type ArtifactManifest = typeof ArtifactManifest.Type;

export const DataRow = Schema.Record(Schema.String, Schema.Unknown);
export type DataRow = typeof DataRow.Type;

export const ProvenanceNodeKind = Schema.Literals(["source", "formula"]);
export type ProvenanceNodeKind = typeof ProvenanceNodeKind.Type;

export const ProvenanceEntry = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  kind: ProvenanceNodeKind,
  columns: Schema.Array(Schema.String),
  rows: Schema.Array(DataRow),
  rowCount: Schema.Number,
  hash: Schema.String,
  updatedAt: Schema.Number,
  durationMs: Schema.Number,
  cached: Schema.Boolean,
  error: Schema.optional(Schema.String),
});
export type ProvenanceEntry = typeof ProvenanceEntry.Type;

export const ProvenanceMap = Schema.Record(Schema.String, ProvenanceEntry);
export type ProvenanceMap = typeof ProvenanceMap.Type;

export const ArtifactCheckpoint = Schema.Struct({
  version: Schema.Number,
  artifactId: Schema.String,
  summary: Schema.String,
  createdAt: Schema.Number,
  manifestHash: Schema.String,
});
export type ArtifactCheckpoint = typeof ArtifactCheckpoint.Type;
