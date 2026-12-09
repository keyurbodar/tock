import type { DomainChangedPayload, SyncDomain } from "@kiko/protocol";
import type { StoreChange, StoreChangeListener } from "../lib/sql.js";

export interface SyncableStore {
  setOnChange(listener: StoreChangeListener | undefined): void;
}

export interface DomainSyncStores {
  readonly threads: SyncableStore & { threadOfSession(session: string): string | undefined };
  readonly workspace: SyncableStore;
  readonly files: SyncableStore;
  readonly routines: SyncableStore;
  readonly tasks: SyncableStore;
  readonly deliverables: SyncableStore;
  readonly artifacts: SyncableStore;
  readonly surfaces: SyncableStore;
  readonly skills: SyncableStore;
  readonly settingsStore: SyncableStore;
  readonly catalog: SyncableStore;
  readonly plugins: SyncableStore;
}

type AnnounceDomainChanged = (event: "domain.changed", payload: DomainChangedPayload) => void;

const STORE_DOMAINS: readonly (readonly [keyof DomainSyncStores, SyncDomain])[] = [
  ["threads", "threads"],
  ["workspace", "workspace"],
  ["files", "files"],
  ["routines", "schedules"],
  ["tasks", "tasks"],
  ["deliverables", "deliverables"],
  ["artifacts", "artifacts"],
  ["surfaces", "surfaces"],
  ["skills", "skills"],
  ["settingsStore", "settings"],
  ["catalog", "catalog"],
  ["plugins", "plugins"],
];

function resolveChannelId(
  threads: DomainSyncStores["threads"],
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  return threads.threadOfSession(raw) ?? raw;
}

/**
 * Wires every SQLite store's write chokepoint to broadcast typed `domain.changed`
 * events over the live WebSocket hub. Runs in memory (0 extra SQLite writes) so
 * every mutation path — RPC, Pi tools, codemode, HTTP uploads, webhooks, alarms —
 * automatically notifies connected clients.
 */
export function attachDomainSync(
  stores: DomainSyncStores,
  announce: AnnounceDomainChanged,
): void {
  const emit = (domain: SyncDomain, change: StoreChange): void => {
    const payload: DomainChangedPayload = {
      domain,
      action: change.action,
      ...(change.id !== undefined ? { id: change.id } : {}),
      ...(change.channelId !== undefined
        ? { channelId: resolveChannelId(stores.threads, change.channelId) }
        : {}),
    };
    announce("domain.changed", payload);
  };

  for (const [key, domain] of STORE_DOMAINS) {
    stores[key].setOnChange((change) => emit(domain, change));
  }
}
