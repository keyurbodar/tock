import { definePlugin, defineRule } from "@oxlint/plugins"

/**
 * Tock's architecture as AST lint rules:
 * - Only ~/components/ui talks to @ui-sdk/* or renders raw HTML primitives / hand-built ARIA roles.
 * - No nested interactive controls, no trigger prop clobbering, no raw global key/pointer listeners.
 * - Solid 2 discipline: no prop destructuring, no onCleanup inside createEffect's 2nd callback,
 *   no unkeyed JSX-returning closures reading props.* invoked inside JSX.
 * - Apps carry no extra CSS imports.
 */

/**
 * Transitional allowlist for files being refactored on sibling branches (`twig-ui-shell`,
 * `twig-ui-composer-cards`, `twig-ui-streaming`, `twig-eng-effect-state`, `twig-eng-speed-storage`).
 * Coordinator: empty every array below to `[]` right after merging all branches so every rule
 * enforces at 100% strictness.
 */
export const TRANSITIONAL_ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  "no-raw-primitive": [
    "apps/web/src/chat/cards/question-dock.tsx",
    "apps/web/src/chat/composer.tsx",
    "apps/web/src/chat/diagram.tsx",
    "apps/web/src/chat/fold.tsx",
    "apps/web/src/chat/header.tsx",
    "apps/web/src/chat/lightbox.tsx",
    "apps/web/src/components/chat/ComposerAttachmentStrip.tsx",
    "apps/web/src/components/chat/ComposerStash.tsx",
    "apps/web/src/components/chat/MarkdownCodeBlock.tsx",
    "apps/web/src/components/chat/TimelineMinimap.tsx",
    "apps/web/src/components/chat/message.tsx",
    "apps/web/src/components/chat/scroll-pill.tsx",
    "apps/web/src/components/chat/timeline-work-log.tsx",
    "apps/web/src/components/chat/timeline.tsx",
    "apps/web/src/components/files/fileSurfaceChrome.tsx",
    "apps/web/src/openui/components-display.tsx",
    "apps/web/src/openui/components-interactive.tsx",
    "apps/web/src/shell/icon-picker.tsx",
    "apps/web/src/shell/panes.tsx",
    "apps/web/src/surface/chart.tsx",
    "apps/web/src/surface/nodes.tsx",
  ],
  "no-ui-sdk": [
    "apps/web/src/components/chat/followups.tsx",
    "apps/web/src/components/chat/message.tsx",
    "apps/web/src/components/chat/secret-field.tsx",
  ],
  "no-nested-interactive": [
    "apps/web/src/chat/cards/html-render-frame.tsx",
  ],
  "no-trigger-prop-clobber": [
    "apps/web/src/chat/files.tsx",
    "apps/web/src/chat/mention.tsx",
    "apps/web/src/components/chat/ComposerAttachmentStrip.tsx",
    "apps/web/src/components/chat/ComposerCommandMenu.tsx",
    "apps/web/src/components/ui/toast.tsx",
  ],
  "no-global-listener": [
    "apps/web/src/chat/cards/question-dock.tsx",
    "apps/web/src/chat/composer.tsx",
    "apps/web/src/chat/lightbox.tsx",
    "apps/web/src/components/chat/ComposerStash.tsx",
    "apps/web/src/lib/modality.ts",
  ],
  "no-props-destructure": [],
  "no-solid2-effect-oncleanup": [
    "apps/web/src/components/chat/ThinkingOrb.tsx",
  ],
  "no-jsx-children-closure": [
    "apps/web/src/chat/header.tsx",
    "apps/web/src/chat/mention.tsx",
    "apps/web/src/chat/message.tsx",
    "apps/web/src/components/chat/markdownRenderer.tsx",
    "apps/web/src/components/chat/message.tsx",
    "apps/web/src/surface/chart.tsx",
  ],
}

const normalizeFilename = (filename: string) => filename.replace(/\\/g, "/")

const isTransitionallyAllowed = (rule: string, filename: string): boolean => {
  const list = TRANSITIONAL_ALLOWLIST[rule]
  if (!list || list.length === 0) return false
  const normalized = normalizeFilename(filename)
  return list.some((rel) => normalized === rel || normalized.endsWith("/" + rel))
}

