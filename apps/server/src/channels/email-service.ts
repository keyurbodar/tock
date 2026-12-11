import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { ROOT_SESSION, type PiReceipt } from "agents/harness/pi";
import { buildRawMime, parseMimeEmail, type EmailStore } from "./email.js";
import type { Threads } from "./Threads.js";
import type { Env } from "../env.js";
import { formatFileRef } from "../files/file-model.js";
import type { Files } from "../files/Files.js";
import type { WakeSessionOptions } from "../types.js";

export interface EmailServiceDeps {
  readonly domain: DomainRuntime;
  readonly env: Env;
  readonly threads: Threads["Service"];
  readonly emails: EmailStore;
  readonly files: Files["Service"];
  readonly syncSessionModel: (sessionId: string) => Promise<void>;
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<PiReceipt>;
}

export async function handleInboundEmail(
  deps: EmailServiceDeps,
  from: string,
  to: string,
  subject: string,
  rawBody: string,
  messageId?: string | null,
): Promise<{
  accepted: boolean;
  channelId?: string;
  emailId: string;
  attachmentIds?: string[];
  skippedAutoReply?: boolean;
  duplicate?: boolean;
}> {
  const localPart = to.split("@")[0]?.trim().toLowerCase() ?? "";
  const routed = localPart ? deps.domain.runSync(deps.threads.findByEmailAlias(localPart)) : undefined;
  const targetSession = routed?.session ?? ROOT_SESSION;
  // Dedupe by Message-ID before storing attachments or waking the session.
  const inboundMessageId = messageId?.trim() || null;
  if (inboundMessageId) {
    const existing = deps.emails.findByMessageId?.(inboundMessageId);
    if (existing) {
      return {
        accepted: true,
        emailId: existing.id,
        duplicate: true,
        ...(existing.channelId ? { channelId: existing.channelId } : routed ? { channelId: routed.threadId } : {}),
      };
    }
  }
  const parsed = await parseMimeEmail(rawBody);
  const effectiveMessageId = inboundMessageId ?? parsed.messageId?.trim() ?? null;
  if (effectiveMessageId && effectiveMessageId !== inboundMessageId) {
    const existing = deps.emails.findByMessageId?.(effectiveMessageId);
    if (existing) {
      return {
        accepted: true,
        emailId: existing.id,
        duplicate: true,
        ...(existing.channelId ? { channelId: existing.channelId } : routed ? { channelId: routed.threadId } : {}),
      };
    }
  }
  const cleanSubject = parsed.subject || subject;
  const recorded = deps.emails.recordInbound({
    channelId: routed?.threadId ?? null,
    messageId: effectiveMessageId,
    fromAddr: from,
    toAddr: to,
    subject: cleanSubject,
  });
  if (parsed.isAutoReply) {
    return {
      accepted: true,
      emailId: recorded.id,
      ...(routed ? { channelId: routed.threadId } : {}),
      skippedAutoReply: true,
    };
  }

  const [storedAttachments] = await Promise.all([
    Promise.all(
      parsed.attachments.map((att) => deps.domain.runPromise(deps.files.put(att.filename, att.mime, att.bytes, targetSession))),
    ),
    deps.syncSessionModel(targetSession),
  ]);
  const attachmentRefs: string[] = [];
  const attachmentIds: string[] = [];
  for (const stored of storedAttachments) {
    attachmentIds.push(stored.id);
    attachmentRefs.push(formatFileRef(stored.id, stored.name));
  }

  const cleanText = parsed.text.slice(0, 8000);
  const attachmentBlock =
    attachmentRefs.length > 0 ? `\n\nAttachments:\n${attachmentRefs.map((r) => `- ${r}`).join("\n")}` : "";
  const text = `[inbound-email:${recorded.id}]\nFrom: ${from}\nTo: ${to}\nSubject: ${cleanSubject}\n\n${cleanText}${attachmentBlock}`;

  await deps.wakeSession({
    sessionId: targetSession,
    text,
    runContextQuery: `${cleanSubject} ${cleanText.slice(0, 200)}`,
    background: true,
    skipModelSync: true,
    entry: {
      kind: "kiko.email",
      data: {
        emailId: recorded.id,
        from,
        to,
        subject: cleanSubject,
        ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        ...(routed ? { channelId: routed.threadId } : {}),
      },
    },
  });

  return {
    accepted: true,
    emailId: recorded.id,
    ...(routed ? { channelId: routed.threadId } : {}),
    ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
  };
}

function resolveFromAddress(
  env: Pick<Env, "EMAIL_DOMAIN" | "EMAIL_OWNER">,
  runtime: DomainRuntime,
  threads: Threads["Service"],
  channelId?: string | null,
): string {
  const domain = env.EMAIL_DOMAIN?.trim().toLowerCase();
  if (channelId && domain) {
    const alias = runtime.runSync(threads.channelConfig(channelId))?.emailAlias;
    if (alias) return `${alias}@${domain}`;
  }
  if (env.EMAIL_OWNER?.trim()) return env.EMAIL_OWNER.trim();
  if (domain) return `kiko@${domain}`;
  throw new Error("email_from_not_configured");
}

export async function sendOutboundEmail(
  deps: Pick<EmailServiceDeps, "env" | "threads" | "domain">,
  input: {
    channelId?: string | null;
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string | null;
    references?: string | null;
  },
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  if (!deps.env.SEND_EMAIL) {
    return { ok: false, error: "email_sending_not_configured" };
  }
  try {
    const from = resolveFromAddress(deps.env, deps.domain, deps.threads, input.channelId);
    const { messageId, raw } = buildRawMime({
      from,
      to: input.to,
      subject: input.subject,
      body: input.body,
      inReplyTo: input.inReplyTo,
      references: input.references,
    });
    let msg: unknown;
    try {
      const mod = (await import("cloudflare:email")) as {
        EmailMessage?: new (from: string, to: string, raw: string) => unknown;
      };
      msg = mod.EmailMessage ? new mod.EmailMessage(from, input.to, raw) : { from, to: input.to, raw };
    } catch {
      msg = { from, to: input.to, raw };
    }
    await deps.env.SEND_EMAIL.send(msg);
    return { ok: true, messageId };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function replyOutboundEmail(
  deps: Pick<EmailServiceDeps, "env" | "threads" | "emails" | "domain">,
  input: { channelId?: string | null; emailId?: string; body: string },
): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const target = input.emailId
    ? deps.emails.get(input.emailId)
    : deps.emails.latestForChannel(input.channelId);
  if (!target) {
    return { ok: false, error: "no_inbound_email_to_reply" };
  }
  const subject = /^re:/i.test(target.subject) ? target.subject : `Re: ${target.subject}`;
  return sendOutboundEmail(deps, {
    channelId: input.channelId ?? target.channelId,
    to: target.fromAddr,
    subject,
    body: input.body,
    inReplyTo: target.messageId,
    references: target.messageId,
  });
}
