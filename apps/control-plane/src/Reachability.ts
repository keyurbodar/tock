import { BackendHealth, KIKO_PROTOCOL } from "@kiko/protocol";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const DOH = "https://cloudflare-dns.com/dns-query";
const CHECK_TIMEOUT = Duration.seconds(5);

/** Where a fresh backend stands, seen from outside: its name does not resolve yet, it resolves but is not serving, or it is ready. */
export type ReachabilityStep = "dns_pending" | "health_pending" | "ready";

const DohAnswer = Schema.Struct({
  Status: Schema.Number,
  Answer: Schema.optionalKey(Schema.Array(Schema.Struct({ type: Schema.Number, data: Schema.String }))),
});

/**
 * Checks a backend origin the way a browser will reach it: a DNS-over-HTTPS lookup of its host (so the browser never
 * asks first and caches a negative answer, H1), then `/api/v1/health` reporting this protocol.
 */
export class Reachability extends Context.Service<
  Reachability,
  { readonly check: (backendOrigin: string) => Effect.Effect<ReachabilityStep> }
>()("@kiko/control-plane/Reachability") {}

export const layer = Layer.effect(
  Reachability,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;

    const resolves = Effect.fnUntraced(function* (host: string) {
      const answer = yield* http
        .execute(
          HttpClientRequest.get(DOH).pipe(
            HttpClientRequest.setUrlParams({ name: host, type: "A" }),
            HttpClientRequest.setHeader("accept", "application/dns-json"),
          ),
        )
        .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk), Effect.flatMap(HttpClientResponse.schemaBodyJson(DohAnswer)), Effect.timeoutOption(CHECK_TIMEOUT), Effect.option);
      const body = Option.flatten(answer);
      return Option.isSome(body) && body.value.Status === 0 && body.value.Answer?.some((record) => record.type === 1) === true;
    });

    const healthy = Effect.fnUntraced(function* (origin: string) {
      const answer = yield* http
        .execute(HttpClientRequest.get(`${origin}/api/v1/health`))
        .pipe(
          Effect.flatMap(HttpClientResponse.filterStatus((status) => status === 200)),
          Effect.flatMap(HttpClientResponse.schemaBodyJson(BackendHealth)),
          Effect.timeoutOption(CHECK_TIMEOUT),
          Effect.option,
        );
      const body = Option.flatten(answer);
      return Option.isSome(body) && body.value.protocol === KIKO_PROTOCOL;
    });

    const check = Effect.fn("Reachability.check")(function* (backendOrigin: string) {
      if (!(yield* resolves(new URL(backendOrigin).hostname))) return "dns_pending" as const;
      return (yield* healthy(backendOrigin)) ? ("ready" as const) : ("health_pending" as const);
    });

    return Reachability.of({ check });
  }),
);