type AnyNode = {
  type: string
  [key: string]: unknown
}

const SKIP_KEYS = new Set(["parent", "loc", "range", "start", "end", "tokens", "comments"])

function walkAst(node: unknown, visit: (n: AnyNode) => boolean | void): void {
  if (!node || typeof node !== "object") return
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit)
    return
  }
  const ast = node as AnyNode
  if (typeof ast.type !== "string") return
  if (visit(ast) === false) return
  for (const [key, value] of Object.entries(ast)) {
    if (SKIP_KEYS.has(key) || !value || typeof value !== "object") continue
    walkAst(value, visit)
  }
}

function stringLiteralValue(node: unknown): string | null {
  if (!node || typeof node !== "object") return null
  const n = node as AnyNode
  if ((n.type === "Literal" || n.type === "StringLiteral") && typeof n.value === "string") return n.value
  if (n.type === "TemplateLiteral") {
    const expressions = n.expressions as unknown[] | undefined
    const quasis = n.quasis as { value?: { cooked?: string; raw?: string } }[] | undefined
    if ((!expressions || expressions.length === 0) && quasis && quasis.length === 1) {
      return quasis[0]?.value?.cooked ?? quasis[0]?.value?.raw ?? null
    }
  }
  return null
}

function collectStringValues(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out
  const n = node as AnyNode
  const direct = stringLiteralValue(n)
  if (direct !== null) {
    out.push(direct)
    return out
  }
  if (n.type === "JSXExpressionContainer") return collectStringValues(n.expression, out)
  if (n.type === "ParenthesizedExpression" || n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression" || n.type === "TSNonNullExpression") {
    return collectStringValues(n.expression, out)
  }
  if (n.type === "ConditionalExpression") {
    collectStringValues(n.consequent, out)
    collectStringValues(n.alternate, out)
    return out
  }
  if (n.type === "LogicalExpression") {
    collectStringValues(n.left, out)
    collectStringValues(n.right, out)
    return out
  }
  return out
}

function jsxTagName(nameNode: unknown): string | null {
  if (!nameNode || typeof nameNode !== "object") return null
  const n = nameNode as AnyNode
  if (n.type === "JSXIdentifier" && typeof n.name === "string") return n.name
  if (n.type === "JSXMemberExpression") {
    const obj = jsxTagName(n.object)
    const prop = jsxTagName(n.property)
    return obj && prop ? `${obj}.${prop}` : prop
  }
  return null
}

const PRIMITIVES: Record<string, string> = {
  button: "Button or IconButton",
  input: "Input",
  textarea: "Textarea",
  select: "Select",
  dialog: "Dialog",
}

const ROLES: Record<string, string> = {
  menu: "Menu",
  menuitem: "Menu",
  listbox: "Listbox or Select",
  option: "Listbox or Select",
  dialog: "Dialog",
  alertdialog: "AlertDialog",
  tooltip: "Tooltip",
  tablist: "Tabs or SegmentedControl",
  tab: "Tabs or SegmentedControl",
  switch: "Switch",
  checkbox: "Checkbox",
  radio: "Radio",
  radiogroup: "RadioGroup",
  slider: "Slider",
  toolbar: "Toolbar",
  progressbar: "Progress",
  combobox: "Combobox or Command",
  separator: "Separator",
  tree: "Tree",
  treeitem: "Tree",
}

const FORBIDDEN_ARIA: Record<string, string> = {
  "aria-expanded": "Hand-built disclosure: use Collapsible, Accordion, Menu or Popover from ~/components/ui.",
  "aria-pressed": "Hand-built toggle state (aria-pressed): use Toggle, Button, or SegmentedControl from ~/components/ui.",
  "aria-checked": "Hand-built checkable state (aria-checked): use Checkbox, Radio, or Switch from ~/components/ui.",
  "aria-selected": "Hand-built selection state (aria-selected): use Tabs, Listbox, Select, or Command from ~/components/ui.",
  "aria-activedescendant": "Hand-built roving focus (aria-activedescendant): use Command, Listbox, or Menu from ~/components/ui.",
}

