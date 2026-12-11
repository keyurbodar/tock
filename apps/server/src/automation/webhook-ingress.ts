import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { ROOT_SESSION, type PiReceipt } from "agents/harness/pi";
import type { ThreadIds } from "../channels/threads.js";
import type { DjsRuntime } from "../runtime/djs.js";
import type { Vault } from "../storage/Vault.js";
import type { WakeSessionOptions } from "../types.js";
import {
  defaultWebhookSecretName,
  type WebhookRecord,
  type WebhookStore,
} from "./webhooks.js";
import { verifyWebhookAuth } from "../security/webhook-auth.js";

export interface WebhookIngressDeps {
  readonly domain: DomainRuntime;
  readonly webhooks: WebhookStore;
  readonly vault: Vault["Service"];
  readonly djs: DjsRuntime;
  readonly threads: ThreadIds;
  readonly scheduler: {
    set(
      when: Date | string | number,
      callback: "processWebhook",
      payload: WebhookDeliveryPayload,
    ): Promise<unknown>;
  };
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<PiReceipt>;
}

export interface WebhookDeliveryPayload {
  readonly hookId: string;
  readonly deliveryId: string;
  readonly headers: Record<string, string>;
  readonly payload: unknown;
  readonly filterPlugin?: string;
  readonly channelId?: string;
}

export interface WebhookIngestInput {
  readonly hookId: string;
  readonly deliveryId: string;
  readonly token: string;
  readonly headers: Record<string, string>;
  readonly rawBody: Uint8Array;
  readonly payload: unknown;
  readonly verifiedAtEdge: boolean;
  readonly filterPlugin?: string;
  readonly channelId?: string;
}

export interface WebhookEnqueueResult {
  readonly accepted: boolean;
  readonly queued?: boolean;
  readonly duplicate?: boolean;
  readonly deliveryId?: string;
  readonly code?: "webhook_disabled" | "unauthorized";
  readonly reason?: string;
}

export interface WebhookInlineResult {
  readonly accepted: boolean;
  readonly filtered?: boolean;
  readonly duplicate?: boolean;
  readonly deliveryId?: string;
  readonly channelId?: string;
  readonly error?: string;
  readonly code?: "webhook_disabled" | "unauthorized";
  readonly reason?: string;
}

async function authenticateWebhook(
  domain: DomainRuntime,
  vault: Vault["Service"],
  input: {
    readonly hookId: string;
    readonly hook: WebhookRecord | null;
    readonly token: string;
    readonly headers: Record<string, string>;
    readonly rawBody: Uint8Array;
    readonly verifiedAtEdge: boolean;
  },
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly code: "webhook_disabled" | "unauthorized"; readonly reason: string }
> {
  if (input.hook && !input.hook.enabled) {
    return { ok: false, code: "webhook_disabled", reason: `webhook_disabled:${input.hookId}` };
  }
  if (input.verifiedAtEdge) return { ok: true };
  const secretName = input.hook ? input.hook.secretName : defaultWebhookSecretName(input.hookId);
  const expected = await domain.runPromise(vault.resolve(secretName));
  if (!expected) {
    return { ok: false, code: "unauthorized", reason: "invalid_webhook_token" };
  }
  const res = await verifyWebhookAuth({
    secret: expected,
    rawBody: input.rawBody,
    headers: input.headers,
    token: input.token,
  });
  return res.ok ? { ok: true } : { ok: false, code: "unauthorized", reason: res.reason };
}

async function acceptWebhookDelivery(
  deps: Pick<WebhookIngressDeps, "webhooks" | "vault" | "domain">,
  input: Omit<WebhookIngestInput, "payload">,
): Promise<
  | { readonly status: "rejected"; readonly code: "webhook_disabled" | "unauthorized"; readonly reason: string }
  | { readonly status: "duplicate"; readonly deliveryId: string }
  | {
      readonly status: "accepted";
      readonly deliveryId: string;
      readonly filterPlugin?: string;
      readonly channelId?: string;
    }
> {
  const hook = deps.webhooks.getHook(input.hookId);
  const auth = await authenticateWebhook(deps.domain, deps.vault, {
    hookId: input.hookId,
    hook,
    token: input.token,
    headers: input.headers,
    rawBody: input.rawBody,
    verifiedAtEdge: input.verifiedAtEdge,
  });
  if (!auth.ok) {
    return { status: "rejected", code: auth.code, reason: auth.reason };
  }
  // Only peek here: the delivery is recorded after a successful enqueue /
  // processing (see ingestWebhook), so a failed attempt can be retried.
  const duplicate =
    typeof deps.webhooks.hasDelivery === "function"
      ? deps.webhooks.hasDelivery(input.hookId, input.deliveryId)
      : !deps.webhooks.recordDelivery(input.hookId, input.deliveryId);
  if (duplicate) {
    return { status: "duplicate", deliveryId: input.deliveryId };
  }
  return {
    status: "accepted",
    deliveryId: input.deliveryId,
    filterPlugin: input.filterPlugin ?? hook?.filterScript ?? undefined,
    channelId: input.channelId ?? hook?.channelId ?? undefined,
  };
}

