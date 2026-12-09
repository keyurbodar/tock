import { afterAll, beforeAll, describe, expect, it } from "bun:test"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import {
  checkBlurAnimationFillMode,
  checkClientArchitecture,
  checkDeadBaseUiAttrs,
  checkFixturesBoundary,
  checkOverlayZIndex,
  checkRetiredVocabulary,
  checkScrollbarGuard,
  checkStreamingAndEffectGuards,
  checkUndefinedCssVars,
  checkWebArchitecture,
  collectDefinedCssVars,
} from "./check"

type OxlintDiagnostic = {
  code: string
  message: string
  filename: string
}

const repoRoot = join(import.meta.dir, "../..")
const oxlintBin = join(repoRoot, "node_modules/.bin/oxlint")
const pluginPath = join(import.meta.dir, "index.ts")

describe("AST lint rules (packages/lint/index.ts)", () => {
  let workDir = ""
  const diagnosticsByFile = new Map<string, OxlintDiagnostic[]>()

  const writeFixture = (relPath: string, code: string) => {
    const full = join(workDir, relPath)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, code, "utf8")
  }

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "kiko-lint-test-"))
    const configPath = join(workDir, ".oxlintrc.json")
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          jsPlugins: [pluginPath],
          rules: {
            "no-unused-vars": "off",
            "no-undef": "off",
            "no-unassigned-vars": "off",
            "no-unused-expressions": "off",
          },
          overrides: [
            {
              files: ["**/*.{ts,tsx}"],
              rules: {
                "kiko/no-raw-primitive": "error",
                "kiko/no-ui-sdk": "error",
                "kiko/no-css-import": "error",
                "kiko/no-nested-interactive": "error",
                "kiko/no-trigger-prop-clobber": "error",
                "kiko/no-global-listener": "error",
                "kiko/no-props-destructure": "error",
                "kiko/no-solid2-effect-oncleanup": "error",
                "kiko/no-jsx-children-closure": "error",
              },
            },
            {
              files: ["apps/web-react/src/components/ui/**/*.{ts,tsx}"],
              rules: {
                "kiko/no-raw-primitive": "off",
                "kiko/no-ui-sdk": "off",
                "kiko/no-global-listener": "off",
              },
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    )

    // 1. no-raw-primitive + no-ui-sdk (including components/chat/** closure)
    writeFixture(
      "apps/web-react/src/components/chat/bad-primitives.tsx",
      `
      import { Button as SdkButton } from "@ui-sdk/solid/button"
      export function BadPrimitives(props: { multi: boolean; active: boolean }) {
        return (
          <div role="radiogroup">
            <button type="button">Raw</button>
            <Pressable role="radio" aria-checked="true">A</Pressable>
            <Pressable role={props.multi ? "checkbox" : "radio"} aria-pressed="true">B</Pressable>
            <div role="toolbar" aria-selected="false" aria-activedescendant="item-1" />
            <div role="progressbar" />
            <div role="combobox" />
            <div role="separator" />
            <div role="tree"><div role="treeitem" /></div>
          </div>
        )
      }
      `,
    )
    writeFixture(
      "apps/web-react/src/components/chat/clean-primitives.tsx",
      `
      import { Button } from "~/components/ui/button"
      export function CleanPrimitives(props: { label: string }) {
        return (
          <section role="region" aria-label={props.label}>
            <Button>{props.label}</Button>
          </section>
        )
      }
      `,
    )
    writeFixture(
      "apps/web-react/src/components/ui/allowed-ui.tsx",
      `
      import { Button as SdkButton } from "@ui-sdk/solid/button"
      export function AllowedUi(props: { active: boolean }) {
        window.addEventListener("keydown", () => {})
        return <button role="radio" aria-checked={props.active ? "true" : "false"}><SdkButton /></button>
      }
      `,
    )

    // 2. no-nested-interactive
    writeFixture(
      "apps/web-react/src/chat/bad-nested.tsx",
      `
      export function BadNested() {
        return (
          <div>
            <DialogClose><Button>Close</Button></DialogClose>
            <AlertDialogClose><span><Pressable>Cancel</Pressable></span></AlertDialogClose>
            <CollapsibleTrigger><Input /></CollapsibleTrigger>
            <Button><Pressable>Inner</Pressable></Button>
          </div>
        )
      }
      `,
    )
    writeFixture(
      "apps/web-react/src/chat/clean-nested.tsx",
      `
      export function CleanNested() {
        return (
          <div>
            <DialogClose class="btn">Close</DialogClose>
            <AlertDialogClose>Cancel</AlertDialogClose>
            <CollapsibleTrigger><span>Toggle</span></CollapsibleTrigger>
            <Button><span>Submit</span></Button>
          </div>
        )
      }
      `,
    )

    // 3. no-trigger-prop-clobber
    writeFixture(
      "apps/web-react/src/chat/bad-trigger.tsx",
      `
      export function BadTrigger(props: { trigger: Record<string, unknown> }) {
        return (
          <div>
            <Button {...props.trigger} onClick={() => {}} />
            <span {...props.trigger} ref={() => {}} />
            <Button {...props.trigger} onPointerDown={() => {}} onPointerEnter={() => {}} onKeyDown={() => {}} />
          </div>
        )
      }
      `,
    )
    writeFixture(
      "apps/web-react/src/chat/clean-trigger.tsx",
      `
      export function CleanTrigger(props: { trigger: Record<string, unknown> }) {
        return (
          <div>
            <Button onClick={() => {}} {...props.trigger} class="extra" aria-label="Open" />
            <span ref={() => {}} {...props.trigger} />
          </div>
        )
      }
      `,
    )

    // 4. no-global-listener
    writeFixture(
      "apps/web-react/src/chat/bad-listener.ts",
      `
      window.addEventListener("keydown", () => {})
      window.addEventListener("keyup", () => {})
      document.addEventListener("pointerdown", () => {})
      document.addEventListener("mousedown", () => {})
      `,
    )
    writeFixture(
      "apps/web-react/src/chat/chatScroller.ts",
      `
      window.addEventListener("keydown", () => {})
      document.addEventListener("pointerdown", () => {})
      `,
    )
    writeFixture(
      "apps/web-react/src/shell/resize.ts",
      `
      window.addEventListener("pointerdown", () => {})
      `,
    )
    writeFixture(
      "apps/web-react/src/chat/clean-listener.ts",
      `
      window.addEventListener("resize", () => {})
      document.addEventListener("visibilitychange", () => {})
      `,
    )

    // 5. no-props-destructure
    writeFixture(
      "apps/web-react/src/chat/bad-destructure.tsx",
      `
      export function BadParam({ title }: { title: string }) {
        return <div>{title}</div>
      }
      export const BadArrow = ({ count }: { count: number }) => <span>{count}</span>
      export function BadBody(props: { label: string }) {
        const { label } = props
        return <div>{label}</div>
      }
      `,
    )
    writeFixture(
      "apps/web-react/src/chat/clean-destructure.tsx",
      `
      export function helperOptions({ top, bottom }: { top: boolean; bottom: boolean }) {
        return top && bottom
      }
      export function CleanComponent(props: { title: string }) {
        return <div>{props.title}</div>
      }
      `,
    )

    // 6. no-solid2-effect-oncleanup
    writeFixture(
      "apps/web-react/src/components/chat/bad-effect.ts",
      `
      import { createEffect, onCleanup } from "solid-js"
      export function BadOrb(get: () => number) {
        createEffect(
          () => get(),
          (val) => {
            void val
            onCleanup(() => {})
          },
        )
      }
      `,
    )
    writeFixture(
      "apps/web-react/src/components/chat/clean-effect.ts",
      `
      import { createEffect, onCleanup } from "solid-js"
      export function CleanOrb(get: () => number) {
        onCleanup(() => {})
        createEffect(
          () => get(),
          (val) => {
            void val
            return () => {}
          },
        )
      }
      `,
    )

    // 7. no-jsx-children-closure
    writeFixture(
      "apps/web-react/src/components/chat/bad-closure.tsx",
      `
      export function HastElement(props: { node: { children: string[] } }) {
        const children = () => (props.node.children.length > 0 ? <span>{props.node.children}</span> : undefined)
        return <div>{children()}</div>
      }
      `,
    )
    writeFixture(
      "apps/web-react/src/components/chat/clean-closure.tsx",
      `
      export function CleanElement(props: { node: { children: string[] } }) {
        const hasChildren = () => props.node.children.length > 0
        return <div>{hasChildren() ? <span>{props.node.children}</span> : undefined}</div>
      }
      `,
    )

    const proc = Bun.spawnSync([oxlintBin, "-c", configPath, "--format=json", join(workDir, "apps")], {
      cwd: workDir,
      stdout: "pipe",
      stderr: "pipe",
    })
    const stdout = proc.stdout.toString("utf8").trim()
    const parsed = JSON.parse(stdout) as { diagnostics?: OxlintDiagnostic[] }
    for (const diag of parsed.diagnostics ?? []) {
      const normalized = diag.filename.replace(/\\/g, "/")
      const rel = normalized.startsWith(workDir) ? normalized.slice(workDir.length + 1) : normalized
      const list = diagnosticsByFile.get(rel) ?? []
      list.push(diag)
      diagnosticsByFile.set(rel, list)
    }
  })

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true })
  })

  const codesFor = (relPath: string) => (diagnosticsByFile.get(relPath) ?? []).map((d) => d.code)
  const messagesFor = (relPath: string) => (diagnosticsByFile.get(relPath) ?? []).map((d) => d.message)

  it("enforces no-raw-primitive and no-ui-sdk inside components/chat/** while allowing components/ui/**", () => {
    const msgs = messagesFor("apps/web-react/src/components/chat/bad-primitives.tsx")
    const codes = codesFor("apps/web-react/src/components/chat/bad-primitives.tsx")
    expect(codes).toContain("kiko(no-ui-sdk)")
    expect(codes).toContain("kiko(no-raw-primitive)")
    expect(msgs.some((m) => m.includes("Raw <button>"))).toBe(true)
    expect(msgs.some((m) => m.includes('role="radio"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="checkbox"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="radiogroup"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="toolbar"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="progressbar"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="combobox"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="separator"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="tree"'))).toBe(true)
    expect(msgs.some((m) => m.includes('role="treeitem"'))).toBe(true)
    expect(msgs.some((m) => m.includes("aria-checked"))).toBe(true)
    expect(msgs.some((m) => m.includes("aria-pressed"))).toBe(true)
    expect(msgs.some((m) => m.includes("aria-selected"))).toBe(true)
    expect(msgs.some((m) => m.includes("aria-activedescendant"))).toBe(true)

    expect(codesFor("apps/web-react/src/components/chat/clean-primitives.tsx")).toEqual([])
    expect(codesFor("apps/web-react/src/components/ui/allowed-ui.tsx")).toEqual([])
  })

  it("catches nested interactive controls in kiko/no-nested-interactive", () => {
    const codes = codesFor("apps/web-react/src/chat/bad-nested.tsx")
    expect(codes.filter((c) => c === "kiko(no-nested-interactive)").length).toBe(4)
    expect(codesFor("apps/web-react/src/chat/clean-nested.tsx")).toEqual([])
  })

  it("catches ref and event handlers after {...trigger} in kiko/no-trigger-prop-clobber", () => {
    const codes = codesFor("apps/web-react/src/chat/bad-trigger.tsx")
    expect(codes.filter((c) => c === "kiko(no-trigger-prop-clobber)").length).toBe(5)
    expect(codesFor("apps/web-react/src/chat/clean-trigger.tsx")).toEqual([])
  })

  it("catches raw window/document key & pointer listeners while allowing chatScroller.ts and resize.ts", () => {
    const codes = codesFor("apps/web-react/src/chat/bad-listener.ts")
    expect(codes.filter((c) => c === "kiko(no-global-listener)").length).toBe(4)
    expect(codesFor("apps/web-react/src/chat/chatScroller.ts")).toEqual([])
    expect(codesFor("apps/web-react/src/shell/resize.ts")).toEqual([])
    expect(codesFor("apps/web-react/src/chat/clean-listener.ts")).toEqual([])
  })

  it("catches Solid component prop destructuring (parameter and body) without flagging plain helpers", () => {
    const codes = codesFor("apps/web-react/src/chat/bad-destructure.tsx")
    expect(codes.filter((c) => c === "kiko(no-props-destructure)").length).toBe(3)
    expect(codesFor("apps/web-react/src/chat/clean-destructure.tsx")).toEqual([])
  })

  it("catches onCleanup inside Solid 2 createEffect(compute, effect) 2nd callback", () => {
    const codes = codesFor("apps/web-react/src/components/chat/bad-effect.ts")
    expect(codes).toEqual(["kiko(no-solid2-effect-oncleanup)"])
    expect(codesFor("apps/web-react/src/components/chat/clean-effect.ts")).toEqual([])
  })

  it("catches unkeyed JSX-returning closures reading props.* invoked inside JSX", () => {
    const codes = codesFor("apps/web-react/src/components/chat/bad-closure.tsx")
    expect(codes).toEqual(["kiko(no-jsx-children-closure)"])
    expect(codesFor("apps/web-react/src/components/chat/clean-closure.tsx")).toEqual([])
  })
})

