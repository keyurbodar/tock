// Ported from t3code:apps/web/src/markdown/wordsHast.ts (declarations Tock reaches; bodies verbatim).
import type { Element, ElementContent, Root, Text } from "hast";
import { init as initWords, renderToHtml as wordsRenderToHtml, type RenderOptions as WordsRenderOptions } from "@pierre/words/core";
import wordsWasm from "@pierre/words/wasm";
import { decodeHTML, decodeHTMLAttribute } from "entities";
import { find, html as htmlSchema, svg as svgSchema } from "property-information";
import type { ReferenceAutolink } from "../../stubs/sourceControlClients";

/** What a kind of message adds to chat Markdown. Pass a stable object: renderers cache by it. */
export interface MarkdownExtensions {
  /**
   * A sent user message: a single `~` stays text, and a written list number that breaks the
   * sequence stays, so the bubble shows what the composer showed.
   */
  readonly userMessage?: boolean;
  /** Spaces typed at the start of a line show, as the composer showed them (keepLeadingWhitespace). */
  readonly leadingWhitespace?: boolean;
  /** A saved file's Markdown, which must not load URLs or act: links, images and HTML are text. */
  readonly inert?: boolean;
  /** The whole message flattened to one line of text and math, or `fallback` when empty. */
  readonly preview?: { readonly fallback: string; readonly maxLength: number };
  /** A change request's body: root-relative media resolve on its host, and references link. */
  readonly changeRequest?: {
    readonly repositoryUrl: string;
    readonly autolinks: ((text: string) => ReadonlyArray<ReferenceAutolink>) | null;
  };
  /** Expand GitHub `:alias:` emoji shortcodes in prose outside code. */
  readonly githubEmoji?: boolean;
  /**
   * Chunked Markdown footnote rendering mode:
   * - `"omit"` hides the per-chunk `<section data-footnotes>`.
   * - `"omit-seeded"` also strips the synthetic leading `<p>` used to seed prior footnote numbers.
   * - `"only"` keeps only the `<section data-footnotes>` element.
   */
  readonly footnotes?: "omit" | "omit-seeded" | "only";
}

const CODEX_DIRECTIVES = ["codex-file-citation", "codex-followup", "artifact-template"];

const VOID = new Set("area base br col embed hr img input link meta source track wbr".split(" "));

const TAG =
  /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|<!--(?:-?>|[\s\S]*?-->)|<![^>]*>|<\?[\s\S]*?\?>/g;
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

// Start tags an HTML parser closes an open `<p>` for, and the elements that scope that search.
const CLOSES_PARAGRAPH = new Set(
  "address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext pre search section summary table ul xmp dd dt".split(
    " ",
  ),
);
const PARAGRAPH_SCOPE = new Set([
  "applet",
  "caption",
  "table",
  "td",
  "th",
  "marquee",
  "object",
  "template",
  "button",
]);
// HTML special elements stop implicit </li> closing, except address, div, and p.
const LIST_ITEM_SCOPE = new Set(
  "applet area article aside base basefont bgsound blockquote body br button caption center col colgroup dd details dir dl dt embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html iframe img input li link listing main marquee menu meta nav noembed noframes noscript object ol param plaintext pre script search section select source style summary table tbody td template textarea tfoot th thead title tr track ul wbr xmp".split(
    " ",
  ),
);

type RenderOptions = Omit<WordsRenderOptions, "frontmatter">;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

// Browsers can disable WebAssembly (JIT off by policy, CSP); renderToHtml then falls back below.
try {
  initWords(new WebAssembly.Module(wordsWasm));
} catch {}

function renderToHtml(markdown: string, options: RenderOptions): Uint8Array {
  try {
    return wordsRenderToHtml(markdown, options);
  } catch {
    return encoder.encode(
      `<p>${markdown.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll("\n", "<br>")}</p>`,
    );
  }
}

const decode = (value: string) => (value.includes("&") ? decodeHTML(value) : value);

function properties(source: string | undefined, inSvg: boolean): Element["properties"] {
  const result: Element["properties"] = {};
  if (!source) return result;
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1]!;
    const info = find(inSvg ? svgSchema : htmlSchema, inSvg ? name : name.toLowerCase());
    const raw = match[2] ?? match[3] ?? match[4];
    if (raw === undefined) {
      result[info.property] = info.boolean || info.overloadedBoolean ? true : "";
      continue;
    }
    // Attribute values decode as attributes: `&copy=` in a query stays as written.
    const value = raw.includes("&") ? decodeHTMLAttribute(raw) : raw;
    result[info.property] =
      info.spaceSeparated || info.commaSeparated
        ? value.split(info.commaSeparated ? "," : /\s+/).filter(Boolean)
        : info.boolean
          ? true
          : value;
  }
  return result;
}

