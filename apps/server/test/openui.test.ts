import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import {
  createTockEvalContext,
  createTockOpenUIParser,
  createTockOpenUIStore,
  createTockQueryManager,
  describeOpenUICatalog,
  evaluateOpenUIExpression,
  evaluateTockOpenUIRoot,
  executeOpenUIAction,
} from "@tock/protocol/openui";

describe("tock openui protocol library", () => {
  it("parses streaming OpenUI Lang with forward references and evaluates reactive derived expressions in 0ms", () => {
    const parser = createTockOpenUIParser();
    const program = [
      '$regime = "standard"',
      'tax = $regime == "ifici" ? 42600 : 101400',
      "savings = 101400 - tax",
      'root = Card([hero, opts, note], "Lisbon Tax Comparison", "tokyo-night")',
      'hero = HeroMetric("Estimated annual tax", @FormatCurrency(tax, "EUR"), $regime == "ifici" ? "-58%" : null, "per year", $regime == "ifici" ? "€101,400" : null, $regime == "ifici" ? "good" : "neutral")',
      "opts = OptionCards([o1, o2], $regime)",
      'o1 = OptionCard("standard", "Standard rates", "Up to 48% progressive")',
      'o2 = OptionCard("ifici", "IFICI regime", "20% flat, 10 yrs", "Recommended")',
      'note = savings > 0 ? Callout(@Concat(["You keep ", @FormatCurrency(savings, "EUR"), " more each year."]), "Annual savings", "good") : Callout("Tap IFICI regime to compare.", "Tip", "neutral")',
    ].join("\n");

    const partial = parser.set(program.split("\n").slice(0, 5).join("\n"), false);
    expect(partial.meta.unresolved).toEqual(["opts", "note"]);

    const full = parser.set(program, true);
    expect(full.meta.errors).toEqual([]);
    expect(full.stateDeclarations).toEqual({ $regime: "standard" });

    const store = createTockOpenUIStore();
    store.initialize(full.stateDeclarations, {});
    const evalCtx = createTockEvalContext(store);

    const before = evaluateTockOpenUIRoot(full, evalCtx);
    const beforeChildren = (before?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    expect(beforeChildren[0]?.props.value).toBe("€101,400");
    expect(beforeChildren[2]?.props.text).toBe("Tap IFICI regime to compare.");

    store.set("$regime", "ifici");
    const after = evaluateTockOpenUIRoot(full, evalCtx);
    const afterChildren = (after?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    expect(afterChildren[0]?.props.value).toBe("€42,600");
    expect(afterChildren[0]?.props.delta).toBe("-58%");
    expect(afterChildren[0]?.props.comparison).toBe("€101,400");
    expect(afterChildren[2]?.props.text).toBe("You keep €58,800 more each year.");

    // Verify @Copy and @ToAssistant execute cleanly
    let copied = "";
    let sent = "";
    executeOpenUIAction(
      { type: "Copy", params: { text: "bun run deploy" } },
      store,
      full.stateDeclarations,
      evalCtx,
      { onCopy: (t) => (copied = t), onOpenUrl: () => undefined, onSend: (m) => (sent = m) },
    );
    executeOpenUIAction(
      { type: "continue_conversation", message: "Check IFICI rules" },
      store,
      full.stateDeclarations,
      evalCtx,
      { onCopy: () => undefined, onOpenUrl: () => undefined, onSend: (m) => (sent = m) },
    );
    expect(copied).toBe("bun run deploy");
    expect(sent).toBe("Check IFICI rules");
  });

  it("supports @Filter, @Sum, @Percent, @Set, and @Reset across reactive $state changes", () => {
    const parser = createTockOpenUIParser();
    const program = [
      '$env = "all"',
      'rows = [{ name: "Workers", env: "prod", cost: 42 }, { name: "DO", env: "prod", cost: 28 }, { name: "Preview", env: "dev", cost: 10 }]',
      'filtered = $env == "all" ? rows : @Filter(rows, "env", "==", $env)',
      'root = Card([summary, chips, resetBtn], "Infra Spend", "gruvbox")',
      'summary = HeroMetric("Filtered services", @Count(filtered), @Percent(@Count(filtered), @Count(rows)))',
      "chips = Chips([ChipItem(\"all\", \"All\"), ChipItem(\"prod\", \"Prod\"), ChipItem(\"dev\", \"Dev\")], $env)",
      'resetBtn = Button("Reset", @Reset($env), "quiet")',
    ].join("\n");

    const parsed = parser.set(program, true);
    expect(parsed.meta.errors).toEqual([]);
    const store = createTockOpenUIStore();
    store.initialize(parsed.stateDeclarations, {});
    const evalCtx = createTockEvalContext(store);

    const r1 = evaluateTockOpenUIRoot(parsed, evalCtx);
    const c1 = (r1?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    expect(c1[0]?.props.value).toBe(3);
    expect(c1[0]?.props.delta).toBe("100%");

    store.set("$env", "prod");
    const r2 = evaluateTockOpenUIRoot(parsed, evalCtx);
    const c2 = (r2?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    expect(c2[0]?.props.value).toBe(2);
    expect(c2[0]?.props.delta).toBe("67%");

    // Execute @Reset($env) button action
    executeOpenUIAction(c2[2]?.props.action, store, parsed.stateDeclarations, evalCtx, {
      onCopy: () => undefined,
      onOpenUrl: () => undefined,
      onSend: () => undefined,
    });
    expect(store.get("$env")).toBe("all");
  });

  it("binds Tabs.active reactively to $state and isolates per-step action errors", () => {
    const parser = createTockOpenUIParser();
    const program = [
      '$tab = "overview"',
      'root = Card([tabs], "Reactive Tabs")',
      'tabs = Tabs([TabItem("overview", "Overview", [TextContent("A")]), TabItem("details", "Details", [TextContent("B")])], $tab)',
    ].join("\n");

    const parsed = parser.set(program, true);
    expect(parsed.meta.errors).toEqual([]);
    const store = createTockOpenUIStore();
    store.initialize(parsed.stateDeclarations, {});
    const evalCtx = createTockEvalContext(store);

    const root = evaluateTockOpenUIRoot(parsed, evalCtx);
    const rootChildren = (root?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    const tabsNode = rootChildren[0];
    const activeBinding = tabsNode?.props.active as { __reactive?: string; target?: string } | undefined;
    expect(activeBinding?.__reactive).toBe("assign");
    expect(activeBinding?.target).toBe("$tab");

    // Multi-step Action isolates a throwing step so later steps still run.
    let sent = "";
    executeOpenUIAction(
      {
        type: "Action",
        steps: [
          { type: "Copy", params: { text: "boom" } },
          { type: "continue_conversation", message: "still ran" },
        ],
      },
      store,
      parsed.stateDeclarations,
      evalCtx,
      {
        onCopy: () => {
          throw new Error("clipboard denied");
        },
        onOpenUrl: () => undefined,
        onSend: (m) => (sent = m),
      },
    );
    expect(sent).toBe("still ran");
  });

  it("supports live Query(), Mutation(), and chained @Run(mutation) -> @Run(query) via QueryManager", async () => {
    const parser = createTockOpenUIParser();
    const program = [
      '$newTitle = "Ship OpenUI Map"',
      'tasks = Query("tasks_list", { status: "all" }, { total: 0, openCount: 0 })',
      'create = Mutation("task_create", { title: $newTitle })',
      'root = Card([hero, addBtn], "Live Tasks")',
      'hero = HeroMetric("Open tasks", tasks.openCount)',
      'addBtn = Button("Add task", Action([@Run(create), @Run(tasks)]), "primary")',
    ].join("\n");

    const parsed = parser.set(program, true);
    expect(parsed.meta.errors).toEqual([]);
    expect(parsed.queryStatements).toHaveLength(1);
    expect(parsed.mutationStatements).toHaveLength(1);

    let openCount = 2;
    const calls: string[] = [];
    const store = createTockOpenUIStore();
    store.initialize(parsed.stateDeclarations, {});
    const qm = createTockQueryManager({
      async callTool(toolName, args) {
        calls.push(toolName);
        if (toolName === "tasks_list") return { total: openCount, openCount };
        if (toolName === "task_create") {
          expect(args).toEqual({ title: "Ship OpenUI Map" });
          openCount += 1;
          return { task: { id: "t1", title: args.title } };
        }
        throw new Error(`unexpected:${toolName}`);
      },
    });
    const evalCtx = createTockEvalContext(store, qm);
    qm.activate();
    qm.registerMutations([{ statementId: "create", toolName: "task_create" }]);
    qm.evaluateStatements(parsed.queryStatements, evalCtx.ctx);

    await new Promise((r) => setTimeout(r, 20));
    const before = evaluateTockOpenUIRoot(parsed, evalCtx);
    const beforeChildren = (before?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    const beforeHero = beforeChildren[0];
    expect(beforeHero?.props.value).toBe(2);

    const addBtn = beforeChildren[1];
    let mutationPromise: Promise<boolean> | undefined;
    executeOpenUIAction(addBtn?.props.action, store, parsed.stateDeclarations, evalCtx, {
      onCopy: () => undefined,
      onOpenUrl: () => undefined,
      onSend: () => undefined,
      onRunMutation: (id, refreshQueryIds) => {
        const stmt = parsed.mutationStatements.find((m) => m.statementId === id);
        const args = (stmt?.argsAST ? evaluateOpenUIExpression(stmt.argsAST, evalCtx) : {}) as Record<string, unknown>;
        mutationPromise = qm.fireMutation(id, args, refreshQueryIds);
      },
    });
    await mutationPromise;
    await new Promise((r) => setTimeout(r, 20));

    const after = evaluateTockOpenUIRoot(parsed, evalCtx);
    const afterChildren = (after?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    const afterHero = afterChildren[0];
    expect(afterHero?.props.value).toBe(3);
    expect(calls).toEqual(["tasks_list", "task_create", "tasks_list"]);
    qm.dispose();
  });

  it("parses dynamic multi-card Stack([Card(...), Card(...)]) with reactive @Set actions", () => {
    const parser = createTockOpenUIParser();
    const program = [
      '$city = "Lisbon"',
      "root = Stack([c1, c2])",
      'c1 = Card([hero, btns], "European Edge PoPs", "tokyo-night")',
      'hero = HeroMetric("Selected PoP", $city)',
      'btns = Buttons([Button("Switch to Berlin", @Set($city, "Berlin"), "primary")])',
      'c2 = Card([Progress("Rollout", 0.72)], "Deployment Progress")',
    ].join("\n");

    const parsed = parser.set(program, true);
    expect(parsed.meta.errors).toEqual([]);
    const store = createTockOpenUIStore();
    store.initialize(parsed.stateDeclarations, {});
    const evalCtx = createTockEvalContext(store);

    const root = evaluateTockOpenUIRoot(parsed, evalCtx);
    expect(root?.typeName).toBe("Stack");
    const cards = (root?.props.children ?? []) as Array<{ typeName: string; props: Record<string, unknown> }>;
    expect(cards).toHaveLength(2);
    expect(cards[0]?.typeName).toBe("Card");
    expect(cards[1]?.typeName).toBe("Card");
    const c1Children = (cards[0]?.props.children ?? []) as Array<{ props: Record<string, unknown> }>;
    const buttons = (c1Children[1]?.props.items ?? []) as Array<{ props: Record<string, unknown> }>;
    executeOpenUIAction(buttons[0]?.props.action, store, parsed.stateDeclarations, evalCtx, {
      onCopy: () => undefined,
      onOpenUrl: () => undefined,
      onSend: () => undefined,
    });
    expect(store.get("$city")).toBe("Berlin");
  });

  it("executes authenticated OpenUI tools on TockDO (system_status, task_create, tasks_list, task_update, unknown 404)", async () => {
    const testEnv = env as unknown as Env;
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`openui-tools-${crypto.randomUUID()}@test`));

    const statusRes = await stub.callOpenUITool("system_status", {});
    expect(statusRes.status).toBe(200);
    const statusJson = JSON.parse(statusRes.bodyJson) as { ok: boolean; data: { ok: boolean; timestamp: number } };
    expect(statusJson.ok).toBe(true);
    expect(statusJson.data.ok).toBe(true);
    expect(typeof statusJson.data.timestamp).toBe("number");

    const createRes = await stub.callOpenUITool("task_create", { title: "Verify live OpenUI polling" });
    expect(createRes.status).toBe(200);
    const created = JSON.parse(createRes.bodyJson) as { ok: boolean; data: { task: { id: string; title: string; status: string } } };
    expect(created.data.task.title).toBe("Verify live OpenUI polling");

    const listRes = await stub.callOpenUITool("tasks_list", { status: "active" });
    expect(listRes.status).toBe(200);
    const listed = JSON.parse(listRes.bodyJson) as { ok: boolean; data: { openCount: number; tasks: Array<{ id: string }> } };
    expect(listed.data.openCount).toBeGreaterThanOrEqual(1);
    expect(listed.data.tasks.some((t) => t.id === created.data.task.id)).toBe(true);

    const updateRes = await stub.callOpenUITool("task_update", { id: created.data.task.id, status: "completed" });
    expect(updateRes.status).toBe(200);
    const updated = JSON.parse(updateRes.bodyJson) as { ok: boolean; data: { task: { status: string } } };
    expect(updated.data.task.status).toBe("completed");

    const unknownRes = await stub.callOpenUITool("not_a_real_tool", {});
    expect(unknownRes.status).toBe(404);

    // Read-only Query() calls must never execute mutating tools or unverified MCP writes
    const blockedCreate = await stub.callOpenUITool("task_create", { title: "Should fail" }, true);
    expect(blockedCreate.status).toBe(403);
    const blockedUpdate = await stub.callOpenUITool("task_update", { id: created.data.task.id, status: "dismissed" }, true);
    expect(blockedUpdate.status).toBe(403);
    const allowedRead = await stub.callOpenUITool("tasks_list", { status: "all" }, true);
    expect(allowedRead.status).toBe(200);
  });

  it("generates a compact OpenUI Lang prompt documenting components, functions, and bindings under 9 KB", () => {
    const prompt = describeOpenUICatalog();
    expect(prompt.length).toBeLessThan(9000);
    expect(prompt).toContain("HeroMetric");
    expect(prompt).toContain("OptionCards");
    expect(prompt).toContain("EditableTable");
    expect(prompt).toContain("FormatCurrency");
    expect(prompt).toContain("Stack");
    expect(prompt).toContain("system_status");
    expect(prompt).toContain("targetLabel");
    expect(prompt).toContain("```openui");
  });
});
