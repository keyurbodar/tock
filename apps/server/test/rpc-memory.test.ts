import { runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { memoryHandlers } from "../src/do/handlers/memory.js";
import { EmbeddingFailed } from "../src/memory/Embeddings.js";
import type { TockDO } from "../src/do/index.js";
import { Memory } from "../src/memory/Memory.js";
import { Vault } from "../src/storage/Vault.js";
import { connect, type Kiko } from "./support/rpc.js";

const remember = (kiko: Kiko, batch: Parameters<Memory["Service"]["applyBatch"]>[0]) =>
  runInDurableObject(kiko.stub, (instance: TockDO) => instance.domain.runPromise(Memory.use((memory) => memory.applyBatch(batch))));

const syncs = (kiko: Kiko) => kiko.events.flatMap((event) => (event.event === "notes.sync" ? [event.payload] : []));

describe("memory RPCs", () => {
  it("bulk forget keeps unrelated, superseded and out-of-channel records separate", async () => {
    const kiko = await connect("bulk-forget@test");
    await runInDurableObject(kiko.stub, (instance: TockDO, state) => {
      const sql = state.storage.sql;
      for (const id of ["a", "b", "old", "other", "global", "project"]) {
        sql.exec("INSERT INTO tock_memory_items(id, kind, topic, content, created_at, channel_id, superseded_by) VALUES (?, 'fact', ?, ?, 1, ?, ?)",
          id, id === "project" ? "projects" : "people", id, id === "global" ? null : id === "other" ? "y" : "x", id === "old" ? "b" : null);
        if (id !== "old") sql.exec("INSERT INTO tock_memory_fts(id, content, keywords) VALUES (?, ?, '')", id, id);
      }
      const searchable = () => sql.exec<{id: string}>("SELECT id FROM tock_memory_fts ORDER BY id").toArray().map(r => r.id);
      const forget = () => instance.domain.runSync(Memory.use((memory) => memory.deleteTopic("people", "x")));
      expect(forget()).toBe(2);
      expect(forget()).toBe(0);
      expect(searchable()).toEqual(["global", "other", "project"]);
      expect(sql.exec("SELECT superseded_by FROM tock_memory_items WHERE id = 'old'").one().superseded_by).toBe("b");
      expect(instance.domain.runSync(Memory.use((memory) => memory.reset("x"))).clearedItems).toBe(4);
      expect(searchable()).toEqual(["global", "other"]);
    });
    kiko.close();
  });

  it("shows what the owner's agent remembers, by topic and as a whole, and forgets a topic", async () => {
    const kiko = await connect("rpc-memory@test");
    await remember(kiko, {
      coreContent: "Keyur runs Kiko.",
      addItems: [
        { kind: "preference", topic: "preferences", content: "Prefers metric units." },
        { kind: "fact", topic: "people", content: "Asha is the designer." },
      ],
    });
    const topics = (await kiko.call("memory.topics", {})) as { topics: Array<{ topic: string; count: number }> };
    expect(Object.fromEntries(topics.topics.map((topic) => [topic.topic, topic.count]))).toMatchObject({ preferences: 1, people: 1 });

    const all = (await kiko.call("memory.get", {})) as { core: { content: string }; recent: Array<{ content: string }> };
    expect(all.core.content).toBe("Keyur runs Kiko.");
    expect(all.recent.map((item) => item.content).sort()).toEqual(["Asha is the designer.", "Prefers metric units."]);

    const found = await kiko.call("memory.search", { query: "metric units" });
    expect(JSON.stringify(found)).toContain("Prefers metric units.");

    expect(await kiko.call("memory.deleteTopic", { topic: "people" })).toEqual({ deleted: 1 });
    expect(((await kiko.call("memory.get", {})) as { recent: Array<{ content: string }> }).recent.map((item) => item.content)).toEqual(["Prefers metric units."]);
    kiko.close();
  });
});

describe("notes RPCs", () => {
  it("stores notes, marks them read, drops them, and tells every client", async () => {
    const kiko = await connect("rpc-notes@test");
    await kiko.call("owner.get");
    const note = { id: "n1", chat: "chat-a", tone: "needs" as const, title: "Approve the invoice", body: "INV-7 waits", at: 1000 };
    expect(await kiko.call("notes.put", { notes: [note, { ...note, id: "n2", chat: "chat-b", title: "Deploy done", tone: "done" as const, at: 2000 }] })).toEqual({ changed: 2 });
    expect(await kiko.call("notes.put", { notes: [note] })).toEqual({ changed: 0 });
    expect(((await kiko.call("notes.list")) as Array<{ id: string; read: boolean }>).map((held) => [held.id, held.read])).toEqual([["n2", false], ["n1", false]]);

    expect(await kiko.call("notes.read", { chat: "chat-a" })).toEqual({ ok: true });
    expect(((await kiko.call("notes.list")) as Array<{ id: string; read: boolean }>).map((held) => [held.id, held.read])).toEqual([["n2", false], ["n1", true]]);

    expect(await kiko.call("notes.drop", { ids: ["n2"] })).toEqual({ ok: true });
    expect(((await kiko.call("notes.list")) as Array<{ id: string; read: boolean }>).map((held) => held.id)).toEqual(["n1"]);

    await kiko.until(() => (syncs(kiko).length >= 3 ? true : undefined), "three notes syncs");
    expect(syncs(kiko)).toEqual([
      { put: [expect.objectContaining({ id: "n1" }), expect.objectContaining({ id: "n2" })] },
      { read: { chat: "chat-a", all: false } },
      { drop: ["n2"] },
    ]);
    kiko.close();
  });
});

describe("vault RPCs", () => {
  it("saves, renames and deletes a secret without ever answering its value", async () => {
    const kiko = await connect("rpc-vault@test");
    expect(await kiko.call("vault.set", { name: "GITHUB_TOKEN", value: "ghp_secret", description: "GitHub", origin: "https://api.github.com" })).toEqual({
      name: "GITHUB_TOKEN",
      saved: true,
    });
    expect(await kiko.call("vault.update", { name: "GITHUB_TOKEN", rename: "GH_TOKEN", description: "GitHub bot" })).toEqual({ name: "GH_TOKEN", saved: true });
    const listed = await kiko.call("vault.list");
    expect(listed).toEqual([expect.objectContaining({ name: "GH_TOKEN", description: "GitHub bot", origin: "https://api.github.com" })]);
    expect(JSON.stringify(listed)).not.toContain("ghp_secret");

    expect(await kiko.call("vault.delete", { name: "GH_TOKEN" })).toEqual({ deleted: true });
    expect(await kiko.call("vault.delete", { name: "GH_TOKEN" })).toEqual({ deleted: false });
    expect(await kiko.call("vault.list")).toEqual([]);
    expect(await kiko.fails("vault.update", { name: "MISSING", description: "x" })).toMatchObject({ code: expect.any(String) });
    kiko.close();
  });

  it("refuses to overwrite a provider key through vault.set", async () => {
    const kiko = await connect("rpc-vault-provider@test");
    const providerName = "OPENAI_API_KEY";
    await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(Vault.use((vault) => vault.set(providerName, "sk-provider", "OpenAI key", "llm"))),
    );
    expect(await kiko.fails("vault.set", { name: providerName, value: "overwrite" })).toEqual({ code: "request_failed", message: `secret_exists:${providerName}` });
    kiko.close();
  });
});

describe("memory.search when the embedding provider fails", () => {
  it("fails the request rather than answering that nothing matched", async () => {
    const failing = { searchHybrid: () => Effect.fail(new EmbeddingFailed({ reason: "http", provider: "openai", detail: "503" })) };
    const exit = await Effect.runPromiseExit(
      memoryHandlers["memory.search"]({ query: "invoices" }).pipe(Effect.provideService(Memory, failing as never)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) expect(exit.cause.reasons[0]).toMatchObject({ _tag: "Fail", error: { _tag: "RpcFailure" } });
  });
});