interface Tokenized {
  readonly root: Root;
  /** Elements with a `data-sourcepos`, which raw HTML can write too. */
  readonly positioned: Element[];
}

/**
 * Hast for Words' HTML. Its own markup is well formed; raw HTML closes where its end tags say,
 * and is sanitized afterwards, so a misnested tag can only change structure, never safety.
 */
function tokenize(html: string, offsetOf: (byte: number) => number): Tokenized {
  const root: Root = { type: "root", children: [] };
  const positioned: Element[] = [];
  const stack: Array<Root | Element> = [root];
  let svgDepth = 0;
  let last = 0;
  // rehypePreserveBareAnchorPlaceholders: an `<a>` with no attributes that never closes is text.
  const anchors: Array<{ element: Element; parent: Root | Element; tag: string } | null> = [];
  const text = (end: number) => {
    if (end <= last) return;
    const parent = stack.at(-1)!;
    const value = decode(html.slice(last, end));
    const previous = parent.children.at(-1);
    if (previous?.type === "text") previous.value += value;
    else parent.children.push({ type: "text", value } as Text);
  };
  for (const match of html.matchAll(TAG)) {
    text(match.index);
    last = match.index + match[0].length;
    const tagName = match[2]?.toLowerCase();
    if (!tagName) continue;
    if (match[1]) {
      if (tagName === "a") anchors.pop();
      if (tagName === "p" && openParagraph(stack) < 0) {
        // A stray `</p>` is an empty paragraph to an HTML parser.
        (stack.at(-1)!.children as ElementContent[]).push({
          type: "element",
          tagName: "p",
          properties: {},
          children: [],
        });
        continue;
      }
      const at = stack.findLastIndex((node) => node.type === "element" && node.tagName === tagName);
      if (at > 0) {
        for (let index = at; index < stack.length; index++) {
          if ((stack[index] as Element).tagName === "svg") svgDepth--;
        }
        stack.length = at;
      }
      continue;
    }
    const inSvg = svgDepth > 0 || tagName === "svg";
    if (!inSvg && tagName === "li") {
      for (let index = stack.length - 1; index > 0; index--) {
        const openTag = (stack[index] as Element).tagName;
        if (openTag === "li") {
          stack.length = index;
          break;
        }
        if (LIST_ITEM_SCOPE.has(openTag)) break;
      }
    }
    if (!inSvg && CLOSES_PARAGRAPH.has(tagName)) {
      const paragraph = openParagraph(stack);
      if (paragraph > 0) stack.length = paragraph;
    }
    const element: Element = {
      type: "element",
      tagName: inSvg ? match[2]! : tagName,
      properties: properties(match[3], inSvg),
      children: [],
    };
    const sourcepos = element.properties.dataSourcepos;
    if (typeof sourcepos === "string") {
      delete element.properties.dataSourcepos;
      const [start, end] = sourcepos.split("-").map((byte) => offsetOf(Number(byte)));
      element.position = {
        start: { line: 1, column: start! + 1, offset: start! },
        end: { line: 1, column: end! + 1, offset: end! },
      };
      positioned.push(element);
    }
    const parent = stack.at(-1)!;
    (parent.children as ElementContent[]).push(element);
    if (tagName === "a") {
      anchors.push(match[3]?.trim() ? null : { element, parent, tag: match[0] });
    }
    // The HTML parser ignores `/>` on elements that are not void, such as `<a/>`.
    if (!VOID.has(tagName) && (!match[4] || !inSvg)) {
      stack.push(element);
      if (tagName === "svg") svgDepth++;
    }
  }
  text(html.length);
  for (const anchor of anchors) {
    if (!anchor) continue;
    const siblings = anchor.parent.children as ElementContent[];
    const at = siblings.indexOf(anchor.element);
    if (at >= 0)
      siblings.splice(at, 1, { type: "text", value: anchor.tag }, ...anchor.element.children);
  }
  normalizeRawTables(root);
  // Words ends each block with a newline; hast from remark has none after the last.
  const end = root.children.at(-1);
  if (end?.type === "text") {
    end.value = end.value.replace(/\n$/, "");
    if (end.value.trim() === "") root.children.pop();
  }
  return { root, positioned };
}

const positionKey = (node: Element) =>
  `${node.tagName.toLowerCase()}:${node.position!.start.offset}-${node.position!.end.offset}`;

/**
 * Words' HTML for `markdown` as hast. A position marks what Words generated, so raw HTML that
 * writes its own `data-sourcepos` keeps none: Words' elements are those it also writes with raw
 * HTML escaped, and a range claimed more often than that is trusted for none of its claimants.
 */
