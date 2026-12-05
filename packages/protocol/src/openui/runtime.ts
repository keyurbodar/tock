import {
  createQueryManager,
  createStore,
  createStreamingParser,
  evaluate,
  evaluateRoot,
  extractToolResult,
  isElementNode,
  resolveStateField,
  type ASTNode,
  type ActionPlan,
  type ActionStep,
  type ElementNode,
  type EvalContext,
  type EvaluationContext,
  type MutationNode,
  type MutationResult,
  type MutationStatementInfo,
  type ParseResult,
  type QueryManager,
  type QueryStatementInfo,
  type StateField,
  type Store,
  type StreamParser,
  type ToolProvider,
} from "@openuidev/lang-core"
import { getTockOpenUILibrary, tockOpenUIFunctions } from "./library.js"

type RuntimeFunctionsMap = NonNullable<EvaluationContext["functions"]>

let cachedSchema: ReturnType<ReturnType<typeof getTockOpenUILibrary>["toJSONSchema"]> | undefined
let cachedRuntimeFns: RuntimeFunctionsMap | undefined

export function getTockOpenUISchema() {
  if (!cachedSchema) cachedSchema = getTockOpenUILibrary().toJSONSchema()
  return cachedSchema
}

export function getTockOpenUIRuntimeFunctions(): RuntimeFunctionsMap {
  if (!cachedRuntimeFns) {
    const schema = getTockOpenUISchema()
    cachedRuntimeFns = Object.fromEntries(
      tockOpenUIFunctions.map((f) => [
        f.name,
        {
          ...(schema.functions?.[f.name] ?? { params: {} }),
          fn: f.fn,
        },
      ]),
    )
  }
  return cachedRuntimeFns
}

export function createTockOpenUIParser(): StreamParser {
  return createStreamingParser(getTockOpenUISchema(), "root")
}

export function createTockOpenUIStore(): Store {
  return createStore()
}

export function createTockQueryManager(toolProvider: ToolProvider | null): QueryManager {
  return createQueryManager(toolProvider)
}

export function createTockEvalContext(store: Store, queryManager?: QueryManager | null): EvalContext {
  const schema = getTockOpenUISchema()
  const ctx: EvaluationContext = {
    getState: (name) => store.get(name),
    resolveRef: (name) => {
      if (!queryManager) return undefined
      const queryVal = queryManager.getResult(name)
      if (queryVal !== undefined) return queryVal
      const mutationVal = queryManager.getMutationResult(name)
      if (mutationVal !== null) return mutationVal
      return undefined
    },
    functions: getTockOpenUIRuntimeFunctions(),
    actions: schema.actions,
  }
  return {
    library: getTockOpenUILibrary(),
    store,
    ctx,
  }
}

export function evaluateTockOpenUIRoot(result: ParseResult, evalCtx: EvalContext): ElementNode | null {
  return evaluateRoot(result, evalCtx)
}

export function evaluateOpenUIExpression(node: ASTNode, evalCtx: EvalContext): unknown {
  return evaluate(node, evalCtx.ctx, { library: getTockOpenUILibrary() })
}

export interface ActionExecutionHandlers {
  readonly onSend: (message: string) => void
  readonly onOpenUrl: (url: string) => void
  readonly onCopy: (text: string) => void
  readonly onRunQuery?: (statementId: string) => void
  readonly onRunMutation?: (statementId: string, refreshQueryIds?: string[]) => void
}

function isActionPlan(raw: unknown): raw is ActionPlan {
  return typeof raw === "object" && raw !== null && Array.isArray((raw as ActionPlan).steps)
}

/**
 * Executes an OpenUI ActionPlan (@Set, @Reset, @Copy, @OpenUrl, @ToAssistant, @Run, or chained Action([...])).
 * When a mutation @Run step is immediately followed by query @Run steps, those query ids are attached as
 * `refreshQueryIds` so the queries refetch after the mutation settles rather than racing ahead of it.
 */
export function executeOpenUIAction(
  rawAction: unknown,
  store: Store,
  defaults: Readonly<Record<string, unknown>>,
  evalCtx: EvalContext,
  handlers: ActionExecutionHandlers,
): void {
  if (!rawAction || typeof rawAction !== "object") return

  if (isActionPlan(rawAction)) {
    const steps = rawAction.steps
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!
      if (step.type === "run" && step.refType === "mutation") {
        const refreshIds: string[] = []
        while (i + 1 < steps.length) {
          const next = steps[i + 1]!
          if (next.type === "run" && next.refType === "query") {
            refreshIds.push(next.statementId)
            i++
          } else {
            break
          }
        }
        try {
          handlers.onRunMutation?.(step.statementId, refreshIds.length > 0 ? refreshIds : undefined)
        } catch {
          // Isolate step failures so subsequent @Set / @Reset steps in the same Action([...]) still run.
        }
        continue
      }
      try {
        executeSingleStep(step, store, defaults, evalCtx, handlers)
      } catch {
        // Isolate step failures so subsequent @Set / @Reset steps in the same Action([...]) still run.
      }
    }
    return
  }

  // Legacy plain action object fallback ({ type: "open_url" | "continue_conversation" | "Copy", ... })
  const obj = rawAction as { type?: string; url?: string; context?: string; message?: string; params?: Record<string, unknown> }
  if (obj.type === "open_url" && typeof obj.url === "string") {
    handlers.onOpenUrl(obj.url)
  } else if (obj.type === "continue_conversation") {
    const msg = obj.message ?? obj.context
    if (typeof msg === "string" && msg.trim()) handlers.onSend(msg.trim())
  } else if (obj.type === "Copy" && typeof obj.params?.text === "string") {
    handlers.onCopy(obj.params.text)
  }
}

function executeSingleStep(
  step: ActionStep,
  store: Store,
  defaults: Readonly<Record<string, unknown>>,
  evalCtx: EvalContext,
  handlers: ActionExecutionHandlers,
): void {
  switch (step.type) {
    case "set": {
      const nextVal = evaluate(step.valueAST, evalCtx.ctx, { library: getTockOpenUILibrary() })
      store.set(step.target, nextVal)
      return
    }
    case "reset": {
      for (const target of step.targets) {
        if (Object.hasOwn(defaults, target)) store.set(target, defaults[target], { pristine: true })
        else store.set(target, undefined)
      }
      return
    }
    case "continue_conversation": {
      if (step.message?.trim()) handlers.onSend(step.message.trim())
      return
    }
    case "open_url": {
      if (step.url) handlers.onOpenUrl(step.url)
      return
    }
    case "custom_action": {
      if (step.name === "Copy" && typeof step.params?.text === "string") {
        handlers.onCopy(step.params.text)
      }
      return
    }
    case "run": {
      if (step.refType === "query") handlers.onRunQuery?.(step.statementId)
      else handlers.onRunMutation?.(step.statementId)
      return
    }
  }
}

export { extractToolResult, isElementNode, resolveStateField }
export type {
  ASTNode,
  ActionPlan,
  ElementNode,
  EvalContext,
  MutationNode,
  MutationResult,
  MutationStatementInfo,
  ParseResult,
  QueryManager,
  QueryStatementInfo,
  StateField,
  Store,
  StreamParser,
  ToolProvider,
}
