import { SELF } from "./support/self.js";
import { describe, expect, it } from "vitest";

const OWNER = "oauth-csrf@test";
const REDIRECT = "https://client.example/cb";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

const register = async () => {
  const res = await SELF.fetch("https://kiko.local/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_name: "CSRF Probe", redirect_uris: [REDIRECT] }),
  });
  return ((await res.json()) as { client_id: string }).client_id;
};

const consentToken = async (clientId: string) => {
  const html = await (
    await SELF.fetch(
      `https://kiko.local/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(REDIRECT)}&code_challenge=${CHALLENGE}&scope=read`,
      { headers: { "x-kiko-owner": OWNER } },
    )
  ).text();
  return /name="csrf_token" value="([^"]+)"/.exec(html)![1]!;
};

const approve = (clientId: string, csrfToken: string, headers: Record<string, string> = {}, owner = OWNER) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ csrf_token: csrfToken, client_id: clientId, redirect_uri: REDIRECT, code_challenge: CHALLENGE, scope: "read", decision: "approve" })) {
    form.set(key, value);
  }
  return SELF.fetch("https://kiko.local/oauth/authorize", { method: "POST", headers: { "x-kiko-owner": owner, ...headers }, body: form, redirect: "manual" });
};

describe("OAuth consent", () => {
  it("issues a code only for the consent page's own token, posted from this origin", async () => {
    const clientId = await register();
    const token = await consentToken(clientId);
    const [nonce, expiresAt] = token.split(".");

    const forged = await approve(clientId, `${nonce}.${expiresAt}.not-the-signature`);
    expect(forged.status).toBe(403);
    const someoneElses = await approve(clientId, token, {}, "another-owner@test");
    expect(someoneElses.status).toBe(403);
    const crossSite = await approve(clientId, token, { origin: "https://attacker.example" });
    expect(crossSite.status).toBe(403);
    const crossSiteReferer = await approve(clientId, token, { referer: "https://attacker.example/page" });
    expect(crossSiteReferer.status).toBe(403);

    const approved = await approve(clientId, token, { origin: "https://kiko.local" });
    expect(approved.status).toBe(302);
    expect(new URL(approved.headers.get("location")!).searchParams.get("code")).toBeTruthy();
  });
});
