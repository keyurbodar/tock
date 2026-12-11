import { afterEach, describe, expect, it, vi } from "vitest";
import { connect, type Kiko } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

const changes = (kiko: Kiko, domain: string) =>
  kiko.events.flatMap((event) => (event.event === "domain.changed" && event.payload.domain === domain ? [event.payload] : []));

describe("MCP server RPCs", () => {
  it("adds, disables, lists and deletes a server, announcing each change", async () => {
    const kiko = await connect("rpc-mcp-crud@test");
    await kiko.call("owner.get");
    const added = (await kiko.call("mcp.upsert", { name: "weather", url: "https://weather.example/mcp" })) as { id: string };
    expect(added).toMatchObject({ name: "weather", url: "https://weather.example/mcp", enabled: true, authMode: "headers", toolCount: null });
    expect(await kiko.call("mcp.list")).toEqual([expect.objectContaining({ id: added.id, name: "weather", enabled: true })]);

    expect(await kiko.call("mcp.enable", { idOrName: "weather", enabled: false })).toMatchObject({ id: added.id, enabled: false });
    expect(await kiko.call("mcp.list")).toEqual([expect.objectContaining({ id: added.id, enabled: false })]);

    expect(await kiko.call("mcp.delete", { idOrName: "nope" })).toEqual({ deleted: false });
    expect(await kiko.call("mcp.delete", { idOrName: "weather" })).toEqual({ deleted: true });
    expect(await kiko.call("mcp.list")).toEqual([]);

    await kiko.until(() => (changes(kiko, "mcp").length >= 3 ? true : undefined), "three mcp changes");
    expect(changes(kiko, "mcp")).toEqual([
      { domain: "mcp", action: "upsert", id: "weather" },
      { domain: "mcp", action: "upsert", id: "weather" },
      { domain: "mcp", action: "delete", id: "weather" },
    ]);
    kiko.close();
  });

  it("refuses a server it does not know, and a URL it cannot use", async () => {
    const kiko = await connect("rpc-mcp-refusals@test");
    const callback = "https://kiko.example.com";
    for (const [tag, payload] of [
      ["mcp.enable", { idOrName: "nope", enabled: false }],
      ["mcp.test", { idOrName: "nope" }],
      ["mcp.tools", { serverName: "nope" }],
      ["mcp.reconnect", { idOrName: "nope" }],
      ["mcp.freshSignIn", { idOrName: "nope", callbackHost: callback }],
    ] as const) {
      expect(await kiko.fails(tag, payload as never), tag).toMatchObject({ code: "not_found" });
    }
    expect(await kiko.fails("mcp.upsert", { name: "bad", url: "not a url" })).toMatchObject({ code: "invalid_url" });
    expect(await kiko.fails("mcp.connectOAuth", { name: "o", url: "ftp://files.example/mcp", callbackHost: callback })).toMatchObject({ code: "invalid_url" });
    expect(await kiko.call("mcp.list")).toEqual([]);
    kiko.close();
  });

  it("reports a server it cannot reach: tools fail with connect_failed, reconnect records the failure", async () => {
    const kiko = await connect("rpc-mcp-unreachable@test");
    await kiko.call("owner.get");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 500 }));
    await kiko.call("mcp.upsert", { name: "down", url: "https://down.example/mcp" });
    expect(await kiko.fails("mcp.tools", { serverName: "down" })).toMatchObject({ code: "connect_failed" });
    const reconnected = await kiko.call("mcp.reconnect", { idOrName: "down" });
    expect(reconnected).toMatchObject({ name: "down", connectionState: "failed", lastError: expect.stringContaining("connect_failed") });
    await kiko.until(() => changes(kiko, "mcp").find((change) => change.action === "refresh"), "an mcp refresh");
    expect(changes(kiko, "mcp").filter((change) => change.action === "refresh")).toEqual([{ domain: "mcp", action: "refresh", id: "down" }]);
    kiko.close();
  });

  it("asks for the Composio hub before an app, and refreshes the catalog", async () => {
    const kiko = await connect("rpc-mcp-composio@test");
    await kiko.call("owner.get");
    expect(await kiko.call("mcp.composioToolkit", { slug: "gmail" })).toMatchObject({ hubConnected: false, connected: false, status: "hub_disconnected" });
    await kiko.until(() => changes(kiko, "catalog")[0], "a catalog refresh");
    expect(changes(kiko, "catalog")).toEqual([{ domain: "catalog", action: "refresh" }]);
    kiko.close();
  });

  it("fails an app connection when the Composio hub cannot be reached", async () => {
    const kiko = await connect("rpc-mcp-composio-down@test");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 500 }));
    await kiko.call("mcp.upsert", { name: "composio", url: "https://connect.composio.dev/mcp" });
    expect(await kiko.fails("mcp.composioToolkit", { slug: "gmail" })).toMatchObject({ code: "connect_failed" });
    kiko.close();
  });

  it("searches the public MCP registry and answers its remote servers with the next cursor", async () => {
    const asked: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      asked.push(new Request(input as RequestInfo, init).url);
      return Response.json({
        servers: [{ server: { name: "io.example/weather", description: "Forecasts", remotes: [{ type: "streamable-http", url: "https://weather.example/mcp" }] } }],
        metadata: { nextCursor: "page-2" },
      });
    });
    const kiko = await connect("rpc-mcp-registry@test");
    expect(await kiko.call("mcp.registrySearch", { query: "weather" })).toEqual({
      results: [expect.objectContaining({ name: "weather", description: "Forecasts", url: "https://weather.example/mcp" })],
      cursor: "page-2",
    });
    expect(asked).toEqual([expect.stringContaining("search=weather")]);
    kiko.close();
  });

  it("fails a registry search the registry cannot answer", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("unavailable", { status: 503 }));
    const kiko = await connect("rpc-mcp-registry-down@test");
    expect(await kiko.fails("mcp.registrySearch", { query: "weather" })).toMatchObject({ code: "request_failed" });
    kiko.close();
  });
});
