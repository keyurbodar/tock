export type ArtifactMode = "view" | "inspect" | "select";

export type ArtifactAppearance = "dark" | "light";

export type ArtifactKind = "data" | "page" | "markdown";

export interface ProvenanceTable {
  readonly columns: readonly string[];
  readonly rows: readonly Record<string, unknown>[];
  readonly updatedAt?: number;
}

export type ProvenanceMap = Readonly<Record<string, ProvenanceTable>>;

export interface ThemeSpec {
  readonly name?: string;
  readonly appearance?: ArtifactAppearance;
  readonly vars: Readonly<Record<string, string>>;
  readonly palette?: readonly string[];
}

export interface ArtifactManifest {
  readonly id?: string;
  readonly title: string;
  readonly kind: ArtifactKind;
  readonly appearance?: ArtifactAppearance;
  readonly theme?: ThemeSpec | string;
  readonly updatedAt?: number;
  readonly sources?: readonly string[];
}

export interface HostThemeMessage {
  readonly type: "artifact:theme";
  readonly vars: Record<string, string>;
  readonly appearance?: ArtifactAppearance;
}

export interface HostDataMessage {
  readonly type: "artifact:data";
  readonly provenance: Record<string, ProvenanceTable>;
}

export interface HostModeMessage {
  readonly type: "artifact:mode";
  readonly mode: ArtifactMode;
}

export interface HostHighlightMessage {
  readonly type: "artifact:highlight";
  readonly source?: string;
  readonly row?: number;
  readonly col?: string;
}

export type HostToArtifactMessage =
  | HostThemeMessage
  | HostDataMessage
  | HostModeMessage
  | HostHighlightMessage;

export interface ArtifactReadyMessage {
  readonly type: "artifact:ready";
  readonly height: number;
}

export interface ArtifactResizeMessage {
  readonly type: "artifact:resize";
  readonly height: number;
}

export interface ArtifactInspectMessage {
  readonly type: "artifact:inspect";
  readonly source: string;
  readonly row: number;
  readonly col: string;
  readonly value: unknown;
  readonly formatted?: string;
}

export type PageDataSelectionKind = "text" | "element" | "provenance";

export type PageDataScrollPosition = "top" | "middle" | "bottom";

export interface PageDataContext {
  readonly mode: ArtifactMode;
  readonly dirty: boolean;
  readonly scrollPosition: PageDataScrollPosition;
  readonly designSystem?: string;
  readonly warnings: number;
  readonly failures: number;
}

export interface PageDataPayload {
  readonly artifactId?: string;
  readonly slug?: string;
  readonly title: string;
  readonly kind: string;
  readonly version?: number;
  readonly writeTo?: string;
  readonly selectionKind: PageDataSelectionKind;
  readonly selector?: string;
  readonly text?: string;
  readonly sources?: readonly string[];
  readonly visible?: boolean;
  readonly childCount?: number;
  readonly box?: { readonly w: number; readonly h: number };
  readonly pageContext?: PageDataContext;
}

export interface ArtifactRequestAgentMessage {
  readonly type: "artifact:request-agent";
  readonly title: string;
  readonly selectedText: string;
  readonly request: string;
  readonly draftPath?: string;
  readonly referenceSpec?: string;
  readonly rawData?: unknown;
  readonly prompt?: string;
  readonly context?: string;
  readonly selection?: string;
  readonly pageData?: PageDataPayload;
}

export type ArtifactToHostMessage =
  | ArtifactReadyMessage
  | ArtifactResizeMessage
  | ArtifactInspectMessage
  | ArtifactRequestAgentMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isArtifactMode(value: unknown): value is ArtifactMode {
  return value === "view" || value === "inspect" || value === "select";
}

function isArtifactAppearance(value: unknown): value is ArtifactAppearance {
  return value === "dark" || value === "light";
}

function isPageDataSelectionKind(value: unknown): value is PageDataSelectionKind {
  return value === "text" || value === "element" || value === "provenance";
}

function isPageDataScrollPosition(value: unknown): value is PageDataScrollPosition {
  return value === "top" || value === "middle" || value === "bottom";
}

