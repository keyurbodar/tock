import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { decodeJsonOr } from "../platform/Json.js";
import {
  normalizePalette,
  validateSurface,
  type SurfaceNode,
  type SurfacePalette,
} from "@kiko/protocol/surface";
import type { VisualSpec } from "@kiko/protocol/visual/patch";

export interface StoredSpec {
  readonly layout: readonly SurfaceNode[];
  readonly data: Readonly<Record<string, unknown>>;
  readonly palette?: SurfacePalette;
  readonly openui?: string;
  readonly visualSpec?: VisualSpec;
}

const decodeStoredJson = decodeJsonOr(Schema.Unknown, null);

export function parseStoredSpec(
  raw: string,
  isVisualSpec: (value: unknown) => value is VisualSpec,
): StoredSpec {
  const parsed = decodeStoredJson(raw);
  if (!Predicate.isObject(parsed)) {
    throw new Error("invalid_surface_spec");
  }
  const rec = parsed as {
    layout?: unknown;
    data?: unknown;
    palette?: unknown;
    openui?: unknown;
    visualSpec?: unknown;
  };
  if (typeof rec.openui === "string" && rec.openui.trim().length > 0) {
    return {
      layout: [],
      data: Predicate.isObject(rec.data) ? (rec.data as Record<string, unknown>) : {},
      openui: rec.openui,
    };
  }
  if (isVisualSpec(rec.visualSpec)) {
    return {
      layout: [],
      data:
        rec.visualSpec.state ??
        (Predicate.isObject(rec.data) ? (rec.data as Record<string, unknown>) : {}),
      visualSpec: rec.visualSpec,
    };
  }
  if (!Array.isArray(rec.layout)) {
    throw new Error("invalid_surface_spec");
  }
  const checked = validateSurface(rec.layout, rec.data);
  if (!checked.ok || checked.layout.length === 0) {
    throw new Error("invalid_surface_spec");
  }
  const palette = normalizePalette(rec.palette);
  return {
    layout: checked.layout,
    data: checked.data,
    ...(palette !== undefined ? { palette } : {}),
  };
}
