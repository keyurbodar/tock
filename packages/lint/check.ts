/**
 * The structural checks oxlint can't express. Run by `bun run lint` / `bun run check`.
 * - apps/web carries two stylesheets: tokens.css (the three token layers, the only place a colour, duration or easing is
 *   written) and index.css (rules on those tokens); components are Tailwind classes on the same tokens.
 * - one ui-sdk version across every workspace that depends on it.
 * - no onCleanup inside a ref callback or an onSettled callback.
 * - every var(--*) custom property resolves to tokens.css, index.css, inline definitions, or the runtime allowlist.
 * - no dead Base UI data attributes or custom properties.
 * - scrollbar discipline (no unconditional scrollbar-width: thin; no scrollbar-width: none outside scroll-area.tsx).
 * - streaming, Effect barrel, Promise.race/setTimeout, live:null, and smooth-scroll invariants.
 * - overlay z-index, fixtures boundary, and retired vocabulary invariants.
 * - 6-tier server DAG, 6-tier web DAG, 4-tier client DAG (all zero cycles), and packages/client dead-file reachability.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, normalize } from "node:path"

/**
 * Transitional allowlist for files currently being fixed on sibling branches (`twig-ui-shell`,
 * `twig-ui-composer-cards`, `twig-ui-streaming`, `twig-eng-effect-state`, `twig-eng-speed-storage`).
 * Coordinator: empty every array below to `[]` right after merging all branches so every invariant
 * enforces at 100% strictness.
 */
export const TRANSITIONAL_ALLOWLIST = {
  undefinedCssVars: [
    "apps/web/src/components/ui/dialog-styles.ts",
    "apps/web/src/components/ui/popover.tsx",
    "apps/web/src/index.css",
  ] as readonly string[],
  deadBaseUiAttrs: [
    "apps/web/src/components/chat/composer-banner.tsx",
    "apps/web/src/components/chat/context-chip.tsx",
    "apps/web/src/components/ui/alert-dialog.tsx",
    "apps/web/src/components/ui/dialog-styles.ts",
    "apps/web/src/components/ui/menu.tsx",
    "apps/web/src/components/ui/popover.tsx",
    "apps/web/src/components/ui/scroll-area.tsx",
    "apps/web/src/components/ui/tooltip.tsx",
    "apps/web/src/index.css",
    "apps/web/src/shell/sidebar.tsx",
  ] as readonly string[],
  scrollbarGuard: [
    "apps/web/src/chat/composer.tsx",
    "apps/web/src/components/chat/ComposerStash.tsx",
    "apps/web/src/components/chat/timeline-work-log.tsx",
    "apps/web/src/components/chat/timeline.tsx",
    "apps/web/src/index.css",
    "apps/web/src/openui/components-display.tsx",
    "apps/web/src/shell/panes.tsx",
  ] as readonly string[],
  blurFillMode: [
    "apps/web/src/index.css",
    "apps/web/src/tokens.css",
  ] as readonly string[],
  promiseTimeout: [
    "apps/web/src/lib/rpc.ts",
  ] as readonly string[],
  liveNull: [
    "apps/web/src/state/app.ts",
  ] as readonly string[],
  effectBarrel: [
    "apps/web/src/lib/rpc.ts",
  ] as readonly string[],
  smoothScroll: [
    "apps/web/src/chat/chatScroller.ts",
  ] as readonly string[],
  overlayZIndex: [
    "apps/web/src/app.tsx",
    "apps/web/src/chat/lightbox.tsx",
    "apps/web/src/components/chat/ComposerCommandMenuLayer.tsx",
    "apps/web/src/components/chat/TimelineMinimap.tsx",
  ] as readonly string[],
  fixturesBoundary: [
    "apps/web/src/chat/file-card.tsx",
    "apps/web/src/lib/rpc.ts",
    "apps/web/src/main.tsx",
    "apps/web/src/shell/palette.tsx",
    "apps/web/src/shell/panes.tsx",
    "apps/web/src/state/workspace.ts",
  ] as readonly string[],
  retiredVocabulary: [
    "apps/web/src/chat/composer.tsx",
    "apps/web/src/chat/followups.tsx",
    "apps/web/src/chat/lightbox.tsx",
    "apps/web/src/chat/preview-kind.ts",
    "apps/web/src/chat/preview-read.ts",
    "apps/web/src/chat/previews.tsx",
    "apps/web/src/chat/reply.tsx",
    "apps/web/src/chat/transcript.tsx",
    "apps/web/src/components/chat/ChatMarkdownBody.tsx",
    "apps/web/src/components/chat/TimelineMinimap.tsx",
    "apps/web/src/fixtures/connection.ts",
    "apps/web/src/fixtures/data.ts",
    "apps/web/src/lib/behavior.ts",
    "apps/web/src/lib/limits.ts",
    "apps/web/src/shell/hotkeys.ts",
    "apps/web/src/shell/shortcuts.tsx",
    "apps/web/src/state/app.ts",
  ] as readonly string[],
  webArchitecture: [
    "apps/web/src/chat/composer.tsx -> apps/web/src/shell/announce.ts",
    "apps/web/src/chat/composer.tsx -> apps/web/src/shell/hotkeys.ts",
    "apps/web/src/chat/composer.tsx -> apps/web/src/shell/shortcuts.tsx",
    "apps/web/src/chat/done-item.tsx -> apps/web/src/shell/announce.ts",
    "apps/web/src/chat/header.tsx -> apps/web/src/shell/narrow.ts",
    "apps/web/src/chat/header.tsx -> apps/web/src/shell/sidebar.tsx",
    "apps/web/src/chat/header.tsx -> apps/web/src/shell/thread-menu.tsx",
    "apps/web/src/chat/thread.tsx -> apps/web/src/shell/boundary.tsx",
    "apps/web/src/chat/thread.tsx -> apps/web/src/shell/resize.ts",
    "apps/web/src/components/chat/ChatMarkdownBody.tsx -> apps/web/src/chat/attachments.ts",
    "apps/web/src/components/chat/ChatMarkdownBody.tsx -> apps/web/src/chat/diagram.tsx",
    "apps/web/src/components/chat/ChatMarkdownBody.tsx -> apps/web/src/chat/files.tsx",
    "apps/web/src/components/chat/ChatMarkdownBody.tsx -> apps/web/src/chat/lightbox-state.ts",
    "apps/web/src/components/chat/ChatMarkdownBody.tsx -> apps/web/src/chat/link.tsx",
    "apps/web/src/components/chat/ChatMarkdownBody.tsx -> apps/web/src/chat/mention.tsx",
    "apps/web/src/components/chat/ComposerAttachmentStrip.tsx -> apps/web/src/chat/ExpandedImagePreview.ts",
    "apps/web/src/components/chat/ComposerAttachmentStrip.tsx -> apps/web/src/chat/attachments.ts",
    "apps/web/src/components/chat/ComposerCommandMenu.tsx -> apps/web/src/chat/mention.tsx",
    "apps/web/src/components/chat/MarkdownCodeBlock.tsx -> apps/web/src/chat/code.tsx",
    "apps/web/src/components/chat/MarkdownCodeBlock.tsx -> apps/web/src/shell/narrow.ts",
    "apps/web/src/components/chat/MarkdownExternalLink.tsx -> apps/web/src/chat/link.tsx",
    "apps/web/src/components/chat/markdownWords.ts -> apps/web/src/chat/code.tsx",
    "apps/web/src/components/chat/scroll-pill.tsx -> apps/web/src/chat/reserve.ts",
    "apps/web/src/components/chat/timeline.tsx -> apps/web/src/chat/cards/secret-card.tsx",
    "apps/web/src/components/files/AttachmentFilePreview.tsx -> apps/web/src/chat/preview-kind.ts",
    "apps/web/src/components/files/AttachmentFilePreview.tsx -> apps/web/src/chat/previews.tsx",
    "apps/web/src/lib/ack.ts -> apps/web/src/shell/announce.ts",
    "apps/web/src/lib/glyph.ts -> apps/web/src/components/ui/icon.tsx",
    "apps/web/src/lib/update.ts -> apps/web/src/state/app.ts",
    "apps/web/src/openui/components-display.tsx -> apps/web/src/chat/lightbox-state.ts",
    "apps/web/src/openui/components-interactive.tsx -> apps/web/src/chat/diagram.tsx",
    "apps/web/src/state/app.ts -> apps/web/src/chat/quote.ts",
    "apps/web/src/state/app.ts -> apps/web/src/openui/visual-context.ts",
    "apps/web/src/state/app.ts -> apps/web/src/shell/announce.ts",
    "apps/web/src/state/app.ts -> apps/web/src/surface/store.ts",
    "apps/web/src/surface/chart.tsx -> apps/web/src/chat/lightbox-state.ts",
    "apps/web/src/surface/nodes.tsx -> apps/web/src/chat/diagram.tsx",
    "apps/web/src/surface/sketch.tsx -> apps/web/src/chat/lightbox-state.ts",
  ] as readonly string[],
  webCycles: [
    "apps/web/src/chat/code.tsx -> apps/web/src/components/chat/MarkdownCodeBlock.tsx -> apps/web/src/chat/code.tsx",
    "apps/web/src/components/chat/markdownRenderer.tsx -> apps/web/src/components/chat/markdownWords.ts -> apps/web/src/components/chat/ChatMarkdownBody.tsx -> apps/web/src/components/chat/markdownRenderer.tsx",
    "apps/web/src/lib/rpc.ts -> apps/web/src/fixtures/connection.ts -> apps/web/src/lib/rpc.ts",
    "apps/web/src/shell/sidebar.tsx -> apps/web/src/shell/palette.tsx -> apps/web/src/shell/panes.tsx -> apps/web/src/shell/sidebar.tsx",
  ] as readonly string[],
  clientArchitecture: [] as readonly string[],
  clientReachability: [
    "packages/client/src/ThreadNotificationCoordinator.logic.ts",
    "packages/client/src/chat/assistantCitationCommentDismissal.ts",
    "packages/client/src/lib/assistantTextSelection.ts",
    "packages/client/src/lib/selectionActions.ts",
    "packages/client/src/lib/sideChatPane.ts",
    "packages/client/src/state/olderSettledThreads.ts",
    "packages/client/src/threadSidebarWidth.ts",
    "packages/client/src/timeline/ChatView.logic.ts",
    "packages/client/src/timeline/timelineScrollTarget.ts",
    "packages/client/src/timeline/timelineViewport.ts",
  ] as readonly string[],
}