function parse(markdown: string, options: RenderOptions): Root {
  const offsetOf = utf16Offsets(markdown);
  const render = (escapeHtml?: true) =>
    tokenize(
      decoder.decode(
        renderToHtml(markdown, {
          ...options,
          ...(escapeHtml ? { escapeHtml } : {}),
          sourcePositions: true,
        }),
      ),
      offsetOf,
    );
  const { root, positioned } = render();
  if (options.escapeHtml || options.skipHtml || !/data-sourcepos/i.test(markdown)) return root;
  const generated = new Map<string, number>();
  for (const node of render(true).positioned) {
    const key = positionKey(node);
    generated.set(key, (generated.get(key) ?? 0) + 1);
  }
  const claimed = new Map<string, number>();
  for (const node of positioned) {
    const key = positionKey(node);
    claimed.set(key, (claimed.get(key) ?? 0) + 1);
  }
  for (const node of positioned) {
    const key = positionKey(node);
    if (claimed.get(key)! > (generated.get(key) ?? 0)) delete node.position;
  }
  return root;
}

/** The stack index of the `<p>` an HTML parser would close, or -1 when none is in scope. */
function openParagraph(stack: ReadonlyArray<Root | Element>): number {
  for (let index = stack.length - 1; index > 0; index--) {
    const tagName = (stack[index] as Element).tagName;
    if (tagName === "p") return index;
    if (PARAGRAPH_SCOPE.has(tagName)) return -1;
  }
  return -1;
}

/** parse5 puts a raw HTML table's rows in a `<tbody>`; Words' own tables start with `<thead>`. */
function normalizeRawTables(node: Root | Element) {
  for (const child of node.children) {
    if (child.type === "element") normalizeRawTables(child);
  }
  if (node.type !== "element" || node.tagName !== "table") return;
  const first = node.children.findIndex((child) => isElement(child, "tr"));
  if (first < 0) return;
  node.children = [
    ...node.children.slice(0, first),
    { type: "element", tagName: "tbody", properties: {}, children: node.children.slice(first) },
  ];
}

const isElement = (node: unknown, tagName?: string): node is Element =>
  (node as Element | undefined)?.type === "element" &&
  (tagName === undefined || (node as Element).tagName === tagName);

/** UTF-16 offsets for the UTF-8 byte offsets in Words' `data-sourcepos`. */
function utf16Offsets(source: string): (byte: number) => number {
  if (!/[^\x00-\x7f]/.test(source)) return (byte) => byte;
  const offsets: number[] = [];
  for (let index = 0; index < source.length; index++) {
    const code = source.codePointAt(index)!;
    const bytes = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    for (let byte = 0; byte < bytes; byte++) offsets.push(index);
    if (code >= 0x10000) index++;
  }
  offsets.push(source.length);
  return (byte) => offsets[byte] ?? source.length;
}

/** A directive's attributes, as strings; anything else Words would never write reads as none. */
function directiveAttributes(node: Element): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(node.properties.dataAttributes ?? "{}"));
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  return Object.fromEntries(
    Object.entries(parsed).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

export interface CodexDirectiveSource {
  readonly name: string;
  readonly attributes: Record<string, string>;
  /** UTF-16 offsets of the whole directive in the source. */
  readonly start: number;
  readonly end: number;
  /** The label's text as written. */
  readonly label: string;
  /** Inside a link, where a file citation stays text. */
  readonly inLink: boolean;
}

/** The Codex directives in `markdown`, as Words reads them. */
export function codexDirectiveSources(markdown: string): CodexDirectiveSource[] {
  const found: CodexDirectiveSource[] = [];
  const visit = (node: Root | Element, inLink: boolean) => {
    for (const child of node.children) {
      if (child.type !== "element") continue;
      const name = child.properties.dataDirective;
      if (typeof name === "string" && child.position) {
        const { start, end } = child.position;
        found.push({
          name,
          attributes: directiveAttributes(child),
          start: start.offset!,
          end: end.offset!,
          label: directiveLabel(markdown.slice(start.offset, end.offset)),
          inLink,
        });
      }
      visit(child, inLink || child.tagName === "a");
    }
  };
  visit(
    parse(markdown, {
      windowsPaths: true,
      autolinkBoundaries: true,
      directives: CODEX_DIRECTIVES,
    }),
    false,
  );
  return found;
}

/** The label of a directive as written, `:name[label]{…}`: brackets nest in it, and `\` escapes. */
function directiveLabel(written: string): string {
  const open = written.indexOf("[");
  if (open < 0) return "";
  let depth = 0;
  for (let index = open; index < written.length; index++) {
    const character = written[index];
    if (character === "\\") index++;
    else if (character === "[") depth++;
    else if (character === "]" && --depth === 0) return written.slice(open + 1, index);
  }
  return "";
}
