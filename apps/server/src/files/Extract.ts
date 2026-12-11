import type ICAL from "ical.js";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Csv from "effect/encoding/Csv";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { capText, ExtractFailed, extractDocx, extractFailed, extractXlsx, formatMarkdownTable } from "./extract-documents.js";
import type { ExtractedDocument, IcsEventSummary } from "./file-model.js";
import { DOCX_MIME, extensionOf, isExplicitBinary, normalizeMime, XLSX_MIME } from "./mime.js";

const MAX_PDF_PAGES = 50;
const PDF_PAGE_CONCURRENCY = 4;
const MAX_CSV_ROWS = 500;
const MAX_CSV_COLS = 50;
const MAX_ICS_EVENTS = 200;
const MAX_ICS_DESCRIPTION_CHARS = 1000;

const utf8Decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });
const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

/** Text and metadata out of stored documents: PDF, DOCX, XLSX, CSV/TSV, ICS and plain text. */
export class Extract extends Context.Service<
  Extract,
  {
    readonly extract: (bytes: Uint8Array, name: string, mime: string) => Effect.Effect<ExtractedDocument, ExtractFailed>;
  }
>()("@kiko/server/files/Extract") {}

function hasPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

type Unpdf = typeof import("unpdf");
type PdfDocument = Awaited<ReturnType<Unpdf["getDocumentProxy"]>>;

const pageText = (pdf: PdfDocument, pageNumber: number) =>
  Effect.acquireUseRelease(
    Effect.tryPromise({ try: () => pdf.getPage(pageNumber), catch: extractFailed }),
    (page) =>
      Effect.tryPromise({ try: () => page.getTextContent(), catch: extractFailed }).pipe(
        Effect.map((content) =>
          content.items.map((item) => ("str" in item ? `${item.str}${item.hasEOL ? "\n" : ""}` : "")).join(""),
        ),
      ),
    (page) => Effect.sync(() => page.cleanup()),
  );

const extractPdf = (unpdf: Unpdf, bytes: Uint8Array) =>
  Effect.acquireUseRelease(
    Effect.tryPromise({ try: () => unpdf.getDocumentProxy(bytes.slice()), catch: extractFailed }),
    (pdf) =>
      Effect.gen(function* () {
        const totalPages = pdf.numPages;
        const pagesToExtract = Math.min(totalPages, MAX_PDF_PAGES);
        const pageNumbers = Array.from({ length: pagesToExtract }, (_, idx) => idx + 1);
        const pageTexts = yield* Effect.forEach(pageNumbers, (n) => pageText(pdf, n), {
          concurrency: PDF_PAGE_CONCURRENCY,
        });
        const rawText = pageTexts
          .join("\n")
          .replace(/[^\S\n]+/g, " ")
          .replace(/ ?\n ?/g, "\n")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        const capped = capText(rawText);
        const truncated = totalPages > MAX_PDF_PAGES || capped.truncated;
        return {
          kind: "pdf",
          text: capped.text,
          metadata: {
            pages: totalPages,
            extractedPages: pagesToExtract,
            ...(truncated ? { truncated: true } : {}),
          },
        } satisfies ExtractedDocument;
      }),
    (pdf) =>
      Effect.tryPromise({
        try: async () => {
          await pdf.cleanup(false);
          await pdf.loadingTask.destroy();
        },
        catch: extractFailed,
      }).pipe(Effect.ignore),
  );

const extractCsv = Effect.fnUntraced(function* (bytes: Uint8Array, isTsv: boolean) {
  const raw = utf8Decoder.decode(bytes).replace(/^\uFEFF/, "");
  const delimiter = isTsv ? "\t" : ",";
  const collected = yield* Stream.make(raw).pipe(
    Stream.pipeThroughChannel(Csv.decodeString({ delimiter, ignoreEmptyLines: true })),
    Stream.filter((row) => row.some((cell) => cell.trim().length > 0)),
    Stream.take(MAX_CSV_ROWS + 1),
    Stream.runCollect,
    Effect.mapError(extractFailed),
  );
  const allRows = [...collected].map((row) => row.map((cell) => String(cell ?? "")));
  const hitRowCap = allRows.length > MAX_CSV_ROWS;
  const visibleRows = hitRowCap ? allRows.slice(0, MAX_CSV_ROWS) : allRows;
  const colCount = visibleRows.reduce((max, row) => Math.max(max, row.length), 0);
  const truncated = hitRowCap || colCount > MAX_CSV_COLS;
  const capped = capText(formatMarkdownTable(visibleRows, MAX_CSV_COLS));
  return {
    kind: "csv",
    text: capped.text,
    metadata: {
      rows: visibleRows.length,
      columns: colCount,
      delimiter,
      ...(truncated || capped.truncated ? { truncated: true } : {}),
    },
  } satisfies ExtractedDocument;
});