/**
 * Runtime CSS custom properties populated dynamically by Tailwind v4, @ui-sdk/solid, sugar-high,
 * inline styles, or element-scoped variables. Everything else MUST be declared in tokens.css or index.css.
 */
export const RUNTIME_CSS_VAR_ALLOWLIST = new Set<string>([
  "--spacing",
  "--anchor-width",
  "--available-width",
  "--available-height",
  "--collapsible-panel-height",
  "--scroll-area-overflow-y-start",
  "--scroll-area-overflow-y-end",
  "--scroll-area-overflow-x-start",
  "--scroll-area-overflow-x-end",
  "--toast-front-height",
  "--toast-height",
  "--toast-index",
  "--toast-offset",
  "--toast-swipe-x",
  "--toast-swipe-y",
  "--toast-gap",
  "--toast-peek",
  "--toast-scale",
  "--toast-shrink",
  "--toast-calc-height",
  "--visible-animation-state",
  "--virtualized-scroll-fade-mask",
  "--fade-size",
  "--glass-fill",
  "--app-scrollbar-thumb",
  "--app-scrollbar-thumb-hover",
  "--chat-lane-inset-start",
  "--chat-lane-inset-end",
  "--chat-timeline-gutter",
  "--chat-header-height",
  "--font-size-prompt",
  "--list-marker-sans",
  "--list-gutter",
  "--message-fade-up-from",
  "--inline-button-text-align",
  "--inline-button-white-space",
  "--cds-button-pad-max",
  "--dx",
  "--dy",
  "--tk-particle",
  "--icon-fill",
  "--icon-fill-opacity",
  "--context-chip-accent",
  "--context-chip-citation",
  "--context-chip-doc-epub",
  "--context-chip-doc-pdf",
  "--context-chip-doc-slides",
  "--context-chip-doc-spreadsheet",
  "--context-chip-doc-word",
  "--context-chip-environment",
  "--context-chip-file",
  "--context-chip-image",
  "--context-chip-invalid",
  "--context-chip-mention",
  "--context-chip-message-ink",
  "--context-chip-model",
  "--context-chip-skill",
  "--context-chip-terminal",
  "--context-chip-thread",
  "--context-chip-video",
  "--text-base--letter-spacing",
  "--text-body--letter-spacing",
  "--text-caption--letter-spacing",
  "--text-footnote--letter-spacing",
  "--text-heading--letter-spacing",
  "--text-title--letter-spacing",
])

export const stripComments = (source: string) =>
  source
    .replace(/(?<!\\)\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))
    .replace(/(?<![:\\])\/\/[^\n]*/g, "")

const stripCssComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "))

const isAllowed = (allowlist: readonly string[], key: string): boolean => allowlist.includes(key)