const noRawPrimitive = defineRule({
  meta: { type: "problem", docs: { description: "Primitives come from ~/components/ui, built on ui-sdk." } },
  create(context) {
    if (isTransitionallyAllowed("no-raw-primitive", context.filename)) return {}
    return {
      JSXOpeningElement(node) {
        const tag = jsxTagName(node.name)
        if (!tag) return
        if (/^[a-z]/.test(tag)) {
          const fix = PRIMITIVES[tag]
          if (fix) context.report({ node, message: "Raw <" + tag + ">: use " + fix + " from ~/components/ui." })
        }
        for (const attribute of node.attributes) {
          if (attribute.type !== "JSXAttribute" || attribute.name.type !== "JSXIdentifier") continue
          const attrName = attribute.name.name
          if (attrName === "role" && attribute.value) {
            const roles = collectStringValues(attribute.value)
            for (const role of roles) {
              const roleFix = ROLES[role]
              if (roleFix) {
                context.report({
                  node: attribute,
                  message: 'role="' + role + '" is a hand-built primitive: use ' + roleFix + " from ~/components/ui.",
                })
              }
            }
          }
          const ariaFix = FORBIDDEN_ARIA[attrName]
          if (ariaFix) context.report({ node: attribute, message: ariaFix })
        }
      },
    }
  },
})

const noUiSdk = defineRule({
  meta: { type: "problem", docs: { description: "Only ~/components/ui talks to ui-sdk." } },
  create(context) {
    if (isTransitionallyAllowed("no-ui-sdk", context.filename)) return {}
    return {
      ImportDeclaration(node) {
        if (String(node.source.value).startsWith("@ui-sdk/")) {
          context.report({ node, message: "Import the component from ~/components/ui; only ~/components/ui imports ui-sdk." })
        }
      },
    }
  },
})

const noCssImport = defineRule({
  meta: { type: "problem", docs: { description: "Apps have no stylesheets of their own." } },
  create(context) {
    return {
      ImportDeclaration(node) {
        const source = String(node.source.value)
        if (
          source.endsWith(".css") &&
          !source.startsWith("@tock/") &&
          !source.startsWith("~/components/") &&
          !source.startsWith("@fontsource") &&
          source !== "./index.css"
        ) {
          context.report({
            node,
            message: "Apps carry no CSS of their own: style with Tailwind classes; the theme is ./index.css.",
          })
        }
      },
    }
  },
})

const INTERACTIVE_CONTAINERS = new Set(["DialogClose", "AlertDialogClose", "CollapsibleTrigger", "Pressable", "Button", "IconButton"])
const INTERACTIVE_CHILDREN = new Set(["Button", "IconButton", "Pressable", "Input", "Textarea", "Select", "button", "input", "textarea", "select"])

const noNestedInteractive = defineRule({
  meta: { type: "problem", docs: { description: "Forbid nested interactive controls inside triggers, buttons, and close controls." } },
  create(context) {
    if (isTransitionallyAllowed("no-nested-interactive", context.filename)) return {}
    const stack: { name: string; element: unknown }[] = []
    return {
      JSXOpeningElement(node) {
        const tag = jsxTagName(node.name)
        if (!tag) return
        const baseName = tag.includes(".") ? tag.slice(tag.lastIndexOf(".") + 1) : tag
        if (stack.length > 0 && INTERACTIVE_CHILDREN.has(baseName)) {
          const parent = stack[stack.length - 1]!
          context.report({
            node,
            message: `Nested interactive <${tag}> inside <${parent.name}> breaks keyboard/pointer semantics. Style <${parent.name}> directly or pass a render prop.`,
          })
        }
      },
      "JSXOpeningElement:exit"(node) {
        if (node.selfClosing) return
        const tag = jsxTagName(node.name)
        if (!tag) return
        const baseName = tag.includes(".") ? tag.slice(tag.lastIndexOf(".") + 1) : tag
        if (INTERACTIVE_CONTAINERS.has(baseName)) {
          stack.push({ name: tag, element: (node as unknown as AnyNode).parent ?? node })
        }
      },
      "JSXElement:exit"(node) {
        if (stack.length > 0 && stack[stack.length - 1]!.element === node) {
          stack.pop()
        }
      },
    }
  },
})