export async function processWebhookDelivery(
  deps: Pick<WebhookIngressDeps, "djs" | "webhooks" | "threads" | "wakeSession">,
  input: WebhookDeliveryPayload,
): Promise<{ filtered: boolean; channelId?: string; error?: string }> {
  try {
    return await processWebhookDeliveryInner(deps, input);
  } catch (err) {
    // Processing threw: forget the delivery so a sender retry is not deduped away.
    try {
      deps.webhooks.deleteDelivery?.(input.hookId, input.deliveryId);
    } catch {
      // best effort
    }
    throw err;
  }
}

async function processWebhookDeliveryInner(
  deps: Pick<WebhookIngressDeps, "djs" | "webhooks" | "threads" | "wakeSession">,
  input: WebhookDeliveryPayload,
): Promise<{ filtered: boolean; channelId?: string; error?: string }> {
  let summary: string | undefined;
  let routedChannelId = input.channelId;
  if (input.filterPlugin) {
    const verdict = await deps.djs.runWebhookFilter(input.filterPlugin, {
      headers: input.headers,
      payload: input.payload,
    });
    if (!verdict.ok) {
      deps.webhooks.recordError({
        hookId: input.hookId,
        deliveryId: input.deliveryId,
        filterScript: input.filterPlugin,
        error: verdict.error,
      });
      return { filtered: true, error: verdict.error };
    }
    if (!verdict.pass) {
      return { filtered: true };
    }
    summary = verdict.summary;
    if (verdict.channelId) {
      routedChannelId = verdict.channelId;
    }
  }

  const targetSession =
    (routedChannelId ? deps.threads.session(routedChannelId) : undefined) ?? ROOT_SESSION;
  const text = summary
    ? `[webhook:${input.hookId}] ${summary}`
    : `[webhook:${input.hookId}] ${JSON.stringify(input.payload).slice(0, 4000)}`;

  await deps.wakeSession({
    sessionId: targetSession,
    text,
    background: true,
    useBackgroundModel: true,
    entry: {
      kind: "kiko.webhook",
      data: {
        hookId: input.hookId,
        deliveryId: input.deliveryId,
        ...(routedChannelId ? { channelId: routedChannelId } : {}),
      },
    },
  });
  return { filtered: false, ...(routedChannelId ? { channelId: routedChannelId } : {}) };
}

export async function ingestWebhook(
  deps: WebhookIngressDeps,
  input: WebhookIngestInput,
  opts: { readonly mode: "enqueue" },
): Promise<WebhookEnqueueResult>;
export async function ingestWebhook(
  deps: WebhookIngressDeps,
  input: WebhookIngestInput,
  opts: { readonly mode: "inline" },
): Promise<WebhookInlineResult>;
export async function ingestWebhook(
  deps: WebhookIngressDeps,
  input: WebhookIngestInput,
  opts: { readonly mode: "enqueue" | "inline" },
): Promise<WebhookEnqueueResult | WebhookInlineResult> {
  const gate = await acceptWebhookDelivery(deps, input);
  if (gate.status === "rejected") {
    return { accepted: false, code: gate.code, reason: gate.reason };
  }
  if (gate.status === "duplicate") {
    return { accepted: true, duplicate: true, deliveryId: gate.deliveryId };
  }
  const delivery: WebhookDeliveryPayload = {
    hookId: input.hookId,
    deliveryId: gate.deliveryId,
    headers: input.headers,
    payload: input.payload,
    filterPlugin: gate.filterPlugin,
    channelId: gate.channelId,
  };
  if (opts.mode === "enqueue") {
    await deps.scheduler.set(0, "processWebhook", delivery);
    deps.webhooks.recordDelivery(input.hookId, gate.deliveryId);
    return { accepted: true, queued: true, deliveryId: gate.deliveryId };
  }
  let outcome: Awaited<ReturnType<typeof processWebhookDelivery>>;
  try {
    outcome = await processWebhookDelivery(deps, delivery);
  } catch (err) {
    try {
      deps.webhooks.deleteDelivery?.(input.hookId, gate.deliveryId);
    } catch {
      // best effort
    }
    throw err;
  }
  deps.webhooks.recordDelivery(input.hookId, gate.deliveryId);
  return { accepted: true, ...outcome };
}