function parsePageDataContext(value: unknown): PageDataContext | null {
  if (!isRecord(value)) return null;
  const mode = value["mode"];
  const dirty = value["dirty"];
  const scrollPosition = value["scrollPosition"];
  const designSystem = value["designSystem"];
  const warnings = value["warnings"];
  const failures = value["failures"];
  if (!isArtifactMode(mode)) return null;
  if (typeof dirty !== "boolean") return null;
  if (!isPageDataScrollPosition(scrollPosition)) return null;
  if (designSystem !== undefined && typeof designSystem !== "string") return null;
  if (!isFiniteNumber(warnings) || warnings < 0) return null;
  if (!isFiniteNumber(failures) || failures < 0) return null;
  return {
    mode,
    dirty,
    scrollPosition,
    ...(designSystem !== undefined ? { designSystem } : {}),
    warnings,
    failures,
  };
}

export function parsePageDataPayload(value: unknown): PageDataPayload | null {
  if (!isRecord(value)) return null;
  const artifactId = value["artifactId"];
  const slug = value["slug"];
  const title = value["title"];
  const kind = value["kind"];
  const version = value["version"];
  const writeTo = value["writeTo"];
  const selectionKind = value["selectionKind"];
  const selector = value["selector"];
  const text = value["text"];
  const rawSources = value["sources"];
  const rawPageContext = value["pageContext"];

  if (artifactId !== undefined && typeof artifactId !== "string") return null;
  if (slug !== undefined && typeof slug !== "string") return null;
  if (typeof title !== "string") return null;
  if (typeof kind !== "string") return null;
  if (version !== undefined && !isFiniteNumber(version)) return null;
  if (writeTo !== undefined && typeof writeTo !== "string") return null;
  if (!isPageDataSelectionKind(selectionKind)) return null;
  if (selector !== undefined && typeof selector !== "string") return null;
  if (text !== undefined && typeof text !== "string") return null;

  let sources: string[] | undefined;
  if (rawSources !== undefined) {
    if (!Array.isArray(rawSources)) return null;
    sources = [];
    for (const entry of rawSources) {
      if (typeof entry !== "string") return null;
      sources.push(entry);
    }
  }

  let pageContext: PageDataContext | undefined;
  if (rawPageContext !== undefined) {
    const parsedContext = parsePageDataContext(rawPageContext);
    if (parsedContext === null) return null;
    pageContext = parsedContext;
  }

  const rawVisible = value["visible"];
  const rawChildCount = value["childCount"];
  const rawBox = value["box"];
  if (rawVisible !== undefined && typeof rawVisible !== "boolean") return null;
  if (rawChildCount !== undefined && !isFiniteNumber(rawChildCount)) return null;
  let box: { readonly w: number; readonly h: number } | undefined;
  if (rawBox !== undefined) {
    if (!isRecord(rawBox) || !isFiniteNumber(rawBox["w"]) || !isFiniteNumber(rawBox["h"])) return null;
    box = { w: rawBox["w"], h: rawBox["h"] };
  }

  return {
    ...(artifactId !== undefined ? { artifactId } : {}),
    ...(slug !== undefined ? { slug } : {}),
    title,
    kind,
    ...(version !== undefined ? { version } : {}),
    ...(writeTo !== undefined ? { writeTo } : {}),
    selectionKind,
    ...(selector !== undefined ? { selector } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(sources !== undefined ? { sources } : {}),
    ...(rawVisible !== undefined ? { visible: rawVisible } : {}),
    ...(rawChildCount !== undefined ? { childCount: rawChildCount } : {}),
    ...(box !== undefined ? { box } : {}),
    ...(pageContext !== undefined ? { pageContext } : {}),
  };
}

function parseStringRecord(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string") return null;
    out[key] = entry;
  }
  return out;
}

function parseProvenanceTable(value: unknown): ProvenanceTable | null {
  if (!isRecord(value)) return null;
  const rawColumns = value["columns"];
  const rawRows = value["rows"];
  const rawUpdatedAt = value["updatedAt"];

  if (!Array.isArray(rawColumns) || !Array.isArray(rawRows)) return null;

  const columns: string[] = [];
  for (const col of rawColumns) {
    if (typeof col !== "string") return null;
    columns.push(col);
  }

  const rows: Record<string, unknown>[] = [];
  for (const row of rawRows) {
    if (!isRecord(row)) return null;
    rows.push({ ...row });
  }

  if (rawUpdatedAt !== undefined && !isFiniteNumber(rawUpdatedAt)) return null;

  return rawUpdatedAt !== undefined
    ? { columns, rows, updatedAt: rawUpdatedAt }
    : { columns, rows };
}