function formatIcalAddress(prop: ICAL.Property): string {
  const rawVal = prop.getFirstValue();
  const address = typeof rawVal === "string" ? rawVal.replace(/^mailto:/i, "").trim() : "";
  const cn = prop.getParameter("cn");
  const cnText = typeof cn === "string" ? cn.trim() : "";
  const partstat = prop.getParameter("partstat");
  const statusText = typeof partstat === "string" && partstat.trim() ? ` (${partstat.trim()})` : "";
  if (cnText && address) return `${cnText} <${address}>${statusText}`;
  return `${cnText || address}${statusText}`.trim();
}

function readIcs(ical: typeof ICAL, bytes: Uint8Array): ExtractedDocument {
  const root = new ical.Component(ical.parse(utf8Decoder.decode(bytes)));
  const vevents = root.getAllSubcomponents("vevent");
  const blocks: string[] = [];
  const eventsMeta: IcsEventSummary[] = [];
  const limit = Math.min(vevents.length, MAX_ICS_EVENTS);
  for (let i = 0; i < limit; i++) {
    const vevent = vevents[i]!;
    const event = new ical.Event(vevent);
    const summary = event.summary?.trim() || "(Untitled event)";
    const start = event.startDate ? event.startDate.toString() : null;
    const end = event.endDate ? event.endDate.toString() : null;
    const location = event.location?.trim() || null;
    const organizerProp = vevent.getFirstProperty("organizer");
    const organizer = organizerProp ? formatIcalAddress(organizerProp) || null : null;
    const attendees = vevent
      .getAllProperties("attendee")
      .map((prop) => formatIcalAddress(prop))
      .filter((entry) => entry.length > 0);
    const description = event.description?.trim().slice(0, MAX_ICS_DESCRIPTION_CHARS) || null;
    eventsMeta.push({ summary, start, end, location, organizer, attendees });

    const lines: string[] = [`Event: ${summary}`];
    if (start) lines.push(`Start: ${start}`);
    if (end) lines.push(`End: ${end}`);
    if (location) lines.push(`Location: ${location}`);
    if (organizer) lines.push(`Organizer: ${organizer}`);
    if (attendees.length > 0) lines.push(`Attendees: ${attendees.join(", ")}`);
    if (description) lines.push(`Description: ${description}`);
    blocks.push(lines.join("\n"));
  }
  const capped = capText(blocks.join("\n\n"));
  return {
    kind: "ics",
    text: capped.text,
    metadata: {
      eventCount: vevents.length,
      events: eventsMeta,
      ...(vevents.length > MAX_ICS_EVENTS || capped.truncated ? { truncated: true } : {}),
    },
  };
}

function extractPlainText(bytes: Uint8Array): ExtractedDocument {
  if (bytes.includes(0)) {
    return { kind: "binary", text: null };
  }
  try {
    const capped = capText(strictUtf8Decoder.decode(bytes));
    return {
      kind: "text",
      text: capped.text,
      ...(capped.truncated ? { metadata: { truncated: true } } : {}),
    };
  } catch {
    return { kind: "binary", text: null };
  }
}

const make = Effect.gen(function* () {
  const unpdf = yield* Effect.cached(Effect.tryPromise({ try: () => import("unpdf"), catch: extractFailed }));
  const ical = yield* Effect.cached(
    Effect.tryPromise({ try: () => import("ical.js").then((mod) => mod.default ?? mod), catch: extractFailed }),
  );

  const read = (bytes: Uint8Array, name: string, mime: string): Effect.Effect<ExtractedDocument, ExtractFailed> => {
    const ext = extensionOf(name);
    const cleanMime = normalizeMime(mime);
    if (ext === "pdf" || cleanMime === "application/pdf" || hasPdfMagic(bytes)) {
      return Effect.flatMap(unpdf, (lib) => extractPdf(lib, bytes));
    }
    if (ext === "docx" || cleanMime === DOCX_MIME) return extractDocx(bytes);
    if (ext === "xlsx" || cleanMime === XLSX_MIME) return extractXlsx(bytes);
    if (ext === "csv" || ext === "tsv" || cleanMime === "text/csv" || cleanMime === "text/tab-separated-values") {
      return extractCsv(bytes, ext === "tsv" || cleanMime === "text/tab-separated-values");
    }
    if (ext === "ics" || cleanMime === "text/calendar") {
      return Effect.flatMap(ical, (lib) => Effect.try({ try: () => readIcs(lib, bytes), catch: extractFailed }));
    }
    if (isExplicitBinary(ext, cleanMime)) return Effect.succeed({ kind: "binary", text: null });
    return Effect.sync(() => extractPlainText(bytes));
  };

  /** A malformed document can make a parser throw; that is the document's failure, not a defect of the service. */
  const extract = Effect.fn("Extract.extract")((bytes: Uint8Array, name: string, mime: string) =>
    Effect.suspend(() => read(bytes, name, mime)).pipe(Effect.catchDefect((defect) => Effect.fail(extractFailed(defect)))),
  );

  return Extract.of({ extract });
});

export const layer = Layer.effect(Extract, make);
