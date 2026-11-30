import { definePlugin, defineRule } from "@oxlint/plugins"

/**
 * Tock's architecture as lint rules. Apps compose packages: every primitive comes from @tock/ui (built on ui-sdk), every
 * value from @tock/tokens, every animation from @tock/motion. Each message names the fix.
 */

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
  slider: "Slider",
}
const VALUE = /(?:^|[^\w-])-?\d*\.?\d+(?:px|ms|rem|em|vh|vw|deg)\b|#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|color-mix)\(/i

const noRawPrimitive = defineRule({
  meta: { type: "problem", docs: { description: "Primitives come from @tock/ui, built on ui-sdk." } },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !/^[a-z]/.test(node.name.name)) return
        const fix = PRIMITIVES[node.name.name]
        if (fix) context.report({ node, message: "Raw <" + node.name.name + ">: use " + fix + " from @tock/ui." })
        for (const attribute of node.attributes) {
          if (attribute.type !== "JSXAttribute" || attribute.name.type !== "JSXIdentifier") continue
          if (attribute.name.name === "role" && attribute.value?.type === "Literal" && ROLES[String(attribute.value.value)])
            context.report({ node: attribute, message: 'role="' + attribute.value.value + '" is a hand-built primitive: use ' + ROLES[String(attribute.value.value)] + " from @tock/ui." })
          if (attribute.name.name === "aria-expanded") context.report({ node: attribute, message: "Hand-built disclosure: use Collapsible, Accordion, Menu or Popover from @tock/ui." })
        }
      },
    }
  },
})

const noUiSdk = defineRule({
  meta: { type: "problem", docs: { description: "Only @tock/ui talks to ui-sdk." } },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (String(node.source.value).startsWith("@ui-sdk/")) context.report({ node, message: "Import the component from @tock/ui; only @tock/ui imports ui-sdk." })
      },
    }
  },
})

const noAnimate = defineRule({
  meta: { type: "problem", docs: { description: "Only @tock/motion animates." } },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type === "MemberExpression" && callee.property.type === "Identifier" && (callee.property.name === "animate" || callee.property.name === "getAnimations"))
          context.report({ node, message: "Animations live in @tock/motion: use a preset from it." })
      },
    }
  },
})

const noValues = defineRule({
  meta: { type: "problem", docs: { description: "Values come from @tock/tokens." } },
  create(context) {
    const check = (node: { type: string }, text: string) => {
      // Tailwind arbitrary values in class strings are how t3code writes one-off values: they stay in the class.
      if (VALUE.test(text.replace(/\[[^\]]*\]/g, ""))) context.report({ node: node as never, message: "Literal design value " + JSON.stringify(text.slice(0, 40)) + ": use a token (a Tailwind class from @tock/tokens, or a @tock/ui component)." })
    }
    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value)
      },
      TemplateElement(node) {
        check(node, node.value.raw)
      },
      MemberExpression(node) {
        // Limits (list sizes, byte caps, chars) and stream pacing are behaviour, not design: apps may read those.
        if (node.object.type !== "Identifier" || node.object.name !== "tokens" || node.property.type !== "Identifier") return
        if (node.property.name === "limit") return
        if (node.property.name === "motion" && node.parent?.type === "MemberExpression" && node.parent.property.type === "Identifier" && node.parent.property.name === "stream") return
        context.report({ node, message: "Apps never compute from design tokens: let a @tock/ui component or a Tailwind class carry the value (behaviour numbers live in @tock/tokens/cds behavior)." })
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
        // The entry imports the one theme stylesheet, apps/web/src/index.css, as t3code main.tsx does.
        if (source.endsWith(".css") && !source.startsWith("@tock/") && !source.startsWith("~/components/") && !source.startsWith("@fontsource") && source !== "./index.css") context.report({ node, message: "Apps carry no CSS of their own: style with Tailwind classes, as t3code does; the theme is ./index.css." })
      },
    }
  },
})

export default definePlugin({
  meta: { name: "tock" },
  rules: {
    "no-raw-primitive": noRawPrimitive,
    "no-ui-sdk": noUiSdk,
    "no-animate": noAnimate,
    "no-values": noValues,
    "no-css-import": noCssImport,
  },
})