function parseProvenanceMap(value: unknown): Record<string, ProvenanceTable> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, ProvenanceTable> = {};
  for (const [sourceId, tableValue] of Object.entries(value)) {
    const parsed = parseProvenanceTable(tableValue);
    if (parsed === null) return null;
    out[sourceId] = parsed;
  }
  return out;
}

export function parseHostMessage(input: unknown): HostToArtifactMessage | null {
  if (!isRecord(input)) return null;
  const type = input["type"];
  if (typeof type !== "string") return null;

  switch (type) {
    case "artifact:theme": {
      const vars = parseStringRecord(input["vars"]);
      if (vars === null) return null;
      const appearance = input["appearance"];
      if (appearance !== undefined && !isArtifactAppearance(appearance)) return null;
      return appearance !== undefined
        ? { type: "artifact:theme", vars, appearance }
        : { type: "artifact:theme", vars };
    }
    case "artifact:data": {
      const provenance = parseProvenanceMap(input["provenance"]);
      if (provenance === null) return null;
      return { type: "artifact:data", provenance };
    }
    case "artifact:mode": {
      const mode = input["mode"];
      if (!isArtifactMode(mode)) return null;
      return { type: "artifact:mode", mode };
    }
    case "artifact:highlight": {
      const source = input["source"];
      const row = input["row"];
      const col = input["col"];
      if (source !== undefined && typeof source !== "string") return null;
      if (row !== undefined && !isFiniteNumber(row)) return null;
      if (col !== undefined && typeof col !== "string") return null;
      return {
        type: "artifact:highlight",
        ...(source !== undefined ? { source } : {}),
        ...(row !== undefined ? { row } : {}),
        ...(col !== undefined ? { col } : {}),
      };
    }
    default:
      return null;
  }
}

export function parseArtifactMessage(input: unknown): ArtifactToHostMessage | null {
  if (!isRecord(input)) return null;
  const type = input["type"];
  if (typeof type !== "string") return null;

  switch (type) {
    case "artifact:ready": {
      const height = input["height"];
      if (!isFiniteNumber(height) || height < 0) return null;
      return { type: "artifact:ready", height };
    }
    case "artifact:resize": {
      const height = input["height"];
      if (!isFiniteNumber(height) || height < 0) return null;
      return { type: "artifact:resize", height };
    }
    case "artifact:inspect": {
      const source = input["source"];
      const row = input["row"];
      const col = input["col"];
      const formatted = input["formatted"];
      if (typeof source !== "string") return null;
      if (!isFiniteNumber(row)) return null;
      if (typeof col !== "string") return null;
      if (formatted !== undefined && typeof formatted !== "string") return null;
      return {
        type: "artifact:inspect",
        source,
        row,
        col,
        value: input["value"],
        ...(formatted !== undefined ? { formatted } : {}),
      };
    }
    case "artifact:request-agent": {
      const title = input["title"];
      const selectedText = input["selectedText"];
      const request = input["request"];
      const draftPath = input["draftPath"];
      const referenceSpec = input["referenceSpec"];
      const prompt = input["prompt"];
      const context = input["context"];
      const selection = input["selection"];
      const rawPageData = input["pageData"];
      if (typeof title !== "string") return null;
      if (typeof selectedText !== "string") return null;
      if (typeof request !== "string") return null;
      if (draftPath !== undefined && typeof draftPath !== "string") return null;
      if (referenceSpec !== undefined && typeof referenceSpec !== "string") return null;
      if (prompt !== undefined && typeof prompt !== "string") return null;
      if (context !== undefined && typeof context !== "string") return null;
      if (selection !== undefined && typeof selection !== "string") return null;
      let pageData: PageDataPayload | undefined;
      if (rawPageData !== undefined) {
        const parsedPageData = parsePageDataPayload(rawPageData);
        if (parsedPageData === null) return null;
        pageData = parsedPageData;
      }
      return {
        type: "artifact:request-agent",
        title,
        selectedText,
        request,
        ...(draftPath !== undefined ? { draftPath } : {}),
        ...(referenceSpec !== undefined ? { referenceSpec } : {}),
        ...("rawData" in input && input["rawData"] !== undefined
          ? { rawData: input["rawData"] }
          : {}),
        ...(prompt !== undefined ? { prompt } : {}),
        ...(context !== undefined ? { context } : {}),
        ...(selection !== undefined ? { selection } : {}),
        ...(pageData !== undefined ? { pageData } : {}),
      };
    }
    default:
      return null;
  }
}

