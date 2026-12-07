import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, bool, map, num, obj, opt, str, union, unknown } from "@earendil-works/pi-schema";
import { FOLLOWUPS_TOOL, followupsOf } from "@tock/protocol";
import {
  HTML_PREVIEW_TOOL_NAME,
  HTML_RENDER_LAYOUT_GUIDE,
  HTML_RENDER_MAX_FIT_HEIGHT,
  HTML_RENDER_THEME_GUIDE,
  HTML_RENDER_TOOL_NAME,
} from "@tock/protocol/html-render";
import { resolveHtmlSource } from "../host-actions.js";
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
const ShowSurfaceParams = obj({
  id: opt(str()),
  title: opt(str()),
  palette: opt(union([str(), arr(str())])),
  layout: arr(unknown()),
  data: opt(map(unknown())),
});
const UpdateSurfaceParams = obj({
  id: str({ minLength: 1 }),
  title: opt(str()),
  palette: opt(union([str(), arr(str())])),
  layout: opt(arr(unknown())),
  data: opt(arr(obj({ path: str({ minLength: 1 }), value: unknown() }))),
  close: opt(bool()),
});
const HtmlPreviewParams = obj({ html: opt(str()), path: opt(str()) });
const HtmlRenderParams = obj({
  title: str(),
  html: opt(str()),
  path: opt(str()),
  id: opt(str()),
  height: opt(num()),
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

  const showSurfaceTool = defineTool({
    name: "show_surface",
    description:
      "Show a native interactive generative card (form, picker, KPI stats, table, breakdown, checklist, or standard chart) inline in the chat using the semantic Surface catalog.",
    parameters: ShowSurfaceParams,
    async execute(args, api) {
      const channelId = deps.getChannelForSession(String(api.conversationId))?.threadId ?? null;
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
      "Update an existing Surface in place by id: patch data values by JSON Pointer, replace its layout, or close it.",
    parameters: UpdateSurfaceParams,
    async execute(args) {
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

  const htmlPreviewTool = defineTool({
    name: HTML_PREVIEW_TOOL_NAME,
    description:
      "Check an HTML page privately in the Worker before html_render (never shown to the user). Pass inline html or a workspace path (/workspace/*.html). Validates layout rules (no vh / root height:100%), checks every inline <script> for JS syntax errors in the djs WASM sandbox, checks sandbox compatibility and attachments, and returns problems and warnings so you can iterate in code before publishing.",
    parameters: HtmlPreviewParams,
    replay: "safe",
    async execute(args, api) {
      const source = resolveHtmlSource(deps.workspace, args, deps.getChannelForSession(String(api.conversationId))?.threadId);
      if (!source.ok) {
        return {
          ...okJson({ ok: false, problems: [source.error], warnings: [] }),
          isError: true as const,
        };
      }
      return okJson(await deps.djs.previewHtml(source.html));
    },
  });

  const htmlRenderTool = defineTool({
    name: HTML_RENDER_TOOL_NAME,
    description: `Show a finished HTML page (bespoke illustration, timeline, map, Canvas/SVG/3D visual, simulation, or mockup) inline in this thread, above your final reply. Replaces legacy show_visual. Pass title, optional height (80-2000), optional id to update in place, and exactly one of html or workspace path (/workspace/*.html). Run html_preview first to iterate privately in the Worker. Do not announce or restate the page. Frame fits height to ${HTML_RENDER_MAX_FIT_HEIGHT}px. ${HTML_RENDER_LAYOUT_GUIDE} ${HTML_RENDER_THEME_GUIDE}`,
    parameters: HtmlRenderParams,
    async execute(args, api) {
      const channelId = deps.getChannelForSession(String(api.conversationId))?.threadId;
      const source = resolveHtmlSource(deps.workspace, args, channelId);
      if (!source.ok) return errText(`Not shown. ${source.error}`);

      const preview = await deps.djs.previewHtml(source.html);
      if (!preview.ok) {
        return errText(
          "Not shown. Fix every problem (iterate via file_write + html_preview) and call html_render again:\n- " +
            preview.problems.join("\n- "),
        );
      }

      const saved = deps.visuals.upsert({
        id: args.id,
        ...(channelId !== undefined ? { channelId } : {}),
        title: args.title,
        html: source.html,
        height: args.height,
      });
      if (!saved.ok) {
        return errText(
          "Not shown. Fix every problem and call html_render again:\n- " +
            saved.problems.join("\n- "),
        );
      }
      const { id, title, version, height, updatedAt } = saved.visual;
      return okJson({
        id,
        title,
        version,
        height,
        updatedAt,
        ...(preview.warnings.length ? { warnings: preview.warnings } : {}),
        message:
          "Shown to the reader above your reply. Don't mention or describe the page; reply with only what it doesn't already say.",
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
    showSurfaceTool,
    updateSurfaceTool,
    htmlPreviewTool,
    htmlRenderTool,
    suggestFollowupsTool,
  ];
}
