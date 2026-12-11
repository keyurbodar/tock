import { ROOT_SESSION } from "agents/harness/pi";
import { type ConversationId, ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Threads } from "./Threads.js";
import { DoStorage } from "../platform/DoStorage.js";
import { ConversationSqliteStorage, type TranscriptHit } from "../storage/conversation-storage.js";

/**
 * The Durable Object's pi conversations. `storage` is the pi-durable `Storage` adapter the harness runs on (opened
 * once, on first use); domain code reads the transcript through the effects here.
 */
export class Conversations extends Context.Service<
  Conversations,
  {
    readonly storage: () => Effect.Effect<ConversationSqliteStorage>;
    readonly searchTranscript: (
      query: string,
      channelId?: string,
      limit?: number,
    ) => Effect.Effect<TranscriptHit[]>;
  }
>()("@kiko/server/channels/Conversations") {}

const make = Effect.gen(function* () {
  const { storage: doStorage } = yield* DoStorage;
  const threads = yield* Threads;
  // oxlint-disable-next-line kiko/effect-run-at-boundary -- pi-durable's storage adapter calls these resolvers synchronously
  const runSync = Effect.runSyncWith(yield* Effect.context<never>());
  let opened: ConversationSqliteStorage | undefined;

  // The adapter resolves channels synchronously from inside pi-durable's calls, so Threads effects run there.
  const open = () =>
    (opened ??= ConversationSqliteStorage.open(doStorage, {
      resolveChannelId: (cid) =>
        runSync(
          threads.threadOfSession(cid === ROOT_CONVERSATION_ID ? ROOT_SESSION : String(cid)),
        ) ?? ROOT_SESSION,
      resolveConversationId: (channelId) => {
        const session =
          channelId === ROOT_SESSION ? ROOT_SESSION : runSync(threads.session(channelId));
        if (!session) return undefined;
        if (session === ROOT_SESSION) return ROOT_CONVERSATION_ID;
        const n = Number(session);
        return Number.isSafeInteger(n) && n >= 1 ? (n as ConversationId) : undefined;
      },
    }));

  return Conversations.of({
    storage: Effect.fn("Conversations.storage")(() => Effect.sync(open)),
    searchTranscript: Effect.fn("Conversations.searchTranscript")(
      (query: string, channelId?: string, limit?: number) =>
        Effect.sync(() => open().searchTranscript(query, channelId, limit)),
    ),
  });
});

export const layer = Layer.effect(Conversations, make);
