import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, bool, lit, map, obj, opt, str, union, unknown } from "@earendil-works/pi-schema";
import { FOLLOWUPS_TOOL, followupsOf } from "@tock/protocol";
import type { VisualSpecPatch } from "@tock/protocol/visual";
import { errText, okJson, type TockToolsDeps } from "./helpers.js";

const ProposePlanParams = obj({
  title: str({ minLength: 1 }),
  markdown: opt(str()),
  steps: opt(arr(str())),
  notes: opt(str()),
});
const DraftMessageParams = obj({
  to: opt(str()),
  subject: opt(str()),
  body: str({ minLength: 1 }),
  channel: opt(str()),
});
const ShowVisualParams = obj({
  id: opt(str()),
  title: opt(str()),
  spec: map(unknown()),
});
const UpdateVisualParams = obj({
  id: str({ minLength: 1 }),
  title: opt(str()),
  spec: opt(map(unknown())),
  statePatches: opt(arr(obj({ path: str({ minLength: 1 }), value: unknown() }))),
  specPatches: opt(
    arr(
      obj({
        op: union([lit("add"), lit("replace"), lit("remove")]),
        path: str({ minLength: 1 }),
        value: opt(unknown()),
      }),
    ),
  ),
  status: opt(union([lit("open"), lit("closed")])),
  close: opt(bool()),
});
const ShowSurfaceParams = obj({
  id: opt(str()),
  title: opt(str()),
  palette: opt(union([str(), arr(str())])),
  spec: opt(map(unknown())),
  layout: opt(arr(unknown())),
  data: opt(map(unknown())),
});
const UpdateSurfaceParams = obj({
  id: str({ minLength: 1 }),
  title: opt(str()),
  palette: opt(union([str(), arr(str())])),
  spec: opt(map(unknown())),
  layout: opt(arr(unknown())),
  data: opt(arr(obj({ path: str({ minLength: 1 }), value: unknown() }))),
  statePatches: opt(arr(obj({ path: str({ minLength: 1 }), value: unknown() }))),
  specPatches: opt(
    arr(
      obj({
        op: union([lit("add"), lit("replace"), lit("remove")]),
        path: str({ minLength: 1 }),
        value: opt(unknown()),
      }),
    ),
  ),
  status: opt(union([lit("open"), lit("closed")])),
  close: opt(bool()),
});
const SuggestFollowupsParams = obj({
  suggestions: arr(obj({ emoji: str(), label: str(), prompt: str() })),
});

