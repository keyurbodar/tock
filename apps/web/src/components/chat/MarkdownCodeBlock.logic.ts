import type { Element } from "hast"

// t3code:apps/web/src/components/chat/MarkdownCodeBlock.logic.ts, the functions that read hast (the React child
// walkers extractCodeBlock and nodeToPlainText read the pre's hast node instead, in ChatMarkdown).
const CODE_FENCE_LANGUAGE_REGEX = /(?:^|\s)language-([^\s]+)/

export function extractFenceLanguage(className: string | undefined): string {
  const match = className?.match(CODE_FENCE_LANGUAGE_REGEX)
  return highlighterLanguageOf(match?.[1] ?? "text")
}

export function highlighterLanguageOf(language: string): string {
  return language === "gitignore" ? "ini" : language
}

const FENCE_TITLE_ATTR_REGEX = /(?:^|\s)(?:title|file(?:name)?)=(?:"([^"]+)"|'([^']+)'|(\S+))/i
const FENCE_FILENAME_TOKEN_REGEX = /^[\w@][\w@./-]*\.[A-Za-z0-9]+$/

export function extractFenceTitle(meta: string | undefined): string | null {
  if (!meta) return null
  const attrMatch = FENCE_TITLE_ATTR_REGEX.exec(meta)
  const attrTitle = attrMatch?.[1] ?? attrMatch?.[2] ?? attrMatch?.[3]
  if (attrTitle) return attrTitle
  return meta.split(/\s+/).find((candidate) => FENCE_FILENAME_TOKEN_REGEX.test(candidate)) ?? null
}

export function extractPreCodeMeta(node: unknown): string | undefined {
  const children = (node as { children?: Array<{ type?: string; tagName?: string; data?: { meta?: unknown }; properties?: { dataCodeMeta?: unknown } }> } | undefined)?.children
  const codeNode = children?.find((child) => child?.type === "element" && child.tagName === "code")
  const meta = codeNode?.properties?.dataCodeMeta ?? codeNode?.data?.meta
  return typeof meta === "string" && meta.trim().length > 0 ? meta.trim() : undefined
}

export function isClosedCodeFence(node: Element | undefined, text: string, code: string): boolean {
  const start = node?.position?.start.offset
  const end = node?.position?.end.offset
  if (start === undefined || end === undefined) return false
  const source = text.slice(start, end)
  const opening = /^(?:`{3,}|~{3,})/.exec(source)?.[0]
  const closing = /(?:^|\n)[ \t>]*(`{3,}|~{3,})[ \t\r]*$/.exec(source)?.[1]
  return (
    opening !== undefined &&
    closing !== undefined &&
    opening[0] === closing[0] &&
    closing.length >= opening.length &&
    source.replace(/\r$/, "").split(/\r\n|\r|\n/).length > code.split(/\r\n|\r|\n/).length
  )
}
