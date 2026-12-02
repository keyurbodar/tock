import * as Effect from "effect/Effect"
import * as PubSub from "effect/PubSub"
import * as Stream from "effect/Stream"

/**
 * One publish/subscribe topic per key (t3code's per-thread bus): a subscriber sees every value published after it
 * subscribed, in order, and nothing that was published before — the journal, not the bus, is what a client resumes from.
 * Unbounded, because a durable object's subscribers are its own sockets and a slow one must not stall a run.
 */
export class TopicBus<T> {
  private readonly topics = new Map<string, PubSub.PubSub<T>>()

  topic(key: string): PubSub.PubSub<T> {
    let topic = this.topics.get(key)
    if (!topic) {
      topic = Effect.runSync(PubSub.unbounded<T>())
      this.topics.set(key, topic)
    }
    return topic
  }

  publish(key: string, value: T): void {
    PubSub.publishUnsafe(this.topic(key), value)
  }

  /** A subscription's values as a stream; the stream closes its subscription when it ends. */
  subscribe(key: string): Stream.Stream<T> {
    return Stream.fromPubSub(this.topic(key))
  }
}
