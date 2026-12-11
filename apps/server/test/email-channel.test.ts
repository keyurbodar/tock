import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Email } from "../src/channels/Email.js";
import { Threads } from "../src/channels/Threads.js";
import type { TockDO } from "../src/do/index.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { testSeed } from "./support/domain.js";

type Mail = { readonly from: string; readonly to: string };

const testEnv = env as unknown as WorkerEnv;

const withEmail = (
  overrides: Partial<WorkerEnv>,
  body: (ctx: {
    readonly domain: ReturnType<typeof makeDomainRuntime>;
    readonly wakes: Array<{ sessionId: string; text: string }>;
    readonly sent: Mail[];
  }) => Promise<void>,
) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`email-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) => {
    const wakes: Array<{ sessionId: string; text: string }> = [];
    const sent: Mail[] = [];
    const seed = testSeed({
      ctx: state,
      env: {
        ...testEnv,
        SEND_EMAIL: { send: async (message: Mail) => void sent.push({ from: message.from, to: message.to }) },
        ...overrides,
      } as unknown as WorkerEnv,
    });
    const domain = makeDomainRuntime({
      ...seed,
      sessions: {
        ...seed.sessions,
        wake: async (input: { sessionId: string; text: string }) => void wakes.push({ sessionId: input.sessionId, text: input.text }),
        syncModel: async () => {},
      } as unknown as typeof seed.sessions,
    });
    await body({ domain, wakes, sent });
  });
};

const mime = (subject: string, messageId: string, extraHeaders = "") =>
  `From: Ada <ada@example.test>\r\nTo: travel@kiko.test\r\nSubject: ${subject}\r\nMessage-ID: ${messageId}\r\n${extraHeaders}Content-Type: text/plain\r\n\r\nPlease book the Lisbon flight.\r\n`;

const routedChannel = async (domain: ReturnType<typeof makeDomainRuntime>) => {
  const threads = domain.runSync(Threads);
  domain.runSync(threads.bind("chan-travel", "41"));
  await domain.runPromise(threads.configureChannel("chan-travel", { emailAlias: "Travel" }));
  return "chan-travel";
};

describe("Email inbound", () => {
  it("routes mail to the channel whose alias it was sent to and wakes that channel", async () => {
    await withEmail({ EMAIL_DOMAIN: "kiko.test" }, async ({ domain, wakes }) => {
      const channel = await routedChannel(domain);
      const email = domain.runSync(Email);
      const result = await domain.runPromise(email.handleInbound("ada@example.test", "travel@kiko.test", "Flight", mime("Flight", "<m1@example.test>")));
      expect(result).toMatchObject({ accepted: true, channelId: channel });
      expect(result.duplicate).toBeUndefined();
      expect(wakes).toHaveLength(1);
      expect(wakes[0]!.sessionId).toBe("41");
      expect(wakes[0]!.text).toContain("Subject: Flight");
      expect(wakes[0]!.text).toContain("Please book the Lisbon flight.");
    });
  });

  it("accepts a message it has already seen once, by the given or the parsed Message-ID", async () => {
    await withEmail({ EMAIL_DOMAIN: "kiko.test" }, async ({ domain, wakes }) => {
      const channel = await routedChannel(domain);
      const email = domain.runSync(Email);
      const first = await domain.runPromise(email.handleInbound("ada@example.test", "travel@kiko.test", "Flight", mime("Flight", "<m2@example.test>"), "<m2@example.test>"));
      const again = await domain.runPromise(email.handleInbound("ada@example.test", "travel@kiko.test", "Flight", mime("Flight", "<m2@example.test>"), "<m2@example.test>"));
      const parsedAgain = await domain.runPromise(email.handleInbound("ada@example.test", "travel@kiko.test", "Flight", mime("Flight", "<m2@example.test>")));
      expect(again).toEqual({ accepted: true, emailId: first.emailId, duplicate: true, channelId: channel });
      expect(parsedAgain).toEqual({ accepted: true, emailId: first.emailId, duplicate: true, channelId: channel });
      expect(wakes).toHaveLength(1);
    });
  });

  it("fails on an attachment too large to keep without file storage, waking no one", async () => {
    await withEmail({ EMAIL_DOMAIN: "kiko.test", FILES: undefined } as unknown as Partial<WorkerEnv>, async ({ domain, wakes }) => {
      const email = domain.runSync(Email);
      const big = btoa("x".repeat(3 * 1024 * 1024)).repeat(2);
      const raw = [
        "From: Ada <ada@example.test>",
        "To: kiko@kiko.test",
        "Subject: Big file",
        "Message-ID: <big@example.test>",
        'Content-Type: multipart/mixed; boundary="b1"',
        "",
        "--b1",
        "Content-Type: text/plain",
        "",
        "See attached.",
        "--b1",
        'Content-Type: application/octet-stream; name="big.bin"',
        'Content-Disposition: attachment; filename="big.bin"',
        "Content-Transfer-Encoding: base64",
        "",
        big,
        "--b1--",
        "",
      ].join("\r\n");
      const exit = await domain.runPromiseExit(email.handleInbound("ada@example.test", "kiko@kiko.test", "Big file", raw));
      expect(exit._tag === "Failure" && exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error).toMatchObject({ _tag: "FileTooLarge" });
      expect(wakes).toEqual([]);
    });
  });

  it("records an auto-reply without waking anyone", async () => {
    await withEmail({ EMAIL_DOMAIN: "kiko.test" }, async ({ domain, wakes }) => {
      const email = domain.runSync(Email);
      const result = await domain.runPromise(
        email.handleInbound("ada@example.test", "kiko@kiko.test", "Out of office", mime("Out of office", "<m3@example.test>", "Auto-Submitted: auto-replied\r\n")),
      );
      expect(result).toMatchObject({ accepted: true, skippedAutoReply: true });
      expect(domain.runSync(email.get(result.emailId))).toMatchObject({ subject: "Out of office", fromAddr: "ada@example.test" });
      expect(wakes).toEqual([]);
    });
  });
});

describe("Email outbound", () => {
  it("sends from the channel's alias, else the owner's address, else kiko at the domain", async () => {
    await withEmail({ EMAIL_DOMAIN: "kiko.test", EMAIL_OWNER: "" }, async ({ domain, sent }) => {
      const channel = await routedChannel(domain);
      const email = domain.runSync(Email);
      const viaAlias = await domain.runPromise(email.send({ channelId: channel, to: "ada@example.test", subject: "Hi", body: "Booked." }));
      expect(viaAlias.ok).toBe(true);
      expect(viaAlias.messageId).toBeTruthy();
      await domain.runPromise(email.send({ to: "ada@example.test", subject: "Hi", body: "Booked." }));
      expect(sent).toEqual([
        { from: "travel@kiko.test", to: "ada@example.test" },
        { from: "kiko@kiko.test", to: "ada@example.test" },
      ]);
    });
    await withEmail({ EMAIL_DOMAIN: "", EMAIL_OWNER: "owner@example.test" }, async ({ domain, sent }) => {
      const email = domain.runSync(Email);
      await domain.runPromise(email.send({ to: "ada@example.test", subject: "Hi", body: "Booked." }));
      expect(sent).toEqual([{ from: "owner@example.test", to: "ada@example.test" }]);
    });
  });

  it("says why it cannot send", async () => {
    await withEmail({ EMAIL_DOMAIN: "", EMAIL_OWNER: "" }, async ({ domain, sent }) => {
      const email = domain.runSync(Email);
      expect(await domain.runPromise(email.send({ to: "ada@example.test", subject: "Hi", body: "x" }))).toEqual({ ok: false, error: "email_from_not_configured" });
      expect(sent).toEqual([]);
    });
    await withEmail({ SEND_EMAIL: undefined, EMAIL_DOMAIN: "kiko.test" }, async ({ domain }) => {
      const email = domain.runSync(Email);
      expect(await domain.runPromise(email.send({ to: "ada@example.test", subject: "Hi", body: "x" }))).toEqual({ ok: false, error: "email_sending_not_configured" });
    });
    await withEmail(
      { EMAIL_DOMAIN: "kiko.test", SEND_EMAIL: { send: async () => Promise.reject(new Error("destination address not verified")) } } as unknown as Partial<WorkerEnv>,
      async ({ domain }) => {
        const email = domain.runSync(Email);
        expect(await domain.runPromise(email.send({ to: "ada@example.test", subject: "Hi", body: "x" }))).toEqual({
          ok: false,
          error: "destination address not verified",
        });
      },
    );
  });

  it("replies to the channel's latest inbound mail, keeping one Re:", async () => {
    await withEmail({ EMAIL_DOMAIN: "kiko.test" }, async ({ domain, sent }) => {
      const channel = await routedChannel(domain);
      const email = domain.runSync(Email);
      expect(await domain.runPromise(email.reply({ channelId: channel, body: "On it." }))).toEqual({ ok: false, error: "no_inbound_email_to_reply" });
      await domain.runPromise(email.handleInbound("ada@example.test", "travel@kiko.test", "Re: Flight", mime("Re: Flight", "<m4@example.test>")));
      const replied = await domain.runPromise(email.reply({ channelId: channel, body: "On it." }));
      expect(replied.ok).toBe(true);
      expect(sent).toEqual([{ from: "travel@kiko.test", to: "ada@example.test" }]);
    });
  });
});
