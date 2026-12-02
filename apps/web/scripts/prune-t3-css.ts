/**
 * Drops the rules t3code's stylesheet carries for features Tock does not ship (desktop window-controls overlay, the
 * theme inspector, diffs and the HTML preview, the mobile composer route transition, footnote refs). The vendored sheet
 * is render-blocking and every one of these selectors is matched on each style pass; none of them matched in Tock
 * (css.md F4: 0 references across src, @ui-sdk and @pierre), so sync-t3-theme.ts drops them on every resync. Edit this
 * list, never the generated sheet.
 */
const DEAD = [
  /\.wco\b/,
  /electron-windows/,
  /theme-inspector/,
  /theme-editor-panel/,
  /data-html-preview/,
  /ultrathink/,
  /#root\b/,
  /\.pele\b/,
  /\.diff-render-surface/,
  /\.file-preview-virtualizer/,
  /data-diff-color-scheme/,
  /data-mobile-composer-route-transition/,
  /t3-mobile-composer/,
  /footnote/,
]

type Range = { start: number; end: number }

/**
 * Removes every rule block whose selector matches, then any @media or @supports left empty. A small scanner skips
 * comments and strings, so a brace or semicolon inside either never moves a block boundary.
 */
export function prune(css: string): string {
  const ranges: Range[] = []
  let index = 0
  let statementStart = 0
  const stack: { start: number; drop: boolean }[] = []
  const skip = () => {
    if (css.startsWith("/*", index)) {
      const close = css.indexOf("*/", index + 2)
      index = close < 0 ? css.length : close + 2
      return true
    }
    const quote = css[index]
    if (quote === '"' || quote === "'") {
      let i = index + 1
      while (i < css.length && css[i] !== quote) i += css[i] === "\\" ? 2 : 1
      index = i + 1
      return true
    }
    return false
  }
  while (index < css.length) {
    if (skip()) continue
    const char = css[index]
    if (char === "{") {
      const prelude = css.slice(statementStart, index)
      stack.push({ start: statementStart, drop: DEAD.some((pattern) => pattern.test(prelude)) })
      index++
      statementStart = index
      continue
    }
    if (char === "}") {
      const block = stack.pop()
      if (block) {
        if (block.drop) ranges.push({ start: block.start, end: index + 1 })
        else if (stack.length === 1 && stack[0]!.drop) {
          // A rule inside a dropped at-rule: the at-rule itself is the range.
        }
      }
      index++
      statementStart = index
      continue
    }
    if (char === ";") {
      if (stack.length === 1 || stack.length === 0) {
        // A statement at the top of a block: @custom-variant wco (...) or a declaration inside a dropped block.
        const statement = css.slice(statementStart, index + 1)
        if (stack.length === 0 && /@custom-variant wco\b/.test(statement)) ranges.push({ start: statementStart, end: index + 1 })
      }
      index++
      statementStart = index
      continue
    }
    index++
  }
  let out = ""
  let at = 0
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    if (range.start < at) continue
    out += css.slice(at, range.start)
    at = range.end
  }
  out += css.slice(at)
  return out.replace(/@(media|supports)[^{]*\{\s*\}/g, "")
}
