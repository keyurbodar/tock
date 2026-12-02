// Port tool: copy t3code logic into packages/client. Root files come over whole; every file they reach
// comes over pruned to the declarations actually imported (plus same-file helpers), bodies verbatim.
// Only import specifiers are rewritten. Usage: node port.mjs roots.json
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const T3 = process.env.T3CODE ?? path.join(process.env.HOME, "t3code");
const OUT = process.env.OUT;
const { roots, stubs = {}, keep = [] } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const CONTRACTS = path.join(OUT, "contracts/index.ts");
const I18N = path.join(OUT, "i18n.ts");

function destOf(abs) {
  const r = path.relative(T3, abs);
  let m;
  if ((m = r.match(/^packages\/client-runtime\/src\/(.*)$/))) return path.join(OUT, m[1]);
  if ((m = r.match(/^packages\/shared\/src\/(.*)$/))) return path.join(OUT, "shared", m[1]);
  if ((m = r.match(/^packages\/([^/]+)\/src\/(.*)$/))) return path.join(OUT, m[1], m[2]);
  if ((m = r.match(/^apps\/web\/src\/components\/chat\/(.*)$/))) return path.join(OUT, "timeline", m[1]);
  if ((m = r.match(/^apps\/web\/src\/(.*)$/))) return path.join(OUT, "timeline", m[1]);
  throw new Error("no dest for " + r);
}
const fileExists = (p) => fs.existsSync(p) && fs.statSync(p).isFile();
function resolveFile(b) {
  b = b.replace(/\.js$/, "");
  for (const c of [b, b + ".ts", b + ".tsx", b + "/index.ts"]) if (fileExists(c)) return c;
  return null;
}
// returns {kind:"file", abs} | {kind:"contracts"} | {kind:"i18n"} | {kind:"test"} | {kind:"ext"}
function resolveSpec(spec, fromAbs) {
  if (stubs[spec]) return { kind: "stub", to: path.join(OUT, stubs[spec]) };
  if (spec === "@t3tools/contracts" || spec.startsWith("@t3tools/contracts/")) return { kind: "contracts" };
  if (spec === "gt-react" || spec.startsWith("gt-i18n") || spec.endsWith("i18n/messages")) return { kind: "i18n" };
  if (spec === "vite-plus/test" || spec === "@effect/vitest" || spec === "vitest") return { kind: "test" };
  if (spec.startsWith(".") || spec.startsWith("~/")) {
    const base = spec.startsWith("~/") ? path.join(T3, "apps/web/src", spec.slice(2)) : path.resolve(path.dirname(fromAbs), spec);
    const f = resolveFile(base);
    if (!f) throw new Error("unresolved " + spec + " from " + fromAbs);
    return { kind: "file", abs: f };
  }
  if (spec.startsWith("@t3tools/")) {
    const [, pkg, ...rest] = spec.split("/");
    const pj = JSON.parse(fs.readFileSync(path.join(T3, "packages", pkg, "package.json"), "utf8"));
    const sub = rest.length ? "./" + rest.join("/") : ".";
    const pickPath = (v) => (typeof v === "string" ? v : v.types ?? v.import ?? v.default);
    let file = pj.exports?.[sub] ? pickPath(pj.exports[sub]) : null;
    if (!file && pj.exports) for (const [k, v] of Object.entries(pj.exports)) if (k.endsWith("/*") && sub.startsWith(k.slice(0, -1))) file = pickPath(v).replace("*", sub.slice(k.length - 1));
    if (!file) file = "./src/" + rest.join("/");
    const f = resolveFile(path.join(T3, "packages", pkg, file));
    if (!f) throw new Error("unresolved " + spec);
    return { kind: "file", abs: f };
  }
  return { kind: "ext" };
}
function relSpec(fromDest, toDest) {
  let r = path.relative(path.dirname(fromDest), toDest).replace(/\.tsx?$/, "");
  if (r.endsWith("/index")) r = r.slice(0, -6);
  return r.startsWith(".") ? r : "./" + r;
}

