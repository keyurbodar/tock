import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";

/** Upper bound for any outbound request to answer with headers. A body read is bounded by its caller. */
export const OutboundTimeout = Context.Reference<Duration.Duration>(
  "@kiko/server/platform/OutboundTimeout",
  {
    defaultValue: () => Duration.seconds(15),
  },
);

const IDEMPOTENT = new Set(["GET", "HEAD", "OPTIONS"]);

const isTransport = (error: HttpClientError.HttpClientError) =>
  error.reason._tag === "TransportError";

/**
 * Outbound policy for every domain HTTP call: a timeout that aborts the fetch (it surfaces as a
 * transport error), and two jittered retries of transport failures for idempotent methods only.
 */
export const layer: Layer.Layer<HttpClient.HttpClient> = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, (client) =>
    HttpClient.transform(client, (response, request) => {
      const bounded = Effect.flatMap(OutboundTimeout, (timeout) =>
        response.pipe(
          Effect.timeoutOrElse({
            duration: timeout,
            orElse: () =>
              Effect.fail(
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.TransportError({
                    request,
                    description: `timed out after ${Duration.format(timeout)}`,
                  }),
                }),
              ),
          }),
        ),
      );
      return IDEMPOTENT.has(request.method)
        ? bounded.pipe(
            Effect.retry({
              while: isTransport,
              times: 2,
              schedule: Schedule.exponential("200 millis").pipe(Schedule.jittered),
            }),
          )
        : bounded;
    }),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
