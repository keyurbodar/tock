import { describe, expect, it } from "vitest";
import { extractToolActivityPresentation } from "./toolPresentation";

const iconOf = (toolIcon: unknown) => extractToolActivityPresentation({ toolIcon }).toolIcon;
const sourceOf = (toolSource: unknown) => extractToolActivityPresentation({ toolSource }).toolSource;

describe("tool activity icons", () => {
  it("keeps a website icon with a web page and its favicons", () => {
    expect(
      iconOf({
        _tag: "website",
        pageUrl: " https://docs.example.com/guide ",
        faviconUrl: "https://docs.example.com/favicon.ico",
        faviconUrlDark: "data:image/png;base64,AAA",
      }),
    ).toEqual({
      _tag: "website",
      pageUrl: "https://docs.example.com/guide",
      faviconUrl: "https://docs.example.com/favicon.ico",
      faviconUrlDark: "data:image/png;base64,AAA",
    });
  });

  it("drops favicons that are not web or data images, and a website without a web page", () => {
    expect(iconOf({ _tag: "website", pageUrl: "http://a.example", faviconUrl: "javascript:alert(1)", faviconUrlDark: "not a url" })).toEqual({
      _tag: "website",
      pageUrl: "http://a.example/",
    });
    expect(iconOf({ _tag: "website", pageUrl: "data:text/html,hi", faviconUrl: "https://a.example/f.ico" })).toBeUndefined();
    expect(iconOf({ _tag: "website", pageUrl: "file:///etc/passwd" })).toBeUndefined();
    expect(iconOf({ _tag: "website", pageUrl: "   " })).toBeUndefined();
    expect(iconOf({ _tag: "website", pageUrl: `https://a.example/${"x".repeat(4100)}` })).toBeUndefined();
  });

  it("keeps a themed logo only with a web or data logo", () => {
    expect(iconOf({ _tag: "themed-logo", logoUrl: "https://a.example/logo.svg", logoUrlDark: "https://a.example/dark.svg" })).toEqual({
      _tag: "themed-logo",
      logoUrl: "https://a.example/logo.svg",
      logoUrlDark: "https://a.example/dark.svg",
    });
    expect(iconOf({ _tag: "themed-logo", logoUrl: "data:image/svg+xml,<svg/>", logoUrlDark: "ftp://a.example/x" })).toEqual({
      _tag: "themed-logo",
      logoUrl: "data:image/svg+xml,<svg/>",
    });
    expect(iconOf({ _tag: "themed-logo", logoUrl: "ftp://a.example/x" })).toBeUndefined();
  });

  it("keeps a native app by a plain app id or a display name", () => {
    expect(iconOf({ _tag: "native-app", app: { _tag: "app-id", appId: " com.apple.Safari " } })).toEqual({
      _tag: "native-app",
      app: { _tag: "app-id", appId: "com.apple.Safari" },
    });
    expect(iconOf({ _tag: "native-app", app: { _tag: "display-name", displayName: " Figma " } })).toEqual({
      _tag: "native-app",
      app: { _tag: "display-name", displayName: "Figma" },
    });
    expect(iconOf({ _tag: "native-app", app: { _tag: "app-id", appId: "com.apple/Safari" } })).toBeUndefined();
    expect(iconOf({ _tag: "native-app", app: { _tag: "display-name", displayName: "x".repeat(161) } })).toBeUndefined();
    expect(iconOf({ _tag: "native-app", app: { _tag: "app-id", displayName: "Figma" } })).toBeUndefined();
    expect(iconOf({ _tag: "native-app" })).toBeUndefined();
  });

  it("ignores unknown icons", () => {
    expect(iconOf({ _tag: "emoji", value: "x" })).toBeUndefined();
    expect(iconOf("https://a.example/f.ico")).toBeUndefined();
  });

  it("carries a source's icon with the source", () => {
    expect(
      sourceOf({ key: "web", name: "Web", kind: "integration", icon: { _tag: "themed-logo", logoUrl: "https://a.example/l.png" } }),
    ).toEqual({ key: "web", name: "Web", kind: "integration", icon: { _tag: "themed-logo", logoUrl: "https://a.example/l.png" } });
    expect(sourceOf({ key: "web", name: "Web", kind: "integration", icon: { _tag: "themed-logo" } })).toEqual({
      key: "web",
      name: "Web",
      kind: "integration",
    });
  });
});