const CLOBBERED_TRIGGER_PROPS = new Set([
  "ref",
  "onPointerDown",
  "onPointerEnter",
  "onClick",
  "onKeyDown",
  "onpointerdown",
  "onpointerenter",
  "onclick",
  "onkeydown",
])

function triggerSpreadLabel(arg: unknown): string | null {
  if (!arg || typeof arg !== "object") return null
  const n = arg as AnyNode
  if (n.type === "Identifier" && typeof n.name === "string" && /trigger/i.test(n.name)) return n.name
  if (n.type === "MemberExpression") {
    const prop = n.property as AnyNode | undefined
    if (prop?.type === "Identifier" && typeof prop.name === "string" && /trigger/i.test(prop.name)) return prop.name
  }
  if (n.type === "CallExpression") return triggerSpreadLabel(n.callee)
  if (n.type === "TSAsExpression" || n.type === "TSSatisfiesExpression" || n.type === "ParenthesizedExpression") {
    return triggerSpreadLabel(n.expression)
  }
  return null
}

const noTriggerPropClobber = defineRule({
  meta: { type: "problem", docs: { description: "Forbid ref or event handlers placed after {...trigger} spreads." } },
  create(context) {
    if (isTransitionallyAllowed("no-trigger-prop-clobber", context.filename)) return {}
    return {
      JSXOpeningElement(node) {
        let seenTrigger: string | null = null
        for (const attr of node.attributes) {
          if (attr.type === "JSXSpreadAttribute") {
            const label = triggerSpreadLabel(attr.argument)
            if (label) seenTrigger = label
            continue
          }
          if (seenTrigger && attr.type === "JSXAttribute" && attr.name.type === "JSXIdentifier") {
            const propName = attr.name.name
            if (CLOBBERED_TRIGGER_PROPS.has(propName)) {
              context.report({
                node: attr,
                message: `Prop "${propName}" placed after {...${seenTrigger}} clobbers the trigger's handler/ref. Compose handlers or place "${propName}" before {...${seenTrigger}} / use mergeProps.`,
              })
            }
          }
        }
      },
    }
  },
})

const FORBIDDEN_GLOBAL_EVENTS = new Set(["keydown", "keyup", "pointerdown", "mousedown"])

function isAllowedGlobalListenerFile(filename: string): boolean {
  const normalized = normalizeFilename(filename)
  if (normalized.includes("/components/ui/") || normalized.startsWith("components/ui/")) return true
  if (normalized.endsWith("/chatScroller.ts") || normalized === "chatScroller.ts") return true
  if (normalized.endsWith("/resize.ts") || normalized === "resize.ts") return true
  return false
}

const noGlobalListener = defineRule({
  meta: { type: "problem", docs: { description: "Forbid raw window/document key and pointer addEventListener outside ui primitives, chatScroller, and resize." } },
  create(context) {
    if (isAllowedGlobalListenerFile(context.filename) || isTransitionallyAllowed("no-global-listener", context.filename)) return {}
    return {
      CallExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (callee.type !== "MemberExpression") return
        const obj = callee.object as AnyNode | undefined
        const prop = callee.property as AnyNode | undefined
        const objName = obj?.type === "Identifier" ? (obj.name as string) : null
        const propName =
          !callee.computed && prop?.type === "Identifier"
            ? (prop.name as string)
            : callee.computed
              ? stringLiteralValue(prop)
              : null
        if ((objName !== "window" && objName !== "document") || propName !== "addEventListener") return
        const eventName = stringLiteralValue(node.arguments[0])
        if (eventName && FORBIDDEN_GLOBAL_EVENTS.has(eventName)) {
          context.report({
            node,
            message: `Raw ${objName}.addEventListener("${eventName}") outside ~/components/ui, chatScroller.ts, or resize.ts. Use @tanstack/solid-hotkeys or ~/components/ui overlays.`,
          })
        }
      },
    }
  },
})

