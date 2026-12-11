import { env, runInDurableObject } from "cloudflare:test";
import { ROOT_SESSION } from "agents/harness/pi";
import { describe, expect, it } from "vitest";
import { domainOf } from "./support/domain.js";
import { buildRawMime, parseMimeEmail, type EmailStore } from "../src/channels/email.js";
import { parseHead, resolveLink, type Fetcher } from "../src/http/links.js";
import { parseFrontmatter } from "../src/memory/skill-frontmatter.js";
import type { Skills } from "../src/memory/Skills.js";
import type { FileStore } from "../src/files/store.js";
import type { RoutineStore } from "../src/automation/routines.js";
import {
  nextLocalOccurrence,
  nextRruleOccurrence,
  resolveFollowupWhen,
} from "../src/automation/schedule.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

describe("Wave 3 W9: OSS plumbing consolidation & calendar recurrence", () => {
  it("decodes ISO-8859-1, RFC 2231 filenames, nested multipart, mimetext round-trip, and skips auto-reply loops", async () => {
    const attachmentBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    const attachmentB64 = btoa(String.fromCharCode(...attachmentBytes));
    const rawEmail = [
      "From: Claire <claire@example.com>",
      "To: ops@kiko.example",
      "Subject: =?ISO-8859-1?Q?Caf=E9_Budget?=",
      'Content-Type: multipart/mixed; boundary="outer"',
      "",
      "--outer",
      "Content-Type: text/plain; charset=ISO-8859-1",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "R=E9sum=E9 for caf=E9 launch.",
      "--outer",
      "Content-Type: application/pdf",
      "Content-Transfer-Encoding: base64",
      "Content-Disposition: attachment; filename*=UTF-8''caf%C3%A9%20report.pdf",
      "",
      attachmentB64,
      "--outer--",
    ].join("\r\n");

    const parsed = await parseMimeEmail(rawEmail);
    expect(parsed.subject).toBe("Café Budget");
    expect(parsed.text).toBe("Résumé for café launch.");
    expect(parsed.isAutoReply).toBe(false);
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0]?.filename).toBe("café report.pdf");
    expect(parsed.attachments[0]?.mime).toBe("application/pdf");
    expect(Array.from(parsed.attachments[0]!.bytes)).toEqual(Array.from(attachmentBytes));

    const built = buildRawMime({
      from: "kiko@kiko.example",
      to: "claire@example.com",
      subject: "Re: Café Budget",
      body: "Approved €500.\nBest,\nKiko",
      inReplyTo: "<orig-1@example.com>",
      references: "<orig-1@example.com>",
    });
    const roundTripped = await parseMimeEmail(built.raw);
    expect(roundTripped.subject).toBe("Re: Café Budget");
    expect(roundTripped.text).toBe("Approved €500.\nBest,\nKiko");
    expect(roundTripped.isAutoReply).toBe(false);

    const oooRaw = [
      "From: claire@example.com",
      "To: ops@kiko.example",
      "Subject: Automatic reply: Out of Office",
      "Auto-Submitted: auto-replied",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "I am away until Monday.",
    ].join("\r\n");
    expect((await parseMimeEmail(oooRaw)).isAutoReply).toBe(true);

    const suppressRaw = [
      "From: bot@example.com",
      "To: ops@kiko.example",
      "Subject: Auto-response",
      "X-Auto-Response-Suppress: All",
      "",
      "Automated acknowledgement.",
    ].join("\r\n");
    expect((await parseMimeEmail(suppressRaw)).isAutoReply).toBe(true);

    const explicitNoRaw = [
      "From: claire@example.com",
      "To: ops@kiko.example",
      "Subject: Normal mail",
      "Auto-Submitted: no",
      "",
      "Please review.",
    ].join("\r\n");
    expect((await parseMimeEmail(explicitNoRaw)).isAutoReply).toBe(false);

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w9-auto-reply@test"));
    const skipped = await stub.handleEmail(
      "claire@example.com",
      "owner@kiko.example",
      "Out of Office",
      oooRaw,
      "<ooo-1@example.com>",
    );
    expect(skipped.accepted).toBe(true);
    expect(skipped.skippedAutoReply).toBe(true);

    await runInDurableObject(stub, async (instance) => {
      const { emails, harness } = instance as unknown as {
        emails: EmailStore;
        harness: { messages(opts: { session: string }): Promise<unknown[]> };
      };
      const row = emails.get(skipped.emailId);
      expect(row).toBeDefined();
      expect(row?.fromAddr).toBe("claire@example.com");
      expect(row?.subject).toBe("Automatic reply: Out of Office");
      expect(await harness.messages({ session: ROOT_SESSION })).toHaveLength(0);
    });

    const multiAttRaw = [
      "From: claire@example.com",
      "To: owner@kiko.example",
      "Subject: Two files",
      'Content-Type: multipart/mixed; boundary="m2"',
      "",
      "--m2",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Attached both files.",
      "--m2",
      'Content-Type: text/csv; name="a.csv"',
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="a.csv"',
      "",
      btoa("k,v\n1,2"),
      "--m2",
      'Content-Type: text/csv; name="b.csv"',
      "Content-Transfer-Encoding: base64",
      'Content-Disposition: attachment; filename="b.csv"',
      "",
      btoa("k,v\n3,4"),
      "--m2--",
    ].join("\r\n");

    const multiRes = await stub.handleEmail(
      "claire@example.com",
      "owner@kiko.example",
      "Two files",
      multiAttRaw,
      "<multi-1@example.com>",
    );
    expect(multiRes.accepted).toBe(true);
    expect(multiRes.skippedAutoReply).toBeUndefined();
    expect(multiRes.attachmentIds).toHaveLength(2);

    await runInDurableObject(stub, async (instance) => {
      const { files } = instance as unknown as { files: FileStore };
      const storedNames = await Promise.all(
        multiRes.attachmentIds!.map(async (id) => (await files.get(id))?.meta.name),
      );
      expect(storedNames).toEqual(["a.csv", "b.csv"]);
    });
  });

  it("parses multiline, folded, and quoted YAML frontmatter in Skills and rejects invalid YAML", async () => {
    const md = [
      "---",
      'name: "Deploy: Production"',
      "description: >-",
      "  Run pre-flight checks,",
      "  verify migrations, and ship cleanly.",
      "tags:",
      "  - ops",
      "  - release",
      "version: 2",
      "---",
      "# Steps",
      "1. Verify build.",
    ].join("\n");

    const parsed = parseFrontmatter(md);
    expect(parsed.name).toBe("Deploy: Production");
    expect(parsed.description).toBe("Run pre-flight checks, verify migrations, and ship cleanly.");
    expect(parsed.fields.tags).toEqual(["ops", "release"]);
    expect(parsed.fields.version).toBe(2);
    expect(parsed.body).toBe("# Steps\n1. Verify build.");

    expect(() => parseFrontmatter("---\nname: [unclosed\n---\nbody")).toThrow(
      "invalid_skill_frontmatter",
    );
    expect(() => parseFrontmatter("---\n- just-a-list\n---\nbody")).toThrow(
      "invalid_skill_frontmatter:expected_mapping",
    );

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w9-skills-yaml@test"));
    await runInDurableObject(stub, async (instance) => {
      const { skills } = instance as unknown as { skills: Skills["Service"] };
      const domain = domainOf(instance);
      const saved = domain.runSync(skills.upsert({ bodyMd: md }));
      expect(saved.name).toBe("deploy--production");
      expect(saved.description).toBe("Run pre-flight checks, verify migrations, and ship cleanly.");
    });
  });

  it("extracts link previews via streaming HTMLRewriter with early stop and byte cap", async () => {
    const base = new URL("https://blog.example.com/posts/1");
    const extracted = await parseHead(
      [
        "<html><head>",
        "<title>Fallback &amp; Title</title>",
        '<meta property="og:title" content="OG &amp; Headline">',
        '<meta property="og:site_name" content="Example Blog">',
        '<meta property="og:image" content="/hero.webp">',
        '<link rel="shortcut icon" href="/shortcut.ico">',
        '<link rel="icon" href="/brand.svg">',
        "</head><body>",
        "<title>Body title must be ignored</title>",
        '<meta property="og:title" content="Body OG must be ignored">',
        "</body></html>",
      ].join(""),
      base,
    );
    expect(extracted).toEqual({
      title: "OG & Headline",
      site: "Example Blog",
      favicon: "https://blog.example.com/brand.svg",
      image: "https://blog.example.com/hero.webp",
    });

    const fallbackTitle = await parseHead(
      "<html><head><title>Only &lt;Title&gt; Tag</title></head><body></body></html>",
      base,
    );
    expect(fallbackTitle.title).toBe("Only <Title> Tag");
    expect(fallbackTitle.site).toBe("blog.example.com");
    expect(fallbackTitle.favicon).toBe("https://blog.example.com/favicon.ico");
    expect(fallbackTitle.image).toBeNull();

    const encoder = new TextEncoder();
    const headChunk = encoder.encode(
      '<html><head><title>Fast Stream</title><meta property="og:site_name" content="StreamCo"></head><body>',
    );
    const bodyChunk = new Uint8Array(64 * 1024).fill(0x61);
    let chunksServed = 0;
    let streamCancelled = false;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksServed === 0) {
          chunksServed += 1;
          controller.enqueue(headChunk);
          return;
        }
        if (chunksServed <= 64) {
          chunksServed += 1;
          controller.enqueue(bodyChunk);
          return;
        }
        controller.close();
      },
      cancel() {
        streamCancelled = true;
      },
    });
    const streamingFetcher: Fetcher = async () =>
      new Response(hugeStream, { headers: { "content-type": "text/html; charset=utf-8" } });
    const preview = await resolveLink(new URL("https://stream.example.com/huge"), streamingFetcher);
    expect(preview.title).toBe("Fast Stream");
    expect(preview.site).toBe("StreamCo");
    expect(chunksServed).toBeLessThan(10);
    expect(streamCancelled).toBe(true);

    let uncappedBytesRead = 0;
    let uncappedCancelled = false;
    const endlessMeta = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = new Uint8Array(64 * 1024).fill(0x20);
        uncappedBytesRead += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        uncappedCancelled = true;
      },
    });
    const capped = await resolveLink(
      new URL("https://stream.example.com/endless"),
      async () => new Response(endlessMeta, { headers: { "content-type": "text/html" } }),
    );
    expect(capped.title).toBeNull();
    expect(uncappedCancelled).toBe(true);
    expect(uncappedBytesRead).toBeLessThanOrEqual(320 * 1024);
  });

  it("computes DST-safe schedules with croner and RFC 5545 rrule auto-reschedule and termination", async () => {
    expect(
      nextLocalOccurrence("08:00", "America/New_York", new Date("2026-03-08T05:00:00Z")).toISOString(),
    ).toBe("2026-03-08T12:00:00.000Z");
    expect(
      nextLocalOccurrence("08:00", "America/New_York", new Date("2026-11-01T05:00:00Z")).toISOString(),
    ).toBe("2026-11-01T13:00:00.000Z");
    expect(
      nextLocalOccurrence("08:00", "America/New_York", new Date("2026-03-08T12:00:00Z")).toISOString(),
    ).toBe("2026-03-09T12:00:00.000Z");
    expect(
      nextLocalOccurrence("08:00", "Asia/Kolkata", new Date("2026-11-25T20:00:00Z")).toISOString(),
    ).toBe("2026-11-26T02:30:00.000Z");

    const springWall = resolveFollowupWhen(
      { runAt: "2026-03-08T09:00:00" },
      "America/New_York",
      new Date("2026-03-08T05:00:00Z"),
    );
    expect(springWall instanceof Date && springWall.toISOString()).toBe("2026-03-08T13:00:00.000Z");

    const biweeklyFirst = await nextRruleOccurrence(
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU",
      "UTC",
      new Date("2026-01-06T09:00:00Z"),
    );
    expect(biweeklyFirst?.toISOString()).toBe("2026-01-20T09:00:00.000Z");

    const lastFriMar = await nextRruleOccurrence(
      "FREQ=MONTHLY;BYDAY=-1FR",
      "UTC",
      new Date("2026-03-01T15:00:00Z"),
    );
    expect(lastFriMar?.toISOString()).toBe("2026-03-27T15:00:00.000Z");

    const lastFriApr = await nextRruleOccurrence(
      "FREQ=MONTHLY;BYDAY=-1FR",
      "UTC",
      new Date("2026-03-27T15:00:00Z"),
    );
    expect(lastFriApr?.toISOString()).toBe("2026-04-24T15:00:00.000Z");

    const nyDstRule = "DTSTART;TZID=America/New_York:20260307T090000\nRRULE:FREQ=DAILY;COUNT=2";
    expect(
      (await nextRruleOccurrence(nyDstRule, "America/New_York", new Date("2026-03-07T10:00:00Z")))?.toISOString(),
    ).toBe("2026-03-07T14:00:00.000Z");
    expect(
      (await nextRruleOccurrence(nyDstRule, "America/New_York", new Date("2026-03-07T14:00:00Z")))?.toISOString(),
    ).toBe("2026-03-08T13:00:00.000Z");
    expect(
      await nextRruleOccurrence(nyDstRule, "America/New_York", new Date("2026-03-08T13:00:00Z")),
    ).toBeNull();

    await expect(nextRruleOccurrence("NOT_VALID_RRULE", "UTC")).rejects.toThrow("invalid_rrule");

    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("w9-rrule-routines@test"));
    await runInDurableObject(stub, async (instance) => {
      const { routines } = instance as unknown as { routines: RoutineStore };
      const finite = await routines.upsert(
        {
          name: "Two-day Standup",
          schedule: "DTSTART:20260601T090000Z\nRRULE:FREQ=DAILY;COUNT=2",
          scheduleType: "rrule",
          prompt: "Summarize standup",
          checkScript: null,
          quietIfUnchanged: false,
          enabled: true,
        },
        "UTC",
        new Date("2026-05-31T12:00:00Z"),
      );
      expect(finite.scheduleType).toBe("rrule");
      expect(finite.enabled).toBe(true);
      expect(finite.schedulerJobId).toBeTruthy();

      const afterFirst = await routines.rescheduleRrule(
        finite.id,
        "UTC",
        new Date("2026-06-01T09:00:00Z"),
      );
      expect(afterFirst?.enabled).toBe(true);
      expect(afterFirst?.schedulerJobId).toBeTruthy();
      expect(afterFirst?.schedulerJobId).not.toBe(finite.schedulerJobId);

      const afterSecond = await routines.rescheduleRrule(
        finite.id,
        "UTC",
        new Date("2026-06-02T09:00:00Z"),
      );
      expect(afterSecond?.enabled).toBe(false);
      expect(afterSecond?.schedulerJobId).toBeNull();

      const bareCount = await routines.upsert(
        {
          name: "Bare Count Rule",
          schedule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0;COUNT=2",
          scheduleType: "rrule",
          prompt: "Check once a day for two days",
          checkScript: null,
          quietIfUnchanged: false,
          enabled: true,
        },
        "UTC",
        new Date("2026-06-01T08:00:00Z"),
      );
      expect(bareCount.enabled).toBe(true);
      const bareAfter1 = await routines.rescheduleRrule(
        bareCount.id,
        "UTC",
        new Date("2026-06-01T09:00:00Z"),
      );
      expect(bareAfter1?.enabled).toBe(true);
      const bareAfter2 = await routines.rescheduleRrule(
        bareCount.id,
        "UTC",
        new Date("2026-06-02T09:00:00Z"),
      );
      expect(bareAfter2?.enabled).toBe(false);
      expect(bareAfter2?.schedulerJobId).toBeNull();

      const pastUntil = await routines.upsert(
        {
          name: "Expired Until",
          schedule: "DTSTART:20260101T090000Z\nRRULE:FREQ=DAILY;UNTIL=20260105T090000Z",
          scheduleType: "rrule",
          prompt: "Already expired",
          checkScript: null,
          quietIfUnchanged: false,
          enabled: true,
        },
        "UTC",
        new Date("2026-06-01T08:00:00Z"),
      );
      expect(pastUntil.enabled).toBe(false);
      expect(pastUntil.schedulerJobId).toBeNull();
    });
  });
});
