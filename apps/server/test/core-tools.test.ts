import { newChatId } from "@kiko/protocol";
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { domainOf } from "./support/domain.js";
import { buildRawMime } from "../src/channels/email-mime.js";
import type { Email } from "../src/channels/Email.js";
import type { Reports } from "../src/memory/Reports.js";
import type { Surfaces } from "../src/storage/Surfaces.js";
import type { Skills } from "../src/memory/Skills.js";
import type { Threads } from "../src/channels/Threads.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

describe("Core tools: reports, surfaces, email, learned skills, history", () => {
  it("builds valid RFC 5322 MIME with threading headers and rejects bad addresses", () => {
    const built = buildRawMime({
      from: "finance@kiko.example",
      to: "vendor@acme.example",
      subject: "Re: Invoice #42",
      body: "Paid today.\nThanks!",
      inReplyTo: "<msg-42@acme.example>",
      references: "<msg-42@acme.example>",
    });
    expect(built.messageId).toMatch(/^<.+@kiko\.example>$/);
    expect(built.raw).toContain("From: <finance@kiko.example>\r\n");
    expect(built.raw).toContain("In-Reply-To: <msg-42@acme.example>\r\n");
    expect(built.raw).toContain("References: <msg-42@acme.example>\r\n");
    expect(built.raw).toContain("\r\n\r\nPaid today.\r\nThanks!");

    expect(() =>
      buildRawMime({ from: "not-an-email", to: "a@b.com", subject: "x", body: "y" }),
    ).toThrow("invalid_from_address");
  });

  it("tracks reported items with TTL, live surfaces with versioning, inbound emails, and learned skills", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("core-tools@test"));
    await runInDurableObject(stub, async (instance) => {
      const { reports, surfaces, emails, skills, threads } = instance as unknown as {
        reports: Reports["Service"];
        surfaces: Surfaces["Service"];
        emails: Email["Service"];
        skills: Skills["Service"];
        threads: Threads["Service"];
      };
      const domain = domainOf(instance);

      const chId = newChatId();
      domain.runSync(threads.bind(chId, "sess-core"));

      expect(domain.runSync(reports.wasReported("alert:btc-100k"))).toBeNull();
      const marked = domain.runSync(reports.markReported({
        key: "alert:btc-100k",
        summary: "BTC crossed 100k",
        channelId: chId,
        ttlSeconds: 3600,
      }));
      expect(marked.key).toBe("alert:btc-100k");
      expect(domain.runSync(reports.wasReported("alert:btc-100k"))?.summary).toBe("BTC crossed 100k");
      expect(domain.runSync(reports.wasReported("alert:btc-100k", Date.now() + 7200_000))).toBeNull();

      const s1 = (await domain.runPromise(surfaces.upsert({
        id: "portfolio-board",
        channelId: chId,
        title: "Portfolio",
        layout: [{ type: "Stats", items: [{ label: "Total", value: { $bind: "/total" } }] }],
        data: { total: "$10,000" },
      })));
      expect(s1.ok).toBe(true);
      if (!s1.ok) throw new Error("expected s1 ok");
      expect(s1.surface.version).toBe(1);
      expect(s1.surface.status).toBe("open");

      const s2 = (await domain.runPromise(surfaces.update({
        id: "portfolio-board",
        dataPatches: [{ path: "/total", value: "$12,500" }],
      })));
      expect(s2.ok).toBe(true);
      if (!s2.ok) throw new Error("expected s2 ok");
      expect(s2.surface.version).toBe(2);
      expect((await domain.runPromise(surfaces.list({ channelId: chId })))).toHaveLength(1);
      expect((await domain.runPromise(surfaces.close("portfolio-board")))?.status).toBe("closed");
      expect((await domain.runPromise(surfaces.list({ channelId: chId, status: "open" })))).toHaveLength(0);

      const rec = domain.runSync(emails.recordInbound({
        channelId: chId,
        messageId: "<abc@sender.example>",
        fromAddr: "sender@sender.example",
        toAddr: "finance@kiko.example",
        subject: "Invoice Q4",
      }));
      expect(domain.runSync(emails.latestForChannel(chId))?.id).toBe(rec.id);
      expect(domain.runSync(emails.get(rec.id))?.messageId).toBe("<abc@sender.example>");

      const learned = domain.runSync(skills.upsert({
        name: "reconcile-invoices",
        description: "Match Stripe receipts against bank statements",
        source: "learned",
        bodyMd: "# Reconcile\n1. Pull Stripe payouts.",
        channels: [chId],
      }));
      expect(learned.source).toBe("learned");
      expect(domain.runSync(skills.listForChannel(chId)).map((s) => s.name)).toContain("reconcile-invoices");
      expect(domain.runSync(skills.listForChannel("other-channel")).map((s) => s.name)).not.toContain(
        "reconcile-invoices",
      );
    });
  });
});
