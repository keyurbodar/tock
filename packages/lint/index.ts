import { definePlugin, defineRule, type ESTree } from "@oxlint/plugins"

/**
 * Effect programs run only at boundaries (plan/effect-architecture.md §1 rule 3 and §7.2):
 * a ManagedRuntime at an entry point, tests and scripts. `.oxlintrc.json` turns the rule off
 * for those files and lists, by owner, the files still being migrated.
 */
const RUNNER = /^run[A-Z]/

const memberCall = (call: ESTree.CallExpression): { readonly object: string; readonly property: string } | null => {
  const callee = call.callee
  if (callee.type !== "MemberExpression" || callee.computed) return null
  if (callee.object.type !== "Identifier" || callee.property.type !== "Identifier") return null
  return { object: callee.object.name, property: callee.property.name }
}

const effectRunAtBoundary = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Effect.run* and Scope.makeUnsafe only at runtime boundaries." },
  },
  create(context) {
    return {
      CallExpression(node) {
        const call = memberCall(node)
        if (!call) return
        if (call.object === "Effect" && RUNNER.test(call.property)) {
          context.report({
            node,
            message:
              `Effect.${call.property} outside a runtime boundary. Yield the effect from the calling Effect.fn, or run it once at the entry point through that app's ManagedRuntime (runtime.runPromise / runtime.runFork).`,
          })
        }
        if (call.object === "Scope" && call.property === "makeUnsafe") {
          context.report({
            node,
            message:
              "Scope.makeUnsafe outside a runtime boundary. Give the fiber an owner: Effect.forkScoped inside a layer, or the scope of the app's ManagedRuntime.",
          })
        }
      },
    }
  },
})

/** An RPC failure mapping goes through `asRpcFailure`, whose type refuses an Effect that cannot fail. */
const rpcFailureThroughTypedHelper = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Map handler failures with asRpcFailure, never Effect.mapError(toRpcFailure)." },
  },
  create(context) {
    return {
      CallExpression(node) {
        const call = memberCall(node)
        if (!call || call.object !== "Effect" || call.property !== "mapError") return
        const [mapper] = node.arguments
        if (mapper?.type !== "Identifier" || mapper.name !== "toRpcFailure") return
        context.report({
          node,
          message:
            "Effect.mapError(toRpcFailure) also compiles on an Effect that cannot fail, which leaves a dead RPC error path. Pipe through asRpcFailure from do/handlers/failure.ts instead; if it does not compile, the step cannot fail: drop the mapping.",
        })
      },
    }
  },
})

/** Tests reach the Worker through test/support/self.ts, whose import of src/index.ts lets `vitest related` select them. */
const selfThroughSupport = defineRule({
  meta: {
    type: "problem",
    docs: { description: "Import SELF from test/support/self.ts, never straight from cloudflare:test." },
  },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source.value !== "cloudflare:test") return;
        for (const specifier of node.specifiers) {
          if (specifier.type !== "ImportSpecifier" || specifier.imported.type !== "Identifier" || specifier.imported.name !== "SELF") continue;
          context.report({
            node: specifier,
            message:
              "SELF from cloudflare:test hides this test from `vitest related`, so mutation runs never select it. Import { SELF } from ./support/self.js, which imports src/index.js.",
          });
        }
      },
    };
  },
});

export default definePlugin({
  meta: { name: "kiko" },
  rules: {
    "effect-run-at-boundary": effectRunAtBoundary,
    "rpc-failure-through-typed-helper": rpcFailureThroughTypedHelper,
    "self-through-support": selfThroughSupport,
  },
})