const sources = new Map();
const sf = (abs) => { if (!sources.has(abs)) sources.set(abs, ts.createSourceFile(abs, fs.readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true)); return sources.get(abs); };
const rootSet = new Set(roots.map((r) => path.join(T3, r)));
const wanted = new Map(); // abs -> Set(names) ; "*" = all
const want = (abs, names) => { if (!wanted.has(abs)) wanted.set(abs, new Set()); const s = wanted.get(abs); let grew = false; for (const n of names) if (!s.has(n)) { s.add(n); grew = true; } return grew; };
for (const r of rootSet) want(r, ["*"]);

const declNames = (st) => {
  if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st) || ts.isModuleDeclaration(st)) return st.name ? [st.name.text] : [];
  if (ts.isVariableStatement(st)) return st.declarationList.declarations.flatMap((d) => (ts.isIdentifier(d.name) ? [d.name.text] : ts.isObjectBindingPattern(d.name) || ts.isArrayBindingPattern(d.name) ? d.name.elements.flatMap((e) => (ts.isBindingElement(e) && ts.isIdentifier(e.name) ? [e.name.text] : [])) : []));
  return [];
};
function exportsOf(abs) {
  const s = sf(abs), out = new Set();
  for (const st of s.statements) {
    for (const n of declNames(st)) out.add(n);
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) for (const el of st.exportClause.elements) out.add(el.name.text);
    if (ts.isExportDeclaration(st) && !st.exportClause && st.moduleSpecifier) { const r = resolveSpec(st.moduleSpecifier.text, abs); if (r.kind === "file") for (const n of exportsOf(r.abs)) out.add(n); }
  }
  return out;
}
// compute kept statements for a file given wanted names
function plan(abs) {
  const s = sf(abs), names = wanted.get(abs);
  const all = names.has("*");
  const decls = new Map();
  for (const st of s.statements) for (const n of declNames(st)) { if (!decls.has(n)) decls.set(n, []); decls.get(n).push(st); }
  const keep = new Set(), used = new Set();
  const reexportWanted = [];
  const todo = all ? [...decls.keys()] : [...names];
  // Top-level statements that declare nothing run for their side effects (e.g. initialising WASM): keep them.
  for (const st of s.statements) if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st) && !ts.isExportAssignment(st) && declNames(st).length === 0) todo.push({ st });
  // export { a as b } from "x" / export * from
  for (const st of s.statements) if (ts.isExportDeclaration(st) && st.moduleSpecifier) {
    if (!st.exportClause || ts.isNamespaceExport(st.exportClause)) { reexportWanted.push({ st, names: all ? ["*"] : [...names].filter((n) => !decls.has(n)) }); continue; }
    const pairs = st.exportClause.elements.map((el) => [el.name.text, (el.propertyName ?? el.name).text]);
    const hit = pairs.filter(([pub]) => all || names.has(pub));
    if (hit.length) reexportWanted.push({ st, names: hit.map(([, orig]) => orig), pairs: hit });
  }
  // local export { a, b }
  const localExportStmts = [];
  for (const st of s.statements) if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
    const pairs = st.exportClause.elements.map((el) => [el.name.text, (el.propertyName ?? el.name).text]);
    const hit = pairs.filter(([pub]) => all || names.has(pub));
    if (hit.length) { localExportStmts.push({ st, pairs: hit }); for (const [, o] of hit) todo.push(o); }
  }
  const walk = (node) => { if (ts.isIdentifier(node)) { used.add(node.text); if (decls.has(node.text)) todo.push(node.text); } ts.forEachChild(node, walk); };
  while (todo.length) {
    const n = todo.pop();
    if (typeof n === "object") { if (!keep.has(n.st)) { keep.add(n.st); walk(n.st); } continue; }
    if (!decls.has(n)) continue;
    for (const st of decls.get(n)) if (!keep.has(st)) { keep.add(st); walk(st); }
  }
  const missingNames = all ? [] : [...names].filter((n) => !decls.has(n) && !reexportWanted.some((r) => (r.pairs ?? []).some(([p]) => p === n) || !r.st.exportClause) && !localExportStmts.some((l) => l.pairs.some(([p]) => p === n)));
  return { s, keep, used, reexportWanted, localExportStmts, all, missingNames };
}
// fixed point over imports
let changed = true;
while (changed) {
  changed = false;
  for (const abs of wanted.keys()) {
    const p = plan(abs);
    for (const st of p.s.statements) {
      if (ts.isImportDeclaration(st) && st.importClause) {
        const r = resolveSpec(st.moduleSpecifier.text, abs);
        if (r.kind !== "file") continue;
        const cl = st.importClause, names = [];
        if (cl.name && p.used.has(cl.name.text)) names.push("default");
        if (cl.namedBindings) {
          if (ts.isNamespaceImport(cl.namedBindings)) { if (p.used.has(cl.namedBindings.name.text)) names.push("*"); }
          else for (const el of cl.namedBindings.elements) if (p.used.has(el.name.text)) names.push((el.propertyName ?? el.name).text);
        }
        if (names.length && want(r.abs, names)) changed = true;
      }
    }
    for (const re of p.reexportWanted) {
      const r = resolveSpec(re.st.moduleSpecifier.text, abs);
      if (r.kind !== "file" || !re.names.length) continue;
      const names = re.st.exportClause ? re.names : re.names.includes("*") ? ["*"] : re.names.filter((n) => exportsOf(r.abs).has(n));
      if (names.length && want(r.abs, names)) changed = true;
    }
    // import("x").Name type references
    const visit = (node) => {
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        const r = resolveSpec(node.argument.literal.text, abs);
        if (r.kind === "file" && node.qualifier && want(r.abs, [node.qualifier.getText(p.s).split(".")[0]])) changed = true;
      }
      ts.forEachChild(node, visit);
    };
    for (const st of p.keep) visit(st);
  }
}
// emit
const contractNames = new Set(), report = [];
const isEmpty = (abs) => { const p = plan(abs); return !p.all && p.keep.size === 0 && p.localExportStmts.length === 0 && p.reexportWanted.every((re) => { const r = resolveSpec(re.st.moduleSpecifier.text, abs); return r.kind === "file" && isEmpty(r.abs); }); };
for (const abs of wanted.keys()) {
  if (isEmpty(abs)) { report.push("EMPTY " + path.relative(T3, abs)); continue; }
  // Hand-ported files (e.g. with their schema checks rewritten) stay as written.
  if (keep.includes(path.relative(OUT, destOf(abs)))) { report.push("KEEP " + path.relative(T3, abs)); continue; }
  const p = plan(abs), dest = destOf(abs), text = p.s.text;
  if (p.missingNames.length) report.push("UNKNOWN NAMES " + p.missingNames.join(",") + " in " + path.relative(T3, abs));
  const out = [];
  const mapped = (spec) => {
    const r = resolveSpec(spec, abs);
    if (r.kind === "contracts") return relSpec(dest, CONTRACTS);
    if (r.kind === "i18n") return relSpec(dest, I18N);
    if (r.kind === "stub") return relSpec(dest, r.to);
    if (r.kind === "test") return "vitest";
    if (r.kind === "file") return relSpec(dest, destOf(r.abs));
    return spec;
  };
  for (const st of p.s.statements) {
    const lead = text.slice(st.getFullStart(), st.getStart(p.s));
    if (ts.isImportDeclaration(st)) {
      const spec = st.moduleSpecifier.text, cl = st.importClause;
      const r = resolveSpec(spec, abs);
      if (!cl) { if (p.all) out.push(lead + st.getText(p.s).replace(spec, mapped(spec))); continue; }
      let def = cl.name && (p.all || p.used.has(cl.name.text)) ? cl.name.text : null, ns = null;
      const parts = [];
      if (cl.namedBindings) {
        if (ts.isNamespaceImport(cl.namedBindings)) { if (p.all || p.used.has(cl.namedBindings.name.text)) ns = cl.namedBindings.name.text; }
        else for (const el of cl.namedBindings.elements) if (p.all || p.used.has(el.name.text)) { parts.push(el.getText(p.s)); if (r.kind === "contracts") contractNames.add((el.propertyName ?? el.name).text); }
      }
      if (!def && !ns && !parts.length) continue;
      if (p.all && def === (cl.name?.text ?? null) && (ns || parts.length === (cl.namedBindings && !ts.isNamespaceImport(cl.namedBindings) ? cl.namedBindings.elements.length : 0))) {
        out.push(lead + st.getText(p.s).replace(/(["'])[^"']+\1\s*;?\s*$/, '"' + mapped(spec) + '";'));
        continue;
      }
      const tkw = cl.isTypeOnly ? "type " : "";
      if (ns) out.push(lead + `import ${tkw}* as ${ns} from "${mapped(spec)}";`);
      else out.push(lead + `import ${tkw}${def ?? ""}${def && parts.length ? ", " : ""}${parts.length ? "{ " + parts.join(", ") + " }" : ""} from "${mapped(spec)}";`);
      continue;
    }
    if (ts.isExportDeclaration(st)) {
      if (st.moduleSpecifier) {
        const re = p.reexportWanted.find((x) => x.st === st); if (!re) continue;
        const target = resolveSpec(st.moduleSpecifier.text, abs);
        if (target.kind === "file" && (!wanted.has(target.abs) || isEmpty(target.abs))) continue;
        if (resolveSpec(st.moduleSpecifier.text, abs).kind === "contracts") for (const n of re.names) contractNames.add(n);
        const tkw = st.isTypeOnly ? "type " : "";
        const elText = (pub, o) => { const el = st.exportClause?.elements?.find((e) => e.name.text === pub); return el ? el.getText(p.s) : (pub === o ? o : o + " as " + pub); };
        if (!st.exportClause || ts.isNamespaceExport(st.exportClause)) out.push(lead + `export ${tkw}* ${st.exportClause ? 'as ' + st.exportClause.name.text + ' ' : ''}from "${mapped(st.moduleSpecifier.text)}";`);
        else out.push(lead + `export ${tkw}{ ${re.pairs.map(([pub, o]) => elText(pub, o)).join(", ")} } from "${mapped(st.moduleSpecifier.text)}";`);
      } else {
        const le = p.localExportStmts.find((x) => x.st === st); if (!le) continue;
        out.push(lead + `export ${st.isTypeOnly ? "type " : ""}{ ${le.pairs.map(([pub]) => st.exportClause.elements.find((e) => e.name.text === pub).getText(p.s)).join(", ")} };`);
      }
      continue;
    }
    if (p.keep.has(st)) {
      let body = text.slice(st.getFullStart(), st.end);
      // rewrite import("x") type references inside kept code
      body = body.replace(/import\((["'])([^"']+)\1\)/g, (m0, q, spec) => `import("${mapped(spec)}")`);
      out.push(body);
    }
  }
  let result = out.join("").replace(/^\n+/, "");
  if (!p.all) result = "// Ported from t3code:" + path.relative(T3, abs) + " (declarations Tock reaches; bodies verbatim).\n" + result;
  const finalDest = !p.all && dest.endsWith(".tsx") && !/<[A-Za-z]/.test(result.replace(/<[A-Za-z]+(\[\])?>/g, "")) ? dest.slice(0, -1) : dest;
  fs.mkdirSync(path.dirname(finalDest), { recursive: true });
  fs.writeFileSync(finalDest, result.trimEnd() + "\n");
  report.push((p.all ? "FULL " : "PICK ") + path.relative(T3, abs) + " -> " + path.relative(OUT, finalDest) + (p.all ? "" : "  [" + [...wanted.get(abs)].join(",") + "]"));
}
fs.writeFileSync("contract-names.json", JSON.stringify([...contractNames].sort()));
console.log(report.sort().join("\n"));
console.log("contract names:", contractNames.size);