function hasJsx(node: unknown): boolean {
  let found = false
  walkAst(node, (n) => {
    if (n.type === "JSXElement" || n.type === "JSXFragment") {
      found = true
      return false
    }
  })
  return found
}

function unwrapParamPattern(param: unknown): AnyNode | null {
  if (!param || typeof param !== "object") return null
  const p = param as AnyNode
  if (p.type === "AssignmentPattern") return unwrapParamPattern(p.left)
  return p
}

function checkPropsDestructureFn(
  context: { report: (d: { node: never; message: string }) => void },
  fn: AnyNode,
  componentName: string,
) {
  const params = fn.params as unknown[] | undefined
  if (!params || params.length === 0) return
  const first = unwrapParamPattern(params[0])
  if (!first) return
  if (first.type === "ObjectPattern") {
    context.report({
      node: first as never,
      message: `Solid component "${componentName}" destructures its props parameter, breaking reactivity. Accept (props) and read props.* instead.`,
    })
    return
  }
  if (first.type === "Identifier" && typeof first.name === "string" && fn.body) {
    const propsName = first.name
    const body = fn.body as AnyNode
    const stmts = body.type === "BlockStatement" ? ((body.body as AnyNode[]) ?? []) : []
    for (const stmt of stmts) {
      if (stmt.type !== "VariableDeclaration") continue
      for (const decl of (stmt.declarations as AnyNode[]) ?? []) {
        const init = decl.init as AnyNode | undefined
        if (decl.id && (decl.id as AnyNode).type === "ObjectPattern" && init?.type === "Identifier" && init.name === propsName) {
          context.report({
            node: decl.id as never,
            message: `Solid component "${componentName}" destructures "${propsName}" in its body, breaking reactivity. Read ${propsName}.* inside JSX or reactive closures.`,
          })
        }
      }
    }
  }
}

