// Stands in for gt-react / gt-i18n in the ported t3code files, which keep their msg() and m() calls verbatim.
// Kiko is English only, so a message resolves to its English source with ICU arguments filled in, which is
// what t3code renders when its locale is English (t3code:apps/web/src/i18n/messages.ts).

type Variables = Readonly<Record<string, unknown>>;
export type MFunctionType = (message: string, variables?: Variables) => string;
export type MessageResolver = MFunctionType;

const ENCODED = "\u2063";

/** t3code:apps/web/src/i18n/locales.ts and messages.ts: Kiko's UI language is always t3code's default. */
export const DEFAULT_LOCALE = "en";
export const getActiveLocale = (): string => DEFAULT_LOCALE;

/** Marks a message for translation. With variables it carries them until a resolver formats it, as gt's msg does. */
export function msg(source: string, variables?: Variables): string {
  const values = variables && Object.fromEntries(Object.entries(variables).filter(([key]) => !key.startsWith("$")));
  return values && Object.keys(values).length > 0 ? ENCODED + JSON.stringify({ source, values }) : source;
}

export const m: MFunctionType = (message, variables) => {
  if (message.startsWith(ENCODED)) {
    const { source, values } = JSON.parse(message.slice(ENCODED.length)) as { source: string; values: Variables };
    return format(source, { ...values, ...variables });
  }
  return message.includes("{") ? format(message, variables ?? {}) : message;
};

export const mFallback: MFunctionType = m;

const plural = new Intl.PluralRules("en-US");
const ordinal = new Intl.PluralRules("en-US", { type: "ordinal" });
const number = new Intl.NumberFormat("en-US");

function format(source: string, values: Variables): string {
  try {
    return render(source, values, null);
  } catch {
    return source;
  }
}

/** Renders ICU MessageFormat: {name}, {n, number}, {n, plural, ...} with #, and {k, select, ...}. */
function render(source: string, values: Variables, pound: number | null): string {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    if (char === "#" && pound !== null) {
      out += number.format(pound);
      index += 1;
      continue;
    }
    if (char !== "{") {
      out += char;
      index += 1;
      continue;
    }
    const end = matchingBrace(source, index);
    out += argument(source.slice(index + 1, end), values, pound);
    index = end + 1;
  }
  return out;
}

function matchingBrace(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}" && --depth === 0) return index;
  }
  throw new Error("unbalanced message");
}

function argument(body: string, values: Variables, pound: number | null): string {
  const [name = "", kind, ...rest] = body.split(",");
  const key = name.trim();
  const value = values[key];
  if (kind === undefined) return value === undefined ? "{" + body + "}" : typeof value === "number" ? number.format(value) : String(value);
  const type = kind.trim();
  if (type === "number") return number.format(Number(value));
  const { cases, offset } = parseCases(rest.join(","));
  if (type === "plural" || type === "selectordinal") {
    const count = Number(value);
    // ICU: explicit `=N` matches the original value, while keyword selection and `#`
    // see the value with the offset subtracted. Ordinals use ordinal plural rules.
    const adjusted = count - offset;
    const rules = type === "selectordinal" ? ordinal : plural;
    const exact = cases.get("=" + count);
    const chosen = exact ?? cases.get(rules.select(adjusted)) ?? cases.get("other") ?? "";
    return render(chosen, values, adjusted);
  }
  return render(cases.get(String(value)) ?? cases.get("other") ?? "", values, pound);
}

function parseCases(text: string): { cases: Map<string, string>; offset: number } {
  const cases = new Map<string, string>();
  let offset = 0;
  const body = text.replace(/offset:\s*(\d+)/, (_match, value: string) => {
    offset = Number(value);
    return "";
  });
  let index = 0;
  while (index < body.length) {
    const open = body.indexOf("{", index);
    if (open === -1) break;
    const selector = body.slice(index, open).trim();
    const close = matchingBrace(body, open);
    if (selector) cases.set(selector, body.slice(open + 1, close));
    index = close + 1;
  }
  return { cases, offset };
}
