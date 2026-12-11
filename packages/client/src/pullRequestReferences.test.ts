import { describe, expect, it } from "vitest";
import { resolveChangeRequestMediaUrl } from "./pullRequestReferences";

describe("resolveChangeRequestMediaUrl", () => {
  const changeRequest = "https://git.example.com/acme/app/pull/12";

  it("resolves a root-relative upload on the forge's origin", () => {
    expect(resolveChangeRequestMediaUrl("/api/attachments/42", changeRequest)).toBe(
      "https://git.example.com/api/attachments/42",
    );
  });

  it("leaves absolute, protocol-relative and relative URLs alone", () => {
    expect(resolveChangeRequestMediaUrl("https://cdn.example.com/a.png", changeRequest)).toBe(
      "https://cdn.example.com/a.png",
    );
    expect(resolveChangeRequestMediaUrl("//cdn.example.com/a.png", changeRequest)).toBe("//cdn.example.com/a.png");
    expect(resolveChangeRequestMediaUrl("/\\cdn.example.com/a.png", changeRequest)).toBe("/\\cdn.example.com/a.png");
    expect(resolveChangeRequestMediaUrl("images/a.png", changeRequest)).toBe("images/a.png");
  });

  it("keeps the upload path when the change request URL does not parse", () => {
    expect(resolveChangeRequestMediaUrl("/api/attachments/42", "not a url")).toBe("/api/attachments/42");
  });
});
