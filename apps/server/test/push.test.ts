import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import * as Push from "../src/automation/Push.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { testSeed } from "./support/domain.js";

const testEnv = env as unknown as WorkerEnv;

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

describe("Web Push delivery", () => {
  it("sends one signed aes128gcm message per device, records delivery, and drops gone subscriptions", async () => {
    const vapid = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const privateJwk = (await crypto.subtle.exportKey("jwk", vapid.privateKey)) as JsonWebKey;
    const vapidPublic = new Uint8Array((await crypto.subtle.exportKey("raw", vapid.publicKey)) as ArrayBuffer);
    const device = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = base64Url(new Uint8Array((await crypto.subtle.exportKey("raw", device.publicKey)) as ArrayBuffer));
    const auth = base64Url(crypto.getRandomValues(new Uint8Array(16)));

    const sent: Array<{ url: string; init: RequestInit }> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      sent.push({ url: String(url), init: init ?? {} });
      return new Response(null, { status: String(url).endsWith("/gone") ? 410 : 201 });
    });
    try {
      const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("push-delivery@test"));
      await runInDurableObject(stub, async (_instance, state) => {
        const domain = makeDomainRuntime(
          testSeed({
            ctx: state,
            env: {
              ...testEnv,
              VAPID_PUBLIC_KEY: base64Url(vapidPublic),
              VAPID_PRIVATE_KEY: privateJwk.d!,
              VAPID_SUBJECT: "mailto:owner@kiko.test",
            },
          }),
        );
        const push = domain.runSync(Push.Push);
        await domain.runPromise(push.subscribe("https://push.example/live", p256dh, auth, "Phone"));
        await domain.runPromise(push.subscribe("https://push.example/gone", p256dh, auth, "Old laptop"));
        await domain.runPromise(push.subscribe("not a url", p256dh, auth, "Broken"));

        expect(await domain.runPromise(push.deliverOffline("Build failed", "main is red", "urgent", "s1"))).toEqual({ sent: 1, failed: 2 });

        expect(sent.map((s) => s.url).sort()).toEqual(["https://push.example/gone", "https://push.example/live"]);
        const live = sent.find((s) => s.url.endsWith("/live"))!;
        const headers = new Headers(live.init.headers as HeadersInit);
        expect(live.init.redirect).toBe("manual");
        expect(headers.get("content-encoding")).toBe("aes128gcm");
        expect(headers.get("urgency")).toBe("high");
        const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.get("authorization")!)!;
        expect(key).toBe(base64Url(vapidPublic));
        const [header, claims, signature] = token!.split(".");
        const verified = await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          vapid.publicKey,
          fromBase64Url(signature!),
          new TextEncoder().encode(`${header}.${claims}`),
        );
        expect(verified).toBe(true);
        expect(JSON.parse(new TextDecoder().decode(fromBase64Url(claims!)))).toMatchObject({
          aud: "https://push.example",
          sub: "mailto:owner@kiko.test",
        });

        const devices = await domain.runPromise(push.listDevices());
        expect(devices.map((d) => d.label).sort()).toEqual(["Broken", "Phone"]);
        expect(devices.find((d) => d.label === "Phone")?.lastDeliveredAt).toEqual(expect.any(Number));
        expect(devices.find((d) => d.label === "Broken")?.failedAt).toEqual(expect.any(Number));
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("asks push services for the urgency the alert carries", async () => {
    const vapid = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const privateJwk = (await crypto.subtle.exportKey("jwk", vapid.privateKey)) as JsonWebKey;
    const vapidPublic = new Uint8Array((await crypto.subtle.exportKey("raw", vapid.publicKey)) as ArrayBuffer);
    const device = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = base64Url(new Uint8Array((await crypto.subtle.exportKey("raw", device.publicKey)) as ArrayBuffer));
    const auth = base64Url(crypto.getRandomValues(new Uint8Array(16)));
    const urgencies: Array<string | null> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      urgencies.push(new Headers(init?.headers as HeadersInit).get("urgency"));
      return new Response(null, { status: 201 });
    });
    try {
      const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("push-urgency@test"));
      await runInDurableObject(stub, async (_instance, state) => {
        const domain = makeDomainRuntime(
          testSeed({ ctx: state, env: { ...testEnv, VAPID_PUBLIC_KEY: base64Url(vapidPublic), VAPID_PRIVATE_KEY: privateJwk.d! } }),
        );
        const push = domain.runSync(Push.Push);
        await domain.runPromise(push.subscribe("https://push.example/device", p256dh, auth, "Phone"));
        for (const urgency of ["low", "normal", "urgent"] as const) {
          await domain.runPromise(push.deliverOffline("Heads up", "body", urgency, "s1"));
        }
      });
      expect(urgencies).toEqual(["low", "normal", "high"]);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