const noPropsDestructure = defineRule({
  meta: { type: "problem", docs: { description: "Forbid prop destructuring in Solid components." } },
  create(context) {
    if (isTransitionallyAllowed("no-props-destructure", context.filename)) return {}
    return {
      FunctionDeclaration(node) {
        const name = node.id?.name
        if (name && /^[A-Z]/.test(name)) {
          checkPropsDestructureFn(context, node as unknown as AnyNode, name)
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier" || !/^[A-Z]/.test(node.id.name) || !node.init) return
        const init = node.init as unknown as AnyNode
        if (init.type === "ArrowFunctionExpression" || init.type === "FunctionExpression") {
          checkPropsDestructureFn(context, init, node.id.name)
        }
      },
      ExportDefaultDeclaration(node) {
        const decl = node.declaration as unknown as AnyNode
        if ((decl.type === "FunctionDeclaration" || decl.type === "ArrowFunctionExpression" || decl.type === "FunctionExpression") && hasJsx(decl.body)) {
          const id = decl.id as AnyNode | undefined
          if (!id || id.type !== "Identifier" || !/^[A-Z]/.test(id.name as string)) {
            checkPropsDestructureFn(context, decl, "default")
          }
        }
      },
    }
  },
})

function isCreateEffectCallee(callee: unknown): boolean {
  if (!callee || typeof callee !== "object") return false
  const c = callee as AnyNode
  if (c.type === "Identifier" && c.name === "createEffect") return true
  if (c.type === "MemberExpression" && !c.computed) {
    const prop = c.property as AnyNode | undefined
    if (prop?.type === "Identifier" && prop.name === "createEffect") return true
  }
  return false
}

const noSolid2EffectOnCleanup = defineRule({
  meta: { type: "problem", docs: { description: "Forbid onCleanup() inside the 2nd callback of Solid 2 createEffect(compute, effect)." } },
  create(context) {
    if (isTransitionallyAllowed("no-solid2-effect-oncleanup", context.filename)) return {}
    return {
      CallExpression(node) {
        if (!isCreateEffectCallee(node.callee) || node.arguments.length < 2) return
        const effectCallback = node.arguments[1] as unknown as AnyNode
        if (effectCallback.type !== "ArrowFunctionExpression" && effectCallback.type !== "FunctionExpression") return
        walkAst(effectCallback.body, (inner) => {
          if (inner.type === "CallExpression") {
            const callee = inner.callee as AnyNode | undefined
            if (callee?.type === "Identifier" && callee.name === "createRoot") return false
            if (callee?.type === "Identifier" && callee.name === "onCleanup") {
              context.report({
                node: inner as never,
                message: "Solid 2 createEffect(compute, effect) ignores onCleanup() inside the second callback and leaks resources. Return a cleanup function `return () => { ... }` instead.",
              })
            }
          }
        })
      },
    }
  },
})

function readsPropsMember(node: unknown, propsNames: ReadonlySet<string>): boolean {
  let found = false
  walkAst(node, (n) => {
    if (n.type === "MemberExpression") {
      const obj = n.object as AnyNode | undefined
      if (obj?.type === "Identifier" && typeof obj.name === "string" && propsNames.has(obj.name)) {
        found = true
        return false
      }
    }
  })
  return found
}

const noJsxChildrenClosure = defineRule({
  meta: { type: "problem", docs: { description: "Forbid unkeyed JSX-returning closures that read props.* invoked inside JSX." } },
  create(context) {
    if (isTransitionallyAllowed("no-jsx-children-closure", context.filename)) return {}
    const scopeStack: { propsNames: Set<string>; jsxClosures: Set<string> }[] = []

    const pushScope = (fn: AnyNode) => {
      const propsNames = new Set<string>(["props"])
      const params = fn.params as unknown[] | undefined
      if (params && params.length > 0) {
        const first = unwrapParamPattern(params[0])
        if (first?.type === "Identifier" && typeof first.name === "string") propsNames.add(first.name)
      }
      scopeStack.push({ propsNames, jsxClosures: new Set() })
    }
    const popScope = () => {
      scopeStack.pop()
    }

    const isTrackedJsxClosure = (name: string): boolean => {
      for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
        if (scopeStack[i]!.jsxClosures.has(name)) return true
      }
      return false
    }

    return {
      FunctionDeclaration: (node) => pushScope(node as unknown as AnyNode),
      "FunctionDeclaration:exit": popScope,
      FunctionExpression: (node) => pushScope(node as unknown as AnyNode),
      "FunctionExpression:exit": popScope,
      ArrowFunctionExpression: (node) => pushScope(node as unknown as AnyNode),
      "ArrowFunctionExpression:exit": popScope,
      VariableDeclarator(node) {
        if (scopeStack.length === 0) return
        if (node.id.type !== "Identifier" || !node.init) return
        const init = node.init as unknown as AnyNode
        if (init.type !== "ArrowFunctionExpression" && init.type !== "FunctionExpression") return
        const params = init.params as unknown[] | undefined
        if (params && params.length > 0) return
        const scope = scopeStack[scopeStack.length - 1]!
        if (hasJsx(init.body) && readsPropsMember(init.body, scope.propsNames)) {
          scope.jsxClosures.add(node.id.name)
        }
      },
      JSXExpressionContainer(node) {
        const expr = node.expression as unknown as AnyNode
        if (expr.type === "CallExpression" && (!expr.arguments || (expr.arguments as unknown[]).length === 0)) {
          const callee = expr.callee as AnyNode | undefined
          if (callee?.type === "Identifier" && typeof callee.name === "string" && isTrackedJsxClosure(callee.name)) {
            context.report({
              node: expr as never,
              message: `Invoking JSX-returning closure "${callee.name}()" inside JSX while reading props.* remounts the subtree on every update. Inline the JSX or pass reactive props directly to a child component.`,
            })
          }
        }
      },
    }
  },
})

export default definePlugin({
  meta: { name: "tock" },
  rules: {
    "no-raw-primitive": noRawPrimitive,
    "no-ui-sdk": noUiSdk,
    "no-css-import": noCssImport,
    "no-nested-interactive": noNestedInteractive,
    "no-trigger-prop-clobber": noTriggerPropClobber,
    "no-global-listener": noGlobalListener,
    "no-props-destructure": noPropsDestructure,
    "no-solid2-effect-oncleanup": noSolid2EffectOnCleanup,
    "no-jsx-children-closure": noJsxChildrenClosure,
  },
})
