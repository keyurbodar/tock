import {
  bin,
  cumsum,
  deviation,
  extent,
  greatest,
  group,
  least,
  mean,
  median,
  quantile,
  rollup,
  sort,
  sum,
} from "d3-array";
import { csvParse, tsvParse } from "d3-dsv";
import { format } from "d3-format";
import { timeFormat, timeParse } from "d3-time-format";

export {
  bin,
  csvParse,
  cumsum,
  deviation,
  extent,
  format,
  greatest,
  group,
  least,
  mean,
  median,
  quantile,
  rollup,
  sort,
  sum,
  timeFormat,
  timeParse,
  tsvParse,
};

const STRICT_NUMBER_RE =
  /^[+-]?(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const formatInt = format(",.0f");
const formatIntPlain = format(",");
const formatDecimal = format(",.2f");
const formatDecimalTrim = format(",.2~f");
const formatPercent = format(".1%");
const formatSignedPercent = format("+.1%");
const formatCurrency = format("$,.2f");
const formatCompactSi = format(".3~s");
const formatDateLabel = timeFormat("%b %-d, %Y");

export function coerceRowNumbers<T extends Record<string, unknown>>(
  row: T,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0 && STRICT_NUMBER_RE.test(trimmed)) {
        const parsed = Number(trimmed);
        out[key] = Number.isFinite(parsed) ? parsed : value;
        continue;
      }
    }
    out[key] = value;
  }
  return out;
}

export const num = coerceRowNumbers;

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function toValidDate(value: unknown): Date | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    const isoDate = ISO_DATE_ONLY_RE.exec(trimmed);
    if (isoDate) {
      const year = Number(isoDate[1]);
      const month = Number(isoDate[2]);
      const day = Number(isoDate[3]);
      const date = new Date(year, month - 1, day);
      return Number.isNaN(date.getTime()) ? undefined : date;
    }
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  return undefined;
}

function formatCompact(n: number): string {
  if (Math.abs(n) >= 1_000) {
    return formatCompactSi(n).replace("G", "B");
  }
  return Number.isInteger(n) ? formatIntPlain(n) : formatDecimalTrim(n);
}

export function formatArtifactValue(value: unknown, fmt?: string): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" && !Number.isFinite(value)) return "—";

  const spec = fmt?.trim();
  if (!spec) {
    if (typeof value === "number") {
      return Number.isInteger(value)
        ? formatIntPlain(value)
        : formatDecimalTrim(value);
    }
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? "—" : formatDateLabel(value);
    }
    return String(value);
  }

  if (spec === "date") {
    const date = toValidDate(value);
    return date ? formatDateLabel(date) : String(value);
  }

  const numeric = toFiniteNumber(value);
  if (numeric === undefined) {
    return String(value);
  }

  switch (spec) {
    case "compact":
      return formatCompact(numeric);
    case "int":
      return formatInt(numeric);
    case "decimal":
      return formatDecimal(numeric);
    case "percent":
      return formatPercent(numeric);
    case "signedPercent":
      return formatSignedPercent(numeric);
    case "currency":
      return formatCurrency(numeric);
    default: {
      try {
        return format(spec)(numeric);
      } catch {
        return String(value);
      }
    }
  }
}