export function createUiTools(deps: TockToolsDeps): ToolRegistration[] {
  const proposePlanTool = defineTool({
    name: "propose_plan",
    description:
      "Present a structured implementation plan card inline in the chat for the owner to review, copy, or approve.",
    parameters: ProposePlanParams,
    async execute(args) {
      const markdown =
        args.markdown?.trim() ||
        [
          args.steps?.length ? args.steps.map((s, i) => `${i + 1}. ${s}`).join("\n") : "",
          args.notes?.trim() ?? "",
        ]
          .filter(Boolean)
          .join("\n\n");
      if (!markdown) return errText("Provide markdown or steps for the plan.");
      return okJson({ ok: true, title: args.title, markdown });
    },
  });

  const draftMessageTool = defineTool({
    name: "draft_message",
    description:
      "Show an editable outgoing email or message draft card inline for the owner to review and edit before sending.",
    parameters: DraftMessageParams,
    async execute(args) {
      return okJson({
        ok: true,
        to: args.to,
        subject: args.subject,
        body: args.body,
        channel: args.channel ?? "Email draft",
      });
    },
  });

  const showVisualTool = defineTool({
    name: "show_visual",
    description:
      "Render a live-updating React-native visual card (charts, KPIs, animated status/pipeline trackers, tables, interactive controls) inline in chat using the @tock/protocol/visual json-render catalog. Full HTML pages belong strictly in Artifacts, never inline HTML.",
    parameters: ShowVisualParams,
    async execute(args, api) {
      const channelId = deps.getChannelForSession(String(api.conversationId))?.threadId ?? null;
      const saved = deps.surfaces.upsertVisual({
        id: args.id,
        channelId,
        title: args.title,
        spec: args.spec,
      });
      if (!saved.ok) {
        return errText(
          "Visual not shown. Fix these validation errors and call show_visual again:\n" +
            saved.problems.map((p) => `- ${p.path}: ${p.message}`).join("\n"),
        );
      }
      deps.onSurfaceUpdated(saved.surface);
      return okJson({
        ok: true,
        id: saved.surface.id,
        version: saved.surface.version,
        status: saved.surface.status,
        updatedAt: saved.surface.updatedAt,
        ...(saved.warnings.length ? { warnings: saved.warnings } : {}),
      });
    },
  });

  const updateVisualTool = defineTool({
    name: "update_visual",
    description:
      "Update an existing live visual card in place by id without duplicating it: patch reactive state values (statePatches), apply RFC 6902 JSON Patches (specPatches), replace the full spec, or close it.",
    parameters: UpdateVisualParams,
    async execute(args) {
      const updated = deps.surfaces.updateVisual({
        id: args.id,
        title: args.title,
        spec: args.spec,
        statePatches: args.statePatches,
        specPatches: args.specPatches as readonly VisualSpecPatch[] | undefined,
        status: args.status,
        close: args.close,
      });
      if (!updated.ok) {
        const detail = updated.problems?.map((p) => `- ${p.path}: ${p.message}`).join("\n");
        return errText(detail ? `${updated.error}\n${detail}` : updated.error);
      }
      deps.onSurfaceUpdated(updated.surface);
      return okJson({
        ok: true,
        id: updated.surface.id,
        version: updated.surface.version,
        status: updated.surface.status,
        updatedAt: updated.surface.updatedAt,
        ...(updated.warnings.length ? { warnings: updated.warnings } : {}),
      });
    },
  });

  const showSurfaceTool = defineTool({
    name: "show_surface",
    description:
      "Show a native interactive generative visual card inline in chat. Prefer show_visual with { spec }, or pass legacy { layout, data }.",
    parameters: ShowSurfaceParams,
    async execute(args, api) {
      const channelId = deps.getChannelForSession(String(api.conversationId))?.threadId ?? null;
      if (args.spec !== undefined) {
        const saved = deps.surfaces.upsertVisual({
          id: args.id,
          channelId,
          title: args.title,
          spec: args.spec,
        });
        if (!saved.ok) {
          return errText(
            "Visual not shown. Fix these and call show_surface again:\n" +
              saved.problems.map((p) => `- ${p.path}: ${p.message}`).join("\n"),
          );
        }
        deps.onSurfaceUpdated(saved.surface);
        return okJson({
          ok: true,
          id: saved.surface.id,
          version: saved.surface.version,
          status: saved.surface.status,
          updatedAt: saved.surface.updatedAt,
          ...(saved.warnings.length ? { warnings: saved.warnings } : {}),
        });
      }
      const saved = deps.surfaces.upsert({
        id: args.id,
        channelId,
        title: args.title,
        palette: args.palette,
        layout: args.layout,
        data: args.data,
      });
      if (!saved.ok) {
        return errText(
          "Surface not shown. Fix these and call show_surface again:\n" +
            saved.problems.map((p) => `- ${p.path}: ${p.message}`).join("\n"),
        );
      }
      deps.onSurfaceUpdated(saved.surface);
      return okJson({
        ok: true,
        id: saved.surface.id,
        version: saved.surface.version,
        status: saved.surface.status,
        updatedAt: saved.surface.updatedAt,
        ...(saved.warnings.length ? { warnings: saved.warnings } : {}),
      });
    },
  });

  const updateSurfaceTool = defineTool({
    name: "update_surface",
    description:
      "Update an existing visual or surface card in place by id: patch state/data values by JSON Pointer, apply specPatches, replace spec/layout, or close it.",
    parameters: UpdateSurfaceParams,
    async execute(args) {
      if (args.spec !== undefined || args.statePatches !== undefined || args.specPatches !== undefined) {
        const updated = deps.surfaces.updateVisual({
          id: args.id,
          title: args.title,
          spec: args.spec,
          statePatches: args.statePatches ?? args.data,
          specPatches: args.specPatches as readonly VisualSpecPatch[] | undefined,
          status: args.status,
          close: args.close,
        });
        if (!updated.ok) {
          const detail = updated.problems?.map((p) => `- ${p.path}: ${p.message}`).join("\n");
          return errText(detail ? `${updated.error}\n${detail}` : updated.error);
        }
        deps.onSurfaceUpdated(updated.surface);
        return okJson({
          ok: true,
          id: updated.surface.id,
          version: updated.surface.version,
          status: updated.surface.status,
          updatedAt: updated.surface.updatedAt,
          ...(updated.warnings.length ? { warnings: updated.warnings } : {}),
        });
      }
      const updated = deps.surfaces.update({
        id: args.id,
        title: args.title,
        palette: args.palette,
        layout: args.layout,
        dataPatches: args.data,
        close: args.close,
      });
      if (!updated.ok) {
        const detail = updated.problems?.map((p) => `- ${p.path}: ${p.message}`).join("\n");
        return errText(detail ? `${updated.error}\n${detail}` : updated.error);
      }
      deps.onSurfaceUpdated(updated.surface);
      return okJson({
        ok: true,
        id: updated.surface.id,
        version: updated.surface.version,
        status: updated.surface.status,
        updatedAt: updated.surface.updatedAt,
        ...(updated.warnings.length ? { warnings: updated.warnings } : {}),
      });
    },
  });

  const suggestFollowupsTool = defineTool({
    name: FOLLOWUPS_TOOL,
    description:
      "Offer the owner up to three next steps after your reply, shown as chips above the composer. Call it once, near the end of a turn that leaves obvious follow-ups. Each has one emoji, a 2 to 4 word label and the full prompt the owner would send. Skip it when nothing useful follows.",
    parameters: SuggestFollowupsParams,
    replay: "safe",
    async execute(args) {
      return okJson({ shown: followupsOf(args).length });
    },
  });

  return [
    proposePlanTool,
    draftMessageTool,
    showVisualTool,
    updateVisualTool,
    showSurfaceTool,
    updateSurfaceTool,
    suggestFollowupsTool,
  ];
}
