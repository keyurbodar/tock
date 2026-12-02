import { definePlugin, defineRule } from "@oxlint/plugins"

/**
 * Tock's architecture as lint rules, t3code's layout: every primitive comes from ~/components/ui (built on ui-sdk), and
 * the only app stylesheet is ./index.css. Values and motion are t3code's Tailwind classes. Each message names the fix.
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

const noRawPrimitive = defineRule({
  meta: { type: "problem", docs: { description: "Primitives come from ~/components/ui, built on ui-sdk." } },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !/^[a-z]/.test(node.name.name)) return
        const fix = PRIMITIVES[node.name.name]
        if (fix) context.report({ node, message: "Raw <" + node.name.name + ">: use " + fix + " from ~/components/ui." })
        for (const attribute of node.attributes) {
          if (attribute.type !== "JSXAttribute" || attribute.name.type !== "JSXIdentifier") continue
          if (attribute.name.name === "role" && attribute.value?.type === "Literal" && ROLES[String(attribute.value.value)])
            context.report({ node: attribute, message: 'role="' + attribute.value.value + '" is a hand-built primitive: use ' + ROLES[String(attribute.value.value)] + " from ~/components/ui." })
          if (attribute.name.name === "aria-expanded") context.report({ node: attribute, message: "Hand-built disclosure: use Collapsible, Accordion, Menu or Popover from ~/components/ui." })
        }
      },
    }
  },
})

const noUiSdk = defineRule({
  meta: { type: "problem", docs: { description: "Only ~/components/ui talks to ui-sdk." } },
  create(context) {
    return {
      ImportDeclaration(node) {
        if (String(node.source.value).startsWith("@ui-sdk/")) context.report({ node, message: "Import the component from ~/components/ui; only ~/components/ui imports ui-sdk." })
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
    "no-css-import": noCssImport,
  },
})