export interface BridgeIframeTarget {
  readonly contentWindow: {
    postMessage(message: unknown, targetOrigin: string): void;
  } | null;
}

export interface BridgeWindowTarget {
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

export interface HostBridgeHandlers {
  readonly onReady?: (message: ArtifactReadyMessage) => void;
  readonly onResize?: (message: ArtifactResizeMessage) => void;
  readonly onInspect?: (message: ArtifactInspectMessage) => void;
  readonly onRequestAgent?: (message: ArtifactRequestAgentMessage) => void;
  readonly onMessage?: (message: ArtifactToHostMessage) => void;
}

export interface HostBridgeOptions {
  readonly targetOrigin?: string;
  readonly expectedOrigin?: string;
  readonly windowTarget?: BridgeWindowTarget;
}

export interface HostBridge {
  readonly send: (message: HostToArtifactMessage) => boolean;
  readonly setTheme: (vars: Record<string, string>, appearance?: ArtifactAppearance) => boolean;
  readonly setData: (provenance: Record<string, ProvenanceTable>) => boolean;
  readonly setMode: (mode: ArtifactMode) => boolean;
  readonly highlight: (target: { source?: string; row?: number; col?: string }) => boolean;
  readonly destroy: () => void;
}

export function createHostBridge(
  iframe: BridgeIframeTarget,
  handlers: HostBridgeHandlers,
  options: HostBridgeOptions = {},
): HostBridge {
  const targetOrigin = options.targetOrigin ?? "*";
  const expectedOrigin = options.expectedOrigin;
  const defaultWindow = (globalThis as { readonly window?: BridgeWindowTarget }).window;
  const windowTarget: BridgeWindowTarget | undefined = options.windowTarget ?? defaultWindow;

  let destroyed = false;

  const onMessageEvent = (event: MessageEvent) => {
    if (destroyed) return;
    if (iframe.contentWindow === null || event.source !== iframe.contentWindow) return;
    if (expectedOrigin !== undefined && event.origin !== expectedOrigin) return;

    const message = parseArtifactMessage(event.data);
    if (message === null) return;

    switch (message.type) {
      case "artifact:ready":
        handlers.onReady?.(message);
        break;
      case "artifact:resize":
        handlers.onResize?.(message);
        break;
      case "artifact:inspect":
        handlers.onInspect?.(message);
        break;
      case "artifact:request-agent":
        handlers.onRequestAgent?.(message);
        break;
      default: {
        const _exhaustive: never = message;
        return _exhaustive;
      }
    }
    handlers.onMessage?.(message);
  };

  windowTarget?.addEventListener("message", onMessageEvent);

  const send = (message: HostToArtifactMessage): boolean => {
    if (destroyed || iframe.contentWindow === null) return false;
    // Validate appearance/mode and payload shape before posting so malformed
    // runtime values (e.g. setMode("edit")) never reach the artifact frame.
    if (parseHostMessage(message) === null) return false;
    iframe.contentWindow.postMessage(message, targetOrigin);
    return true;
  };

  return {
    send,
    setTheme: (vars, appearance) =>
      send(
        appearance !== undefined
          ? { type: "artifact:theme", vars, appearance }
          : { type: "artifact:theme", vars },
      ),
    setData: (provenance) => send({ type: "artifact:data", provenance }),
    setMode: (mode) => send({ type: "artifact:mode", mode }),
    highlight: (target) =>
      send({
        type: "artifact:highlight",
        ...(target.source !== undefined ? { source: target.source } : {}),
        ...(target.row !== undefined ? { row: target.row } : {}),
        ...(target.col !== undefined ? { col: target.col } : {}),
      }),
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      windowTarget?.removeEventListener("message", onMessageEvent);
    },
  };
}
