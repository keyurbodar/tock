import { describe, expect, it } from "vitest";
import { codexArtifactTemplatePresentationLabel, resolveCodexArtifactTemplate } from "./codexArtifactTemplates";

const valid = {
  artifact_kind: "presentation",
  display_name: "  Quarterly deck ",
  skill_directory: "/Users/me/.codex/skills/artifact-template-deck",
  skill_name: "artifact-template-deck",
};

describe("resolveCodexArtifactTemplate", () => {
  it("reads a template from its attributes, trimming the display name", () => {
    expect(resolveCodexArtifactTemplate(valid)).toEqual({
      artifactKind: "presentation",
      displayName: "Quarterly deck",
      skillDirectory: "/Users/me/.codex/skills/artifact-template-deck",
      skillName: "artifact-template-deck",
    });
    expect(resolveCodexArtifactTemplate({ ...valid, gallery_kind: "imagegen" })).toMatchObject({ galleryKind: "imagegen" });
  });

  it.each([
    "/opt/skills/deck",
    "C:\\skills\\deck",
    "d:/skills/deck",
    "\\\\server\\share\\deck",
    "//server/share/deck",
  ])("accepts the absolute skill directory %s", (skill_directory) => {
    expect(resolveCodexArtifactTemplate({ ...valid, skill_directory })?.skillDirectory).toBe(skill_directory);
  });

  it.each(["skills/deck", "./skills/deck", "~/skills/deck", "C:skills", "//server", ""])(
    "rejects the relative skill directory %j",
    (skill_directory) => {
      expect(resolveCodexArtifactTemplate({ ...valid, skill_directory })).toBeNull();
    },
  );

  it.each([
    ["no attributes", null],
    ["an unknown artifact kind", { ...valid, artifact_kind: "video" }],
    ["a blank display name", { ...valid, display_name: "   " }],
    ["no skill directory", { ...valid, skill_directory: undefined }],
    ["a skill outside the artifact templates", { ...valid, skill_name: "deck" }],
    ["no skill name", { ...valid, skill_name: null }],
    ["an unknown gallery", { ...valid, gallery_kind: "video" }],
  ])("rejects %s", (_reason, attributes) => {
    expect(resolveCodexArtifactTemplate(attributes)).toBeNull();
  });
});

describe("codexArtifactTemplatePresentationLabel", () => {
  it("names each kind's template", () => {
    expect(codexArtifactTemplatePresentationLabel("google-sheets")).toBe("Google Sheet template");
    expect(codexArtifactTemplatePresentationLabel("slack")).toBe("Slack template");
  });
});
