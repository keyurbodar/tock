// Generates packages/client/src/contracts/index.ts: plain TypeScript types expanded from t3code's
// Effect Schema contracts (so no Schema code ships), plus the few runtime helpers copied verbatim.
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
const GEN = process.cwd();
const names = JSON.parse(fs.readFileSync(path.join(GEN, "contract-names.json"), "utf8"));
const RUNTIME = {
  "orchestrationV2.ts": ["IDLE_COMPACTION_TEXT", "CompactionMessageFields", "isCompactionCommandMessage", "idleCompactionOf", "isOrchestrationV2WorkActive", "ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE"],
  "providerRuntime.ts": ["TOOL_LIFECYCLE_ITEM_TYPES", "isToolLifecycleItemType"],
  "editor.ts": ["EditorDefinition", "EDITORS", "LOCAL_FILE_LINK_SCHEMES", "isLocalEditorFileUrl"],
  "chatAttachment.ts": ["PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES", "PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPE_SET", "isProviderSendTurnSupportedImageMimeType"],
};
const runtimeNames = new Set(Object.values(RUNTIME).flat());
const BRANDS = ["CheckpointRef","ProviderDriverKind","CheckpointId","EnvironmentId","MessageId","NodeId","ProjectId","RunAttemptId","RunId","RuntimeRequestId","ScheduledTaskId","ThreadId","TurnItemId","CheckpointScopeId","PlanId","ProviderInstanceId","ProviderThreadId","ProviderTurnId"];
const entry = path.join(GEN, "contracts/index.ts");
const program = ts.createProgram([entry], { strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true, noEmit: true, allowImportingTsExtensions: true });
const checker = program.getTypeChecker();
const sf = program.getSourceFile(entry);
const exportsMap = new Map(checker.getExportsOfModule(checker.getSymbolAtLocation(sf)).map((s) => [s.name, s]));
const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias;
const out = [
  "// Generated from t3code:packages/contracts/src (pingdotgg/t3code @ f0a25747) by packages/client/scripts/port/gen-contracts.mjs.",
  "// Types are t3code's Effect Schema types expanded to plain TypeScript, so the schemas never ship to the web;",
  "// the runtime helpers below are copied verbatim. Regenerate instead of editing.",
  'import type { Utc } from "effect/DateTime";',
  'import type { Json } from "effect/Schema";',
  "",
  "declare const BrandTypeId: unique symbol;",
  "export interface Brand<in out Keys extends string | symbol> { readonly [BrandTypeId]: { readonly [K in Keys]: Keys } }",
  "const brand = <T>() => ({ make: (value: string) => value as T });",
  "",
];
const unknown = [];
const printed = new Map();
const printOf = (n) => {
  if (printed.has(n)) return printed.get(n);
  let sym = exportsMap.get(n), text = null;
  if (sym) {
    if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    if (sym.flags & ts.SymbolFlags.Type) text = checker.typeToString(checker.getDeclaredTypeOfSymbol(sym), undefined, flags).replace(/\bDateTime\.Utc\b/g, "Utc").replace(/\bBrand\.Brand</g, "Brand<");
  }
  printed.set(n, text);
  return text;
};
// Every exported contract type is a candidate name: a required type's text that contains a candidate's
// full text refers to it by name instead, so nested schemas print once.
const candidates = [...exportsMap.keys()].filter((n) => !runtimeNames.has(n)).map((n) => [n, printOf(n)]).filter(([, t]) => t && t.length >= 48 && !t.startsWith("{ readonly [x: string]"));
const byText = new Map();
for (const [n, t] of candidates) if (!byText.has(t) || n.length < byText.get(t).length) byText.set(t, n);
const sortedCands = [...byText.entries()].sort((a, b) => b[0].length - a[0].length);
const required = new Set(), emitted = new Map();
const todo = [...names.filter((n) => !runtimeNames.has(n)), "SnapShotAccessibilityNode", "EditorLaunchStyle"];
while (todo.length) {
  const n = todo.shift();
  if (required.has(n)) continue;
  const t = printOf(n);
  if (t == null) { unknown.push(n); continue; }
  required.add(n);
  let declSym = exportsMap.get(n);
  if (declSym.flags & ts.SymbolFlags.Alias) declSym = checker.getAliasedSymbol(declSym);
  const iface = declSym.declarations?.find((d) => ts.isInterfaceDeclaration(d));
  if (iface) {
    const declared = checker.getDeclaredTypeOfSymbol(declSym);
    const members = checker.getPropertiesOfType(declared).map((prop) => {
      const optional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
      const decl = prop.declarations?.[0];
      const readonly = decl && ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Readonly ? "readonly " : "";
      let pt = checker.typeToString(checker.getTypeOfSymbol(prop), undefined, flags);
      if (optional) pt = pt.replace(/ \| undefined$/, "");
      return "  " + readonly + prop.name + (optional ? "?" : "") + ": " + pt + ";";
    });
    emitted.set(n, { verbatim: "export interface " + n + " {\n" + members.join("\n") + "\n}" });
    continue;
  }
  let text = t;
  for (const [ct, cn] of sortedCands) {
    if (cn === n || ct.length >= text.length + (text === t ? 0 : 1) && ct === t) continue;
    if (ct === t) continue;
    if (text.includes(ct)) { text = text.split(ct).join(cn); if (!required.has(cn)) todo.push(cn); }
  }
  emitted.set(n, text);
}
for (const [n, text] of [...emitted.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  out.push(typeof text === "object" ? text.verbatim : "export type " + n + " = " + text + ";");
  if (BRANDS.includes(n)) out.push("export const " + n + " = brand<" + n + ">();");
}
for (const [file, decls] of Object.entries(RUNTIME)) {
  const src = ts.createSourceFile(file, fs.readFileSync(path.join(GEN, "contracts", file), "utf8"), ts.ScriptTarget.Latest, true);
  out.push("", "// t3code:packages/contracts/src/" + file);
  for (const st of src.statements) {
    const nm = st.name?.text ?? (ts.isVariableStatement(st) ? st.declarationList.declarations[0].name.text : null);
    if (decls.includes(nm)) out.push(src.text.slice(st.getFullStart(), st.end).replace(/^\n+/, ""));
  }
}
const dest = path.join(process.env.OUT, "contracts/index.ts");
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, out.join("\n") + "\n");
console.log("types:", emitted.size, "unknown:", unknown.join(","));