export function collectDefinedCssVars(tokensCss: string, indexCss: string, extraFiles: ReadonlyMap<string, string> = new Map()): Set<string> {
  const defined = new Set<string>(RUNTIME_CSS_VAR_ALLOWLIST)
  for (const css of [tokensCss, indexCss]) {
    const clean = stripCssComments(css)
    for (const match of clean.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) defined.add(match[1]!)
    for (const match of clean.matchAll(/@property\s+(--[a-zA-Z0-9_-]+)/g)) defined.add(match[1]!)
  }
  for (const text of extraFiles.values()) {
    for (const match of text.matchAll(/(?:\[|["'`]|\bsetProperty\s*\(\s*["'])(--[a-zA-Z0-9_-]+)(?=\s*[:,"'])/g)) {
      defined.add(match[1]!)
    }
  }
  return defined
}

/** Verify every var(--*) custom property resolves to tokens.css, index.css, inline definitions, or runtime allowlist. */
export function checkUndefinedCssVars(
  files: ReadonlyMap<string, string>,
  definedVars: ReadonlySet<string>,
  allowlist: readonly string[] = [],
): string[] {
  const problems: string[] = []
  for (const [file, raw] of files) {
    if (file.endsWith(".test.ts") || isAllowed(allowlist, file)) continue
    const cleaned = file.endsWith(".css") ? stripCssComments(raw) : stripComments(raw)
    const lines = cleaned.split("\n")
    lines.forEach((line, index) => {
      for (const match of line.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
        const name = match[1]!
        // Dynamic sugar-high template token `var(--sh-${range.type})`
        if (name === "--sh-" && line.includes("var(--sh-${")) continue
        if (!definedVars.has(name)) {
          problems.push(`${file}:${index + 1}: undefined CSS custom property "${name}". Define it in apps/web/src/tokens.css or index.css.`)
        }
      }
    })
  }
  return problems
}

const DEAD_BASE_UI_PATTERNS: readonly [RegExp, string][] = [
  [/\bdata-has-overflow-[xy]\b/, "data-has-overflow-x/y (Base UI attribute; @ui-sdk/solid does not emit it)"],
  [/\bdata-popup-open\b/, "data-popup-open (Base UI attribute; use data-open in @ui-sdk/solid)"],
  [/\bdata-nested-dialog-open\b/, "data-nested-dialog-open (Base UI attribute; @ui-sdk/solid does not emit it)"],
  [/--nested-dialogs\b/, "--nested-dialogs (Base UI variable; @ui-sdk/solid does not set it)"],
  [/--popup-(?:width|height)\b/, "--popup-width/height (Base UI variable; @ui-sdk/solid does not set it)"],
  [/data-slot\s*=\s*["']?[a-z0-9-]+-popup["']?/, 'data-slot="*-popup" (Base UI slot name; @ui-sdk/solid uses *-content)'],
]

/** Forbid dead Base UI attributes and CSS custom properties that @ui-sdk/solid never emits. */
export function checkDeadBaseUiAttrs(files: ReadonlyMap<string, string>, allowlist: readonly string[] = []): string[] {
  const problems: string[] = []
  for (const [file, raw] of files) {
    if (file.endsWith(".test.ts") || isAllowed(allowlist, file)) continue
    const cleaned = file.endsWith(".css") ? stripCssComments(raw) : stripComments(raw)
    cleaned.split("\n").forEach((line, index) => {
      for (const [pattern, label] of DEAD_BASE_UI_PATTERNS) {
        if (pattern.test(line)) {
          problems.push(`${file}:${index + 1}: dead Base UI hook ${label}.`)
        }
      }
    })
  }
  return problems
}

/**
 * Forbid unconditional `scrollbar-width: thin` outside `@supports not selector(::-webkit-scrollbar)`
 * and forbid `scrollbar-width: none` outside `apps/web/src/components/ui/scroll-area.tsx`.
 */
export function checkScrollbarGuard(files: ReadonlyMap<string, string>, allowlist: readonly string[] = []): string[] {
  const problems: string[] = []
  const SUPPORTS_FALLBACK = /@supports\s+not\s+selector\(\s*::-webkit-scrollbar\s*\)\s*\{/g
  for (const [file, raw] of files) {
    if (file.endsWith(".test.ts") || isAllowed(allowlist, file)) continue
    const cleaned = file.endsWith(".css") ? stripCssComments(raw) : stripComments(raw)
    // Track character ranges inside `@supports not selector(::-webkit-scrollbar) { ... }`
    const safeRanges: [number, number][] = []
    if (file.endsWith(".css")) {
      for (const match of cleaned.matchAll(SUPPORTS_FALLBACK)) {
        const braceStart = match.index + match[0].length - 1
        let depth = 0
        let end = cleaned.length
        for (let i = braceStart; i < cleaned.length; i += 1) {
          if (cleaned[i] === "{") depth += 1
          else if (cleaned[i] === "}" && --depth === 0) {
            end = i + 1
            break
          }
        }
        safeRanges.push([braceStart, end])
      }
    }
    const inSafeSupports = (offset: number) => safeRanges.some(([start, end]) => offset >= start && offset < end)

    for (const match of cleaned.matchAll(/scrollbar-width\s*:\s*(thin|none)\b/g)) {
      const value = match[1]!
      const lineNum = cleaned.slice(0, match.index).split("\n").length
      if (value === "thin" && !inSafeSupports(match.index)) {
        problems.push(
          `${file}:${lineNum}: unconditional scrollbar-width: thin disables ::-webkit-scrollbar styling in Chromium. Wrap CSS fallback in @supports not selector(::-webkit-scrollbar) or remove [scrollbar-width:thin].`,
        )
      }
      if (value === "none" && file !== "apps/web/src/components/ui/scroll-area.tsx") {
        problems.push(
          `${file}:${lineNum}: scrollbar-width: none hides scrollbars outside components/ui/scroll-area.tsx. Use <ScrollArea> or keep scrollbars visible.`,
        )
      }
    }
  }
  return problems
}

/**
 * Forbid animation-fill-mode: both|forwards (and shorthand animation: ... both|forwards)
 * on keyframes that apply filter: blur(...), which traps compositor layers and blurs settled text.
 */
export function checkBlurAnimationFillMode(files: ReadonlyMap<string, string>, allowlist: readonly string[] = []): string[] {
  const problems: string[] = []
  const blurKeyframes = new Set<string>()
  for (const [file, raw] of files) {
    if (!file.endsWith(".css")) continue
    const clean = stripCssComments(raw)
    for (const match of clean.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)\s*\{/g)) {
      const name = match[1]!
      const start = match.index + match[0].length - 1
      let depth = 0
      let end = clean.length
      for (let i = start; i < clean.length; i += 1) {
        if (clean[i] === "{") depth += 1
        else if (clean[i] === "}" && --depth === 0) {
          end = i + 1
          break
        }
      }
      if (/\bblur\(/.test(clean.slice(start, end))) blurKeyframes.add(name)
    }
  }

  for (const [file, raw] of files) {
    if (!file.endsWith(".css") || isAllowed(allowlist, file)) continue
    const clean = stripCssComments(raw)
    const lines = clean.split("\n")
    lines.forEach((line, index) => {
      if (/\banimation-fill-mode\s*:\s*(?:both|forwards)\b/.test(line)) {
        const contextBlock = lines.slice(Math.max(0, index - 8), Math.min(lines.length, index + 4)).join("\n")
        for (const kf of blurKeyframes) {
          if (new RegExp(`\\b${kf}\\b`).test(contextBlock)) {
            problems.push(
              `${file}:${index + 1}: animation-fill-mode: both|forwards on blur keyframe "${kf}" pins a compositor blur layer permanently. Use backwards or no fill-mode.`,
            )
            break
          }
        }
      }
      for (const kf of blurKeyframes) {
        const shorthandRe = new RegExp(`(?:animation|--animate-[\\w-]+)\\s*:[^;]*\\b${kf}\\b[^;]*\\b(?:both|forwards)\\b`)
        if (shorthandRe.test(line)) {
          problems.push(
            `${file}:${index + 1}: blur keyframe "${kf}" uses fill-mode both|forwards. Use backwards (or omit fill-mode) so settled elements drop the filter layer.`,
          )
        }
      }
    })
  }
  return problems
}

/**
 * Streaming & Effect invariants:
 * - Forbid Promise.race / new Promise(...setTimeout...) in rpc.ts and state/*
 * - Forbid chats.set(..., { ... live: null ... })
 * - Forbid barrel imports from "effect", "effect/rpc", "effect/socket"
 * - Forbid smooth scrolling including ternaries (/behavior:\s*[^,\n}]*["']smooth["']/)
 */
export function checkStreamingAndEffectGuards(
  files: ReadonlyMap<string, string>,
  allowlists: {
    promiseTimeout?: readonly string[]
    liveNull?: readonly string[]
    effectBarrel?: readonly string[]
    smoothScroll?: readonly string[]
  } = {},
): string[] {
  const problems: string[] = []
  for (const [file, raw] of files) {
    if (!/[.]tsx?$/.test(file) || file.endsWith(".test.ts")) continue
    const clean = stripComments(raw)
    const lines = clean.split("\n")
    const isRpcOrState = file === "apps/web/src/lib/rpc.ts" || file.startsWith("apps/web/src/state/")

    if (isRpcOrState && !isAllowed(allowlists.promiseTimeout ?? [], file)) {
      for (const match of clean.matchAll(/\bPromise\.race\s*\(/g)) {
        const lineNum = clean.slice(0, match.index).split("\n").length
        problems.push(`${file}:${lineNum}: Promise.race is forbidden in rpc.ts/state/*. Use Effect.timeout / Fiber interruption instead.`)
      }
      for (const match of clean.matchAll(/\bnew\s+Promise\s*\([\s\S]{0,240}?\bsetTimeout\s*\(/g)) {
        const lineNum = clean.slice(0, match.index).split("\n").length
        problems.push(`${file}:${lineNum}: new Promise(...setTimeout...) is forbidden in rpc.ts/state/*. Use Effect.sleep / Effect.timeout instead.`)
      }
    }

    if (!isAllowed(allowlists.liveNull ?? [], file)) {
      for (const match of clean.matchAll(/\bchats\.set\s*\([^;\n]*\blive\s*:\s*null\b/g)) {
        const lineNum = clean.slice(0, match.index).split("\n").length
        problems.push(`${file}:${lineNum}: chats.set(..., { live: null }) clobbers active streaming state. Preserve or transition live state monotonically.`)
      }
    }

    lines.forEach((line, index) => {
      if (!isAllowed(allowlists.effectBarrel ?? [], file) && /\bfrom\s+["']effect(?:\/(?:rpc|socket))?["']/.test(line)) {
        problems.push(
          `${file}:${index + 1}: barrel import from "effect", "effect/rpc", or "effect/socket" pulls unnecessary modules into the bundle. Import from specific submodules (e.g. "effect/Effect", "effect/unstable/rpc/...").`,
        )
      }
      if (!isAllowed(allowlists.smoothScroll ?? [], file) && /behavior:\s*[^,\n}]*["']smooth["']/.test(line)) {
        problems.push(`${file}:${index + 1}: behavior: "smooth" (including ternary expressions) is forbidden. Scrolls that answer input are instant; the chat glide is chatScroller.ts.`)
      }
    })
  }
  return problems
}

/** Forbid z-40/z-50/z-[...] on floating overlays outside apps/web/src/components/ui/. */
export function checkOverlayZIndex(files: ReadonlyMap<string, string>, allowlist: readonly string[] = []): string[] {
  const problems: string[] = []
  for (const [file, raw] of files) {
    if (!/[.]tsx?$/.test(file) || file.endsWith(".test.ts")) continue
    if (file.startsWith("apps/web/src/components/ui/") || isAllowed(allowlist, file)) continue
    const clean = stripComments(raw)
    clean.split("\n").forEach((line, index) => {
      if (/\bz-(?:40|50|\[[^\]]+\])/.test(line)) {
        problems.push(
          `${file}:${index + 1}: hardcoded overlay z-index (${/\bz-(?:40|50|\[[^\]]+\])/.exec(line)![0]}) outside components/ui/. Render floating overlays through ~/components/ui Dialog/Popover/Menu/Tooltip.`,
        )
      }
    })
  }
  return problems
}

/** Forbid importing fixtures/** outside apps/web/src/workspace/boot.ts and apps/web/src/fixtures/**. */
export function checkFixturesBoundary(files: ReadonlyMap<string, string>, allowlist: readonly string[] = []): string[] {
  const problems: string[] = []
  const FIXTURE_IMPORT = /(?:from|import\s*\(|import)\s*["']([^"']*fixtures\/[^"']+)["']/g
  for (const [file, raw] of files) {
    if (!/[.]tsx?$/.test(file) || file.endsWith(".test.ts")) continue
    if (file.startsWith("apps/web/src/fixtures/") || file === "apps/web/src/workspace/boot.ts" || isAllowed(allowlist, file)) continue
    const clean = stripComments(raw)
    for (const match of clean.matchAll(FIXTURE_IMPORT)) {
      const lineNum = clean.slice(0, match.index).split("\n").length
      problems.push(`${file}:${lineNum}: fixtures import "${match[1]}" outside workspace/boot.ts and fixtures/**.`)
    }
  }
  return problems
}

const RETIRED_VOCABULARY = /\b(peek\w*|pinned|settled|snooz\w*|archiv\w*|minimap\w*|notification\w*)\b/gi

/** Ban retired vocabulary in apps/web/src with narrow allowlist for Solid's onSettled and toast.tsx. */
export function checkRetiredVocabulary(files: ReadonlyMap<string, string>, allowlist: readonly string[] = []): string[] {
  const problems: string[] = []
  for (const [file, raw] of files) {
    if (!/[.]tsx?$/.test(file) || file.endsWith(".test.ts")) continue
    if (file === "apps/web/src/components/ui/toast.tsx" || file === "apps/web/src/components/ui/icons.gen.ts" || isAllowed(allowlist, file)) continue
    const clean = stripComments(raw)
    clean.split("\n").forEach((line, index) => {
      for (const match of line.matchAll(RETIRED_VOCABULARY)) {
        const token = match[1]!
        // Narrow allowlist: Solid 2's onSettled lifecycle helper
        if (token.toLowerCase() === "settled" && match.index > 0 && line.slice(Math.max(0, match.index - 2), match.index) === "on") continue
        problems.push(`${file}:${index + 1}: retired vocabulary "${token}". Remove legacy peek/pinned/settled/snooze/archive/minimap/notification concepts.`)
      }
    })
  }
  return problems
}

const WEB_IMPORT = /(?:from|import\s*\(|import)\s*["'](\.[^"']+|~\/[^"']+)["']/g

/**
 * 6-tier web architecture DAG + zero-cycle checker:
 * - Tier 0: lib/* -> may only import lib/*
 * - Tier 1: components/ui/* -> may import Tier 0..1
 * - Tier 2: state/* -> may import Tier 0..2
 * - Tier 3: surface/*, openui/*, components/files/*, components/chat/*, components/ChatMarkdown.tsx -> may import Tier 0..3
 * - Tier 4: chat/* -> may import Tier 0..4
 * - Tier 5: shell/*, workspace/*, router.ts, app.tsx, main.tsx, bootstrap.ts -> may import Tier 0..5
 * (fixtures/* is isolated via checkFixturesBoundary)
 */
export function webTierOf(file: string): number | null {
  if (file.startsWith("apps/web/src/fixtures/")) return null
  if (file.startsWith("apps/web/src/lib/")) return 0
  if (file.startsWith("apps/web/src/components/ui/")) return 1
  if (file.startsWith("apps/web/src/state/")) return 2
  if (
    file.startsWith("apps/web/src/surface/") ||
    file.startsWith("apps/web/src/openui/") ||
    file.startsWith("apps/web/src/components/")
  ) {
    return 3
  }
  if (file.startsWith("apps/web/src/chat/")) return 4
  if (
    file.startsWith("apps/web/src/shell/") ||
    file.startsWith("apps/web/src/workspace/") ||
    file === "apps/web/src/router.ts" ||
    file === "apps/web/src/app.tsx" ||
    file === "apps/web/src/main.tsx" ||
    file === "apps/web/src/bootstrap.ts"
  ) {
    return 5
  }
  return 5
}

export function checkWebArchitecture(
  files: ReadonlyMap<string, string>,
  allowlists: { edges?: readonly string[]; cycles?: readonly string[] } = {},
): string[] {
  const problems: string[] = []
  const fileSet = new Set([...files.keys()].filter((f) => /[.]tsx?$/.test(f) && !f.endsWith(".test.ts")))
  const edges = new Map<string, string[]>()

  const resolveWeb = (fromFile: string, spec: string): string | null => {
    const raw = spec.startsWith("~/") ? join("apps/web/src", spec.slice(2)) : normalize(join(dirname(fromFile), spec))
    const base = raw.replace(/\.(?:js|ts|tsx)$/, "")
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
      if (fileSet.has(candidate)) return candidate
    }
    return null
  }

  for (const file of fileSet) {
    const cleaned = stripComments(files.get(file)!)
    const targets: string[] = []
    const fromTier = webTierOf(file)
    for (const match of cleaned.matchAll(WEB_IMPORT)) {
      const spec = match[1]!
      const resolved = resolveWeb(file, spec)
      if (!resolved) continue
      targets.push(resolved)
      const toTier = webTierOf(resolved)
      if (fromTier !== null && toTier !== null && toTier > fromTier) {
        const edgeKey = `${file} -> ${resolved}`
        if (!isAllowed(allowlists.edges ?? [], file) && !isAllowed(allowlists.edges ?? [], edgeKey)) {
          problems.push(`${file}: web tier-${fromTier} module must not import tier-${toTier} module ${resolved}.`)
        }
      }
    }
    edges.set(file, targets)
  }

  const state = new Map<string, 1 | 2>()
  const stack: string[] = []
  const visit = (node: string) => {
    state.set(node, 1)
    stack.push(node)
    for (const next of edges.get(node) ?? []) {
      const s = state.get(next)
      if (s === 1) {
        const start = stack.indexOf(next)
        const cycle = [...stack.slice(start), next].join(" -> ")
        if (!isAllowed(allowlists.cycles ?? [], cycle)) {
          problems.push(`web import cycle: ${cycle}`)
        }
      } else if (!s) {
        visit(next)
      }
    }
    stack.pop()
    state.set(node, 2)
  }
  for (const file of fileSet) if (!state.get(file)) visit(file)
  return problems
}

const CLIENT_LOCAL_IMPORT = /(?:from|import\s*\(|import)\s*["'](\.[^"']+)["']/g
const CLIENT_WORKER_URL = /new\s+URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g

/**
 * 4-tier client architecture DAG:
 * - Tier 0: contracts/*, stubs/*, i18n.ts -> may only import Tier 0
 * - Tier 1: shared/*, lib/*, root utilities (*.ts) -> may import Tier 0..1
 * - Tier 2: state/*, work-log/* -> may import Tier 0..2
 * - Tier 3: timeline/*, chat/*, tock/* -> may import Tier 0..3
 */
export function clientTierOf(file: string): number {
  const rel = file.slice("packages/client/src/".length)
  if (rel === "i18n.ts" || rel.startsWith("contracts/") || rel.startsWith("stubs/")) return 0
  if (rel.startsWith("shared/") || rel.startsWith("lib/") || !rel.includes("/")) return 1
  if (rel.startsWith("state/") || rel.startsWith("work-log/")) return 2
  return 3
}

export function checkClientArchitecture(
  clientFiles: ReadonlyMap<string, string>,
  consumerFiles: ReadonlyMap<string, string>,
  allowlists: { edges?: readonly string[]; unreachable?: readonly string[] } = {},
): string[] {
  const problems: string[] = []
  const fileSet = new Set([...clientFiles.keys()].filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts") && !f.endsWith(".test.ts")))
  const edges = new Map<string, string[]>()

  const resolveClient = (fromFile: string, spec: string): string | null => {
    const base = normalize(join(dirname(fromFile), spec.replace(/\.(?:js|ts)$/, "")))
    for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
      if (fileSet.has(candidate)) return candidate
    }
    return null
  }

  for (const file of fileSet) {
    const cleaned = stripComments(clientFiles.get(file)!)
    const targets: string[] = []
    const fromTier = clientTierOf(file)
    for (const match of cleaned.matchAll(CLIENT_LOCAL_IMPORT)) {
      const resolved = resolveClient(file, match[1]!)
      if (!resolved) continue
      targets.push(resolved)
      const toTier = clientTierOf(resolved)
      if (toTier > fromTier) {
        const edgeKey = `${file} -> ${resolved}`
        if (!isAllowed(allowlists.edges ?? [], file) && !isAllowed(allowlists.edges ?? [], edgeKey)) {
          problems.push(`${file}: client tier-${fromTier} module must not import tier-${toTier} module ${resolved}.`)
        }
      }
    }
    for (const match of cleaned.matchAll(CLIENT_WORKER_URL)) {
      const resolved = resolveClient(file, match[1]!)
      if (resolved) targets.push(resolved)
    }
    edges.set(file, targets)
  }

  // Zero-cycle check
  const state = new Map<string, 1 | 2>()
  const stack: string[] = []
  const visit = (node: string) => {
    state.set(node, 1)
    stack.push(node)
    for (const next of edges.get(node) ?? []) {
      const s = state.get(next)
      if (s === 1) {
        const start = stack.indexOf(next)
        problems.push(`client import cycle: ${[...stack.slice(start), next].join(" -> ")}`)
      } else if (!s) {
        visit(next)
      }
    }
    stack.pop()
    state.set(node, 2)
  }
  for (const file of fileSet) if (!state.get(file)) visit(file)

  // Reachability check from apps/web/src and apps/server/src (closing knip's "./*" export loophole)
  const CONSUMER_CLIENT_IMPORT = /@tock\/client\/([^"']+)/g
  const roots = new Set<string>()
  for (const [consumerFile, raw] of consumerFiles) {
    if (consumerFile.endsWith(".test.ts")) continue
    const cleaned = stripComments(raw)
    for (const match of cleaned.matchAll(CONSUMER_CLIENT_IMPORT)) {
      const sub = match[1]!.replace(/\.(?:js|ts)$/, "")
      for (const candidate of [`packages/client/src/${sub}`, `packages/client/src/${sub}.ts`, `packages/client/src/${sub}/index.ts`]) {
        if (fileSet.has(candidate)) roots.add(candidate)
      }
    }
  }
  const reachable = new Set<string>()
  const queue = [...roots]
  while (queue.length > 0) {
    const current = queue.pop()!
    if (reachable.has(current)) continue
    reachable.add(current)
    for (const next of edges.get(current) ?? []) queue.push(next)
  }
  for (const file of [...fileSet].sort()) {
    if (file.endsWith("/test-fixtures.ts")) continue
    if (!reachable.has(file) && !isAllowed(allowlists.unreachable ?? [], file)) {
      problems.push(`${file}: dead client file — unreachable from apps/web/src or apps/server/src (hidden by package.json "./*" export). Delete or import it.`)
    }
  }

  return problems
}

export function runRepoChecks(repoRoot: string): string[] {
  const read = (path: string) => readFileSync(join(repoRoot, path), "utf8")
  const problems: string[] = []

  const walk = (dir: string): string[] =>
    readdirSync(join(repoRoot, dir), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
    )

  const TOKENS = "apps/web/src/tokens.css"
  const webAllFiles = walk("apps/web/src")
  for (const file of webAllFiles) {
    if (file.endsWith(".css") && file !== "apps/web/src/index.css" && file !== TOKENS) {
      problems.push(file + ": no extra stylesheets. Style the component with Tailwind classes on the semantic tokens.")
    }
  }

  // Solid throws CLEANUP_IN_FORBIDDEN_SCOPE for onCleanup inside a ref callback or an onSettled callback.
  const balanced = (text: string, at: number, open: string, close: string) => {
    let depth = 0
    for (let index = at; index < text.length; index += 1) {
      if (text[index] === open) depth += 1
      else if (text[index] === close && --depth === 0) return text.slice(at, index)
    }
    return text.slice(at)
  }
  for (const file of webAllFiles) {
    if (!/[.]tsx?$/.test(file)) continue
    const text = read(file)
    for (const match of text.matchAll(/\bref=\{/g)) {
      if (/\bonCleanup\(/.test(balanced(text, match.index + 4, "{", "}"))) {
        problems.push(file + ": onCleanup inside a ref callback throws in Solid (CLEANUP_IN_FORBIDDEN_SCOPE). Keep the node in a variable and clean up from the component body (onSettled or createEffect).")
      }
    }
    for (const match of text.matchAll(/\bonSettled\(/g)) {
      if (/\bonCleanup\(/.test(balanced(text, match.index + 9, "(", ")"))) {
        problems.push(file + ": onCleanup inside onSettled throws in Solid (CLEANUP_IN_FORBIDDEN_SCOPE). Return the cleanup function from the onSettled callback instead.")
      }
    }
  }

  const manifests = (JSON.parse(read("package.json")) as { workspaces: string[] }).workspaces.flatMap((pattern) => {
    const dir = pattern.replace(/\/\*$/, "")
    return readdirSync(join(repoRoot, dir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(repoRoot, dir, entry.name, "package.json")))
      .map((entry) => join(dir, entry.name, "package.json"))
  })
  const versions = new Set<string>()
  for (const pkg of manifests) {
    const json = JSON.parse(read(pkg)) as { dependencies?: Record<string, string>; peerDependencies?: Record<string, string> }
    for (const [name, version] of Object.entries({ ...json.dependencies, ...json.peerDependencies })) {
      if (name.startsWith("@ui-sdk/")) versions.add(version)
    }
  }
  if (versions.size > 1) {
    problems.push("ui-sdk packages disagree on version (" + [...versions].join(", ") + "): pin every @ui-sdk package to one version.")
  }

  // Tokens 3-layer discipline.
  {
    const PRIMITIVE = /--cds-(?:(?:gray|aqua|blue|green|magenta|orange|red|violet|yellow|clay)-\d+(?:-a\d+)?|(?:black|white)-a\d+|swatch-[a-z]+(?:-ink|-bubble)?)(?![\w-])/
    const HEX = /(?<![\w&/-])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/
    const COLOR_FN = /(?<![a-zA-Z-])(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|light-dark)\(|(?<![a-zA-Z-])color\(display-p3/
    const tokens = read(TOKENS)
    const layers = tokens.split(/\/\* @layer (primitives|semantic|component) \*\//)
    const layer = (name: string) => layers[layers.indexOf(name) + 1] ?? ""
    if (!layers.includes("primitives") || !layers.includes("semantic") || !layers.includes("component")) {
      problems.push(TOKENS + ": mark the three layers with /* @layer primitives */, /* @layer semantic */ and /* @layer component */.")
    }
    for (const line of layer("primitives").split("\n")) {
      const name = /^\s*(--[\w-]+)\s*:/.exec(line)?.[1]
      if (name && !PRIMITIVE.test(name)) {
        problems.push(TOKENS + ": " + name + " is in the primitives layer but is not a <hue>-<lightness> ramp step. Give it a role in the semantic layer instead.")
      }
    }
    for (const [name, forbidPrimitive] of [["semantic", false], ["component", true]] as const) {
      layer(name)
        .split("\n")
        .forEach((line) => {
          if (HEX.test(line) || COLOR_FN.test(line)) {
            problems.push(TOKENS + ": a literal colour in the " + name + " layer (" + line.trim() + "). Add it to the primitives layer and name it here.")
          }
          if (forbidPrimitive && PRIMITIVE.test(line)) {
            problems.push(TOKENS + ": the component layer names a primitive (" + line.trim() + "). Name a semantic token instead.")
          }
        })
    }

    for (const match of tokens.matchAll(/--animate-([\w-]+):\s*([^;]+);/g)) {
      if (!/\binfinite\b/.test(match[2]!) && !/var\(--(?:cds|tock)-dur-[\w-]+\)/.test(match[2]!)) {
        problems.push(TOKENS + ": --animate-" + match[1] + " runs once on a literal duration. Use a --cds-dur-* or --tock-dur-* token, or make it an infinite loop.")
      }
    }

    const PALETTE = "slate|gray|zinc|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose"
    const rules: [RegExp, string, RegExp?][] = [
      [HEX, "a hex colour"],
      [COLOR_FN, "a colour function"],
      [PRIMITIVE, "a primitive token"],
      [new RegExp("\\b(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|caret|accent|shadow)-(?:" + PALETTE + "|white|black)(?:-\\d{2,3})?\\b(?!-)"), "a Tailwind palette colour"],
      [/(?<![\w-])-?(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|caret|accent|placeholder|shadow)-[a-z]+[A-Z][A-Za-z]*/, "a colour name that is not a token (Linear's camelCase names are gone)", /\.tsx?$/],
      [/\bcubic-bezier\(|\blinear\(\s*\d|\b(?:easing|transitionTimingFunction):\s*["'\x60](?!var\()/, "a literal easing"],
      [/\b(?:duration|delay)-\d|\bduration:\s*\d|\[[^\]\s]*\d(?:ms|s)\b[^\]\s]*\]/, "a literal duration", /\.tsx?$/],
      [/(?<![\w.-])\d*\.?\d+m?s(?![\w-])/, "a literal duration", /\.css$/],
    ]
    for (const file of webAllFiles) {
      if (file === TOKENS || !/[.](tsx?|css)$/.test(file) || file.endsWith(".test.ts")) continue
      read(file)
        .split("\n")
        .forEach((line, index) => {
          if (line.includes("lint-tokens-ignore")) return
          for (const [pattern, what, only] of rules) {
            if ((!only || only.test(file)) && pattern.test(line)) {
              problems.push(file + ":" + (index + 1) + ": " + what + " outside tokens.css. Use a semantic or component token from apps/web/src/tokens.css.")
            }
          }
        })
    }
  }

  // Structure rules: transitions, hover, timings, role forks, Button wrap guard.
  {
    const ROLE_FORK = /(?<![\w-])(?:bg|text|border|ring|fill|stroke|outline|decoration|placeholder|from|to|via|divide|caret)-(?!(?:3xs|2xs|caption|footnote|code|body|heading|prose|base|title|page-title|display)\/)[a-z(][\w()-]*\/(?:\d+|\[[^\]]+\]|\([^)]+\))/
    const SIZE_FIELD = /<Input\b|<Textarea\b|contenteditable|\binputRich\s*=|^const field\b/
    const comment = (line: string) => /^\s*(?:\/\/|\*|\/\*)/.test(line)
    const strings = (line: string) => [...line.matchAll(/"([^"]*)"|`([^`]*)`/g)].map((match) => match[1] ?? match[2] ?? "")
    for (const file of webAllFiles) {
      if (!/[.]tsx?$/.test(file) || file.endsWith(".test.ts")) continue
      const text = read(file)
      if (file.startsWith("apps/web/src/chat/cards/") && file.endsWith(".tsx") && !/(?:t3code[^\n]*@66526def|coworkers[^\n]*@[0-9a-f]{7,40})/.test(text)) {
        problems.push(file + ": a ported card cites its t3code (@66526def) or coworkers (@sha) source in its top comment.")
      }
      text.split("\n").forEach((line, index) => {
        const at = file + ":" + (index + 1) + ": "
        for (const marker of line.matchAll(/lint-[\w-]+-(?:ignore|ok)\b(.*)/g)) {
          if (!/^:\s*[^*\s][^*]{7,}/.test(marker[1]!)) problems.push(at + "an escape marker needs a reason: lint-…-ignore: <why, 8+ characters>.")
        }
        if (comment(line)) return
        if (ROLE_FORK.test(line)) {
          problems.push(at + "an opacity on a role (" + ROLE_FORK.exec(line)![0] + "). Use a role from tokens.css (text-secondary, bg-fill-ghost-hover, bg-neutral, bg-scrim-control…) or add one there.")
        }
        if (/\bsetTimeout\(.*,\s*\d{2,}\s*\)/.test(line) && !line.includes("lint-tokens-ignore")) {
          problems.push(at + "a literal wait. Read it from speed() or ~/lib/behavior.")
        }
        if (/calc\(\s*var\(--(?:cds|tock)-dur-[\w-]+\)[\s_]*[*/]/.test(line)) {
          problems.push(at + "a multiplied duration. Use the --cds-dur-* token as it is.")
        }
        if (/var\(--spacing\(/.test(line)) {
          problems.push(at + "var(--spacing(N)) is not a value; write --spacing(N) on its own.")
        }
        if (SIZE_FIELD.test(line) || file === "apps/web/src/components/ui/field.tsx") {
          for (const value of strings(line)) {
            if (/(?<![\w:-])text-(?:caption|footnote|body)\b/.test(value)) {
              problems.push(at + "a text field under 16px on touch (iOS zooms it). Use text-base pointer-fine:text-body.")
            }
          }
        }
        for (const value of strings(line)) {
          const list = /\btransition-\[([^\]]+)\]/.exec(value)?.[1]?.split(",")
          if (list && !list.includes("all") && !list.includes("transform")) {
            for (const property of ["scale", "translate", "rotate"]) {
              if (!list.includes(property) && new RegExp("(?:^|\\s)!?[^\\s]*:-?" + property + "-").test(value)) {
                problems.push(at + "a state sets " + property + " but transition-[" + list.join(",") + "] leaves it out, so it jumps. Add " + property + " to the list.")
              }
            }
          }
          if (/(?<![\w-])(?:hover|active):/.test(value) && /\bdelay-[([]|transition-delay/.test(value)) {
            problems.push(at + "a hover or press that waits (a transition delay). Hover and press answer at once.")
          }
          if (/(?<![\w-])hover:-?scale-/.test(value)) {
            problems.push(at + "hover scales. Hover changes the background only; press uses active:scale-(--scale-press).")
          }
        }
      })
    }
    const css = read("apps/web/src/index.css")
    for (const match of css.matchAll(/:hover[^{]*\{([^}]*)\}/g)) {
      if (/\b(?:scale|transform):\s*(?:scale)?/.test(match[1]!) && /scale/.test(match[1]!)) {
        problems.push("apps/web/src/index.css: a :hover rule scales. Hover changes the background only.")
      }
    }

    // Horizontal overflow guard for multi-line <Button>
    for (const file of webAllFiles) {
      if (!file.endsWith(".tsx")) continue
      const text = read(file)
      for (const match of text.matchAll(/<Button\b/g)) {
        const start = match.index
        let depth = 0
        let end = start
        for (let i = start; i < text.length; i += 1) {
          const ch = text[i]
          if (ch === "{") depth += 1
          else if (ch === "}") depth = Math.max(0, depth - 1)
          else if (ch === ">" && depth === 0) {
            end = i + 1
            break
          }
        }
        const tag = text.slice(start, end)
        const isMultilineLayout = /(?:!|\b)h-auto\b|\bflex-col\b/.test(tag)
        const allowsWrap = /\bwhitespace-normal\b|\bsize=(?:"|'|`|\{[^}]*["'`])(?:block|multiline|sm-multiline)/.test(tag)
        if (isMultilineLayout && !allowsWrap) {
          const lineNum = text.slice(0, start).split("\n").length
          problems.push(
            `${file}:${lineNum}: multi-line <Button> (h-auto/flex-col) inherits whitespace-nowrap from buttonBase and overflows off-screen. Use size="block" or size="multiline" or whitespace-normal.`,
          )
        }
      }
    }
  }

  // New frontend structural invariants
  {
    const webMap = new Map<string, string>()
    for (const file of webAllFiles) {
      if (/[.](tsx?|css)$/.test(file)) webMap.set(file, read(file))
    }
    const definedVars = collectDefinedCssVars(read(TOKENS), read("apps/web/src/index.css"), webMap)
    problems.push(...checkUndefinedCssVars(webMap, definedVars, TRANSITIONAL_ALLOWLIST.undefinedCssVars))
    problems.push(...checkDeadBaseUiAttrs(webMap, TRANSITIONAL_ALLOWLIST.deadBaseUiAttrs))
    problems.push(...checkScrollbarGuard(webMap, TRANSITIONAL_ALLOWLIST.scrollbarGuard))
    problems.push(...checkBlurAnimationFillMode(webMap, TRANSITIONAL_ALLOWLIST.blurFillMode))
    problems.push(
      ...checkStreamingAndEffectGuards(webMap, {
        promiseTimeout: TRANSITIONAL_ALLOWLIST.promiseTimeout,
        liveNull: TRANSITIONAL_ALLOWLIST.liveNull,
        effectBarrel: TRANSITIONAL_ALLOWLIST.effectBarrel,
        smoothScroll: TRANSITIONAL_ALLOWLIST.smoothScroll,
      }),
    )
    problems.push(...checkOverlayZIndex(webMap, TRANSITIONAL_ALLOWLIST.overlayZIndex))
    problems.push(...checkFixturesBoundary(webMap, TRANSITIONAL_ALLOWLIST.fixturesBoundary))
    problems.push(...checkRetiredVocabulary(webMap, TRANSITIONAL_ALLOWLIST.retiredVocabulary))
    problems.push(
      ...checkWebArchitecture(webMap, {
        edges: TRANSITIONAL_ALLOWLIST.webArchitecture,
        cycles: TRANSITIONAL_ALLOWLIST.webCycles,
      }),
    )

    // 4-tier client DAG + zero cycles + reachability
    const clientMap = new Map<string, string>()
    for (const file of walk("packages/client/src")) {
      if (file.endsWith(".ts") && !file.endsWith(".d.ts") && !file.endsWith(".test.ts")) {
        clientMap.set(file, read(file))
      }
    }
    const consumerMap = new Map<string, string>()
    for (const [file, content] of webMap) {
      if (/[.]tsx?$/.test(file) && !file.endsWith(".test.ts")) consumerMap.set(file, content)
    }
    for (const file of walk("apps/server/src")) {
      if (file.endsWith(".ts") && !file.endsWith(".test.ts")) consumerMap.set(file, read(file))
    }
    problems.push(
      ...checkClientArchitecture(clientMap, consumerMap, {
        edges: TRANSITIONAL_ALLOWLIST.clientArchitecture,
        unreachable: TRANSITIONAL_ALLOWLIST.clientReachability,
      }),
    )
  }

  // Server architecture invariants: zero local import cycles, strict 6-tier layer direction,
  // resolved relative imports (static + dynamic), 700-line ceiling, and no copy-pasted lib/sql.ts helpers.
  {
    const serverFiles = walk("apps/server/src").filter((file) => file.endsWith(".ts"))
    const serverSet = new Set(serverFiles)
    const edges = new Map<string, string[]>()
    const LOCAL_IMPORT = /(?:from|import\s*\(|import)\s*["'](\.[^"']+)["']/g
    const LINE_CAPS: Record<string, number> = {
      "apps/server/src/storage/conversation-storage.ts": 1400,
    }
    const TIER0_ZERO_LOCAL = new Set(["apps/server/src/env.ts", "apps/server/src/types.ts"])
    const TIER2_DIRS = ["apps/server/src/security/", "apps/server/src/storage/"]
    const DOMAIN_DIRS = [
      "apps/server/src/files/",
      "apps/server/src/memory/",
      "apps/server/src/channels/",
      "apps/server/src/mcp/",
      "apps/server/src/automation/",
      "apps/server/src/runtime/",
    ]
    const resolveServerTarget = (fromFile: string, spec: string): string | null => {
      const base = normalize(join(dirname(fromFile), spec.replace(/\.(?:js|ts)$/, "")))
      for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) {
        if (serverSet.has(candidate)) return candidate
      }
      return null
    }

    for (const file of serverFiles) {
      const text = read(file)
      const lines = text.split("\n").length
      const cap = LINE_CAPS[file] ?? 700
      if (lines > cap) {
        problems.push(`${file}: ${lines} lines exceeds the ${cap}-line ceiling. Split responsibilities into focused modules.`)
      }
      if (file !== "apps/server/src/lib/sql.ts") {
        if (/\bfunction\s+sanitizeFtsQuery\b|\bconst\s+sanitizeFtsQuery\s*=/.test(text)) {
          problems.push(`${file}: re-declares sanitizeFtsQuery. Import it from lib/sql.ts.`)
        }
        if (/\bconst\s+PRUNE_EVERY\s*=/.test(text)) {
          problems.push(`${file}: re-declares PRUNE_EVERY. Use pruneByCutoff from lib/sql.ts.`)
        }
      }

      const targets: string[] = []
      const cleaned = stripComments(text)
      for (const match of cleaned.matchAll(LOCAL_IMPORT)) {
        const spec = match[1]!
        const resolved = resolveServerTarget(file, spec)
        if (!resolved) {
          if (/\.(?:js|ts)$/.test(spec) || !/\.[a-z0-9]+$/i.test(spec)) {
            problems.push(`${file}: unresolved relative server import "${spec}".`)
          }
          continue
        }
        targets.push(resolved)

        if (TIER0_ZERO_LOCAL.has(file)) {
          problems.push(`${file}: must have zero local imports (found ${resolved}).`)
        }
        if (file.startsWith("apps/server/src/lib/") && !resolved.startsWith("apps/server/src/lib/")) {
          problems.push(`${file}: lib/ must only import lib/ (found ${resolved}).`)
        }
        const tier2Dir = TIER2_DIRS.find((dir) => file.startsWith(dir))
        if (
          tier2Dir &&
          !TIER0_ZERO_LOCAL.has(resolved) &&
          !resolved.startsWith("apps/server/src/lib/") &&
          !resolved.startsWith(tier2Dir)
        ) {
          problems.push(`${file}: ${tier2Dir.replace("apps/server/src/", "")} may only import env.ts, types.ts, lib/*, or own directory (found ${resolved}).`)
        }
        if (
          DOMAIN_DIRS.some((dir) => file.startsWith(dir)) &&
          (resolved.startsWith("apps/server/src/do/") ||
            resolved.startsWith("apps/server/src/http/") ||
            resolved === "apps/server/src/worker-env.ts" ||
            resolved === "apps/server/src/index.ts")
        ) {
          problems.push(`${file}: domain modules must not import ${resolved}. Inject callbacks or depend on env.ts/types.ts.`)
        }
        if (
          file.startsWith("apps/server/src/do/") &&
          (resolved.startsWith("apps/server/src/http/") ||
            resolved === "apps/server/src/worker-env.ts" ||
            resolved === "apps/server/src/index.ts")
        ) {
          problems.push(`${file}: do/ must not import ${resolved}.`)
        }
        if (
          resolved.startsWith("apps/server/src/http/") &&
          file !== "apps/server/src/index.ts" &&
          !file.startsWith("apps/server/src/http/")
        ) {
          problems.push(`${file}: only index.ts and http/* may import ${resolved}.`)
        }
      }
      edges.set(file, targets)
    }

    const state = new Map<string, 1 | 2>()
    const stack: string[] = []
    const visit = (node: string) => {
      state.set(node, 1)
      stack.push(node)
      for (const next of edges.get(node) ?? []) {
        const s = state.get(next)
        if (s === 1) {
          const start = stack.indexOf(next)
          problems.push(`server import cycle: ${[...stack.slice(start), next].join(" -> ")}`)
        } else if (!s) {
          visit(next)
        }
      }
      stack.pop()
      state.set(node, 2)
    }
    for (const file of serverFiles) if (!state.get(file)) visit(file)
  }

  return problems
}

if (import.meta.main) {
  const root = join(import.meta.dir, "../..")
  const problems = runRepoChecks(root)
  if (problems.length) {
    console.error(problems.join("\n"))
    process.exit(1)
  }
  console.log("structure: ok")
}