describe("Structural invariants (packages/lint/check.ts)", () => {
  it("catches undefined CSS custom properties (--color-scrollbarBg, --z-dialog, --card, --foreground)", () => {
    const tokens = ":root { --cds-text-primary: #fff; --cds-z-modal: 40; }"
    const index = ":root { --scrollbar-size: 6px; }"
    const defined = collectDefinedCssVars(tokens, index)
    const bad = new Map([
      [
        "apps/web-react/src/bad.tsx",
        `const cls = "bg-[var(--color-scrollbarBg)] z-[var(--z-dialog)] bg-[var(--card)] text-[var(--foreground)]"`,
      ],
    ])
    const errors = checkUndefinedCssVars(bad, defined)
    expect(errors.length).toBe(4)
    expect(errors.some((e) => e.includes("--color-scrollbarBg"))).toBe(true)
    expect(errors.some((e) => e.includes("--z-dialog"))).toBe(true)
    expect(errors.some((e) => e.includes("--card"))).toBe(true)
    expect(errors.some((e) => e.includes("--foreground"))).toBe(true)

    const clean = new Map([
      ["apps/web-react/src/clean.tsx", `const cls = "text-[var(--cds-text-primary)] z-[var(--cds-z-modal)] w-[var(--scrollbar-size)]"`],
    ])
    expect(checkUndefinedCssVars(clean, defined)).toEqual([])
  })

  it("catches dead Base UI attributes and custom properties", () => {
    const bad = new Map([
      [
        "apps/web-react/src/components/ui/bad.tsx",
        `const a = "data-has-overflow-x:p-1 data-has-overflow-y:p-2 data-popup-open:opacity-100 data-nested-dialog-open:scale-95 [--nested-dialogs] var(--popup-width) var(--popup-height)"\nconst b = '<div data-slot="menu-popup" />'`,
      ],
    ])
    const errors = checkDeadBaseUiAttrs(bad)
    expect(errors.length).toBeGreaterThanOrEqual(6)

    const clean = new Map([
      ["apps/web-react/src/components/ui/clean.tsx", `const a = 'data-open:opacity-100 data-slot="menu-content"'`],
    ])
    expect(checkDeadBaseUiAttrs(clean)).toEqual([])
  })

  it("enforces scrollbar guard: forbids unconditional scrollbar-width: thin and scrollbar-width: none outside scroll-area.tsx", () => {
    const bad = new Map([
      ["apps/web-react/src/index.css", `.box { scrollbar-width: thin; }`],
      ["apps/web-react/src/chat/foo.tsx", `<div class="[scrollbar-width:thin] [scrollbar-width:none]" />`],
    ])
    const errors = checkScrollbarGuard(bad)
    expect(errors.length).toBe(3)

    const clean = new Map([
      [
        "apps/web-react/src/index.css",
        `@supports not selector(::-webkit-scrollbar) {\n  .box { scrollbar-width: thin; }\n}`,
      ],
      ["apps/web-react/src/components/ui/scroll-area.tsx", `const hidden = "[scrollbar-width:none]"`],
    ])
    expect(checkScrollbarGuard(clean)).toEqual([])
  })

  it("forbids animation-fill-mode: both|forwards on blur keyframes", () => {
    const bad = new Map([
      [
        "apps/web-react/src/index.css",
        `@keyframes tk-word-in { from { opacity: 0; filter: blur(2px); } to { opacity: 1; filter: blur(0); } }\n.tk-wd { animation: tk-word-in var(--cds-dur-sheet) var(--cds-ease-out) both; }\n.tk-other { animation-name: tk-word-in; animation-fill-mode: forwards; }`,
      ],
    ])
    const errors = checkBlurAnimationFillMode(bad)
    expect(errors.length).toBe(2)

    const clean = new Map([
      [
        "apps/web-react/src/index.css",
        `@keyframes tk-word-in { from { opacity: 0; filter: blur(2px); } to { opacity: 1; filter: blur(0); } }\n.tk-wd { animation: tk-word-in var(--cds-dur-sheet) var(--cds-ease-out) backwards; }`,
      ],
    ])
    expect(checkBlurAnimationFillMode(clean)).toEqual([])
  })

  it("enforces streaming, Effect barrel, Promise.race/setTimeout, live:null, and ternary smooth-scroll guards", () => {
    const bad = new Map([
      [
        "apps/web-react/src/lib/rpc.ts",
        `import { Effect } from "effect"\nimport { RpcClient } from "effect/rpc"\nimport { Socket } from "effect/socket"\nawait Promise.race([a, new Promise((r) => setTimeout(r, 100))])`,
      ],
      [
        "apps/web-react/src/state/app.ts",
        `chats.set(id, { ...cur, live: null })\nconst p = new Promise((resolve) => setTimeout(resolve, 50))`,
      ],
      [
        "apps/web-react/src/chat/chatScroller.ts",
        `el.scrollBy({ top: delta, behavior: reduced ? "auto" : "smooth" })`,
      ],
    ])
    const errors = checkStreamingAndEffectGuards(bad)
    expect(errors.some((e) => e.includes("barrel import"))).toBe(true)
    expect(errors.some((e) => e.includes("Promise.race"))).toBe(true)
    expect(errors.some((e) => e.includes("new Promise(...setTimeout...)"))).toBe(true)
    expect(errors.some((e) => e.includes("live: null"))).toBe(true)
    expect(errors.some((e) => e.includes('behavior: "smooth"'))).toBe(true)

    const clean = new Map([
      ["apps/web-react/src/lib/rpc.ts", `import * as Effect from "effect/Effect"\nimport * as Schedule from "effect/Schedule"`],
      ["apps/web-react/src/chat/chatScroller.ts", `el.scrollBy({ top: delta, behavior: "instant" })`],
    ])
    expect(checkStreamingAndEffectGuards(clean)).toEqual([])
  })

  it("enforces overlay z-index, fixtures boundary, and retired vocabulary rules", () => {
    const badZ = new Map([
      ["apps/web-react/src/chat/menu.tsx", `<div class="fixed z-40" />\n<div class="fixed z-50" />\n<div class="fixed z-[120]" />`],
    ])
    expect(checkOverlayZIndex(badZ).length).toBe(3)
    expect(checkOverlayZIndex(new Map([["apps/web-react/src/components/ui/dialog.tsx", `<div class="fixed z-50" />`]]))).toEqual([])

    const badFixtures = new Map([["apps/web-react/src/shell/panes.tsx", `import { x } from "../fixtures/workspace"`]])
    expect(checkFixturesBoundary(badFixtures).length).toBe(1)
    expect(checkFixturesBoundary(new Map([["apps/web-react/src/workspace/boot.ts", `import { x } from "../fixtures/workspace"`]]))).toEqual([])
    expect(checkFixturesBoundary(new Map([["apps/web-react/src/fixtures/chat.ts", `import { x } from "./data"`]]))).toEqual([])

    const badVocab = new Map([
      ["apps/web-react/src/shell/sidebar.tsx", `const pinned = true; const snoozed = false; const archived = true; const minimap = 1; const peek = 2; const settled = 3; const notification = 4;`],
    ])
    expect(checkRetiredVocabulary(badVocab).length).toBe(7)
    const cleanVocab = new Map([
      ["apps/web-react/src/chat/foo.tsx", `import { onSettled } from "solid-js"\nonSettled(() => {})`],
      ["apps/web-react/src/components/ui/toast.tsx", `const label = "Dismiss notification"`],
    ])
    expect(checkRetiredVocabulary(cleanVocab)).toEqual([])
  })

  it("enforces 6-tier web architecture DAG and 0-cycle check", () => {
    const badTier = new Map([
      ["apps/web-react/src/lib/ack.ts", `import { announce } from "../shell/announce"`],
      ["apps/web-react/src/shell/announce.ts", `export const announce = () => {}`],
    ])
    expect(checkWebArchitecture(badTier).some((e) => e.includes("web tier-0 module must not import tier-5"))).toBe(true)

    const badCycle = new Map([
      ["apps/web-react/src/shell/a.ts", `import { b } from "./b"\nexport const a = () => b()`],
      ["apps/web-react/src/shell/b.ts", `import { a } from "./a"\nexport const b = () => a()`],
    ])
    expect(checkWebArchitecture(badCycle).some((e) => e.includes("web import cycle:"))).toBe(true)

    const clean = new Map([
      ["apps/web-react/src/lib/announce.ts", `export const announce = () => {}`],
      ["apps/web-react/src/components/ui/button.tsx", `import { announce } from "~/lib/announce"\nexport const Button = () => announce()`],
      ["apps/web-react/src/shell/sidebar.tsx", `import { Button } from "~/components/ui/button"\nexport const Sidebar = () => Button()`],
    ])
    expect(checkWebArchitecture(clean)).toEqual([])
  })

  it("enforces 4-tier client architecture DAG, 0 cycles, and dead-file reachability", () => {
    const badClient = new Map([
      ["packages/client/src/contracts/a.ts", `import { x } from "../state/b"`],
      ["packages/client/src/state/b.ts", `export const x = 1`],
      ["packages/client/src/dead.ts", `export const unused = true`],
    ])
    const consumers = new Map([["apps/web-react/src/app.tsx", `import "@kiko/client/contracts/a"`]])
    const errors = checkClientArchitecture(badClient, consumers)
    expect(errors.some((e) => e.includes("client tier-0 module must not import tier-2"))).toBe(true)
    expect(errors.some((e) => e.includes("packages/client/src/dead.ts: dead client file"))).toBe(true)

    const cyclicClient = new Map([
      ["packages/client/src/shared/a.ts", `import { b } from "./b"\nexport const a = () => b()`],
      ["packages/client/src/shared/b.ts", `import { a } from "./a"\nexport const b = () => a()`],
    ])
    expect(
      checkClientArchitecture(cyclicClient, new Map([["apps/web-react/src/app.tsx", `import "@kiko/client/shared/a"`]])).some((e) =>
        e.includes("client import cycle:"),
      ),
    ).toBe(true)

    const cleanClient = new Map([
      ["packages/client/src/contracts/a.ts", `export type A = string`],
      ["packages/client/src/lib/decode.ts", `const w = new Worker(new URL("./decode.worker.ts", import.meta.url))`],
      ["packages/client/src/lib/decode.worker.ts", `export const worker = true`],
      ["packages/client/src/timeline/t.ts", `import type { A } from "../contracts/a"\nimport "../lib/decode"\nexport const t: A = "ok"`],
    ])
    const cleanConsumers = new Map([["apps/web-react/src/app.tsx", `import "@kiko/client/timeline/t"`]])
    expect(checkClientArchitecture(cleanClient, cleanConsumers)).toEqual([])
  })
})
