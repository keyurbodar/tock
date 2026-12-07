/// <reference types="bun" />
import { describe, expect, it } from "bun:test"
import { $createCodeNode, CodeHighlightNode, CodeNode } from "@lexical/code"
import { $createAutoLinkNode, $createLinkNode, AutoLinkNode, LinkNode } from "@lexical/link"
import { $createListItemNode, $createListNode, ListItemNode, ListNode } from "@lexical/list"
import { $createHeadingNode, $createQuoteNode, HeadingNode, QuoteNode } from "@lexical/rich-text"
import type { PageDataPayload } from "@tock/artifact-runtime"
import { stepComposerPromptHistory } from "@tock/client/chat/composerPromptHistory"
import { parseMentions, type EntryRecord } from "@tock/protocol"
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from "lexical"
import { parseQuote, withQuote, type Quote } from "~/chat/quote"
import { splitPageData } from "~/lib/page-data-codec"
import { extractTypedUrl, linkHref, parseBareUrl } from "./AutoLinkChipPlugin"
import { extractSentPromptHistory } from "./Composer"
import { $createMentionNode, formatComposerMention, MentionNode } from "./MentionNode"
import {
  detectMentionTrigger,
  extractWorkspaceFolders,
  filterMentionItems,
  type MentionOption,
} from "./MentionPlugin"
import {
  appendAttachmentLinks,
  composeOutgoingText,
  formatAttachmentLink,
  hasComposerContent,
  serializeEditorState,
} from "./serializer"

const TEST_NODES = [
  HeadingNode,
  QuoteNode,
  ListNode,
  ListItemNode,
  CodeNode,
  CodeHighlightNode,
  LinkNode,
  AutoLinkNode,
  MentionNode,
]

function makeTestEditor(namespace: string) {
  return createEditor({
    namespace,
    nodes: TEST_NODES,
    onError: (err) => {
      throw err
    },
  })
}

describe("MentionNode wire formatting", () => {
  it("formats ALL Tock/T3 Code mention kinds and link chips cleanly", () => {
    const storedFile = formatComposerMention({
      kind: "file",
      fileId: "file-123",
      value: "file-123/report.pdf",
      label: "report.pdf",
    })
    expect(storedFile).toBe("@file:file-123/report.pdf")
    expect(parseMentions(storedFile)).toEqual([
      { kind: "file", value: "file-123/report.pdf", start: 0, end: storedFile.length },
    ])

    const spacedFile = formatComposerMention({
      kind: "file",
      fileId: "file-456",
      value: "March numbers.pdf",
      label: "March numbers.pdf",
    })
    expect(spacedFile).toBe('@file:"file-456/March numbers.pdf"')
    expect(parseMentions(spacedFile)[0]).toMatchObject({
      kind: "file",
      value: "file-456/March numbers.pdf",
    })

    const workspaceFile = formatComposerMention({
      kind: "file",
      value: "/workspace/notes/plan.md",
      label: "plan.md",
    })
    expect(workspaceFile).toBe("@file:/workspace/notes/plan.md")

    const folder = formatComposerMention({
      kind: "folder",
      value: "apps/web-react/src",
      label: "src",
    })
    expect(folder).toBe("@folder:apps/web-react/src")
    expect(parseMentions(folder)[0]).toMatchObject({ kind: "folder", value: "apps/web-react/src" })

    const channel = formatComposerMention({
      kind: "channel",
      value: "ch-999",
      label: "Design",
    })
    expect(channel).toBe("#channel:ch-999")
    expect(parseMentions(channel)[0]).toMatchObject({ kind: "channel", value: "ch-999" })

    const task = formatComposerMention({
      kind: "task",
      value: "task-42",
      label: "Ship composer",
    })
    expect(task).toBe("#task:task-42")
    expect(parseMentions(task)[0]).toMatchObject({ kind: "task", value: "task-42" })

    const skill = formatComposerMention({
      kind: "skill",
      value: "schedule",
      label: "schedule",
    })
    expect(skill).toBe("/schedule")
    expect(parseMentions(skill)[0]).toMatchObject({ kind: "skill", value: "schedule" })

    const helper = formatComposerMention({
      kind: "helper",
      value: "claude",
      label: "Claude",
    })
    expect(helper).toBe("@helper:claude")
    expect(parseMentions(helper)[0]).toMatchObject({ kind: "helper", value: "claude" })

    const person = formatComposerMention({
      kind: "person",
      value: "riley",
      label: "Riley",
    })
    expect(person).toBe("@person:riley")
    expect(parseMentions(person)[0]).toMatchObject({ kind: "person", value: "riley" })

    const app = formatComposerMention({
      kind: "app",
      value: "github",
      label: "GitHub",
    })
    expect(app).toBe("@app:github")
    expect(parseMentions(app)[0]).toMatchObject({ kind: "app", value: "github" })

    const date = formatComposerMention({
      kind: "date",
      value: "2026-12-07T09:00",
      label: "Mon 9:00",
    })
    expect(date).toBe("@date:2026-12-07T09:00")
    expect(parseMentions(date)[0]).toMatchObject({ kind: "date", value: "2026-12-07T09:00" })

    const link = formatComposerMention({
      kind: "link",
      value: "https://example.com/docs/v2",
      label: "",
    })
    expect(link).toBe("https://example.com/docs/v2")
  })
})

describe("Lexical rich-text & chip serializer", () => {
  it("serializes paragraphs, line breaks, and MentionNodes cleanly with JSON round-trip", () => {
    const editor = makeTestEditor("composer-test-mentions")

    editor.update(
      () => {
        const root = $getRoot()
        root.clear()

        const p1 = $createParagraphNode()
        p1.append(
          $createTextNode("Review "),
          $createMentionNode({
            kind: "file",
            fileId: "f1",
            value: "f1/budget 2026.csv",
            label: "budget 2026.csv",
            sizeBytes: 24576,
          }),
          $createTextNode(" in "),
          $createMentionNode({
            kind: "channel",
            value: "chan-ops",
            label: "Operations",
          }),
          $createTextNode(" with "),
          $createMentionNode({
            kind: "helper",
            value: "claude",
            label: "Claude",
          }),
          $createTextNode(" and "),
          $createMentionNode({
            kind: "app",
            value: "github",
            label: "GitHub",
          }),
        )

        const p2 = $createParagraphNode()
        p2.append(
          $createMentionNode({
            kind: "skill",
            value: "digest",
            label: "digest",
          }),
          $createLineBreakNode(),
          $createTextNode("Check "),
          $createMentionNode({
            kind: "folder",
            value: "apps/web-react",
            label: "web-react",
          }),
          $createTextNode(" "),
          $createMentionNode({
            kind: "task",
            value: "t-7",
            label: "Parity",
          }),
          $createTextNode(" "),
          $createMentionNode({
            kind: "link",
            value: "https://t3.codes/docs",
            label: "",
          }),
        )

        root.append(p1, p2)
      },
      { discrete: true },
    )

    const expected =
      'Review @file:"f1/budget 2026.csv" in #channel:chan-ops with @helper:claude and @app:github\n/digest\nCheck @folder:apps/web-react #task:t-7 https://t3.codes/docs'
    expect(serializeEditorState(editor)).toBe(expected)

    const serialized = editor.getEditorState().toJSON()
    const restored = makeTestEditor("composer-test-restore")
    restored.setEditorState(restored.parseEditorState(serialized))
    expect(serializeEditorState(restored)).toBe(expected)
  })

  it("serializes inline formatting without escaping plain user text", () => {
    const editor = makeTestEditor("composer-test-inline-formats")

    editor.update(
      () => {
        const root = $getRoot()
        root.clear()

        const p = $createParagraphNode()
        const plain = $createTextNode("Plain foo_bar * 2 [x]: ")
        const bold = $createTextNode(" bold ")
        bold.toggleFormat("bold")
        const italic = $createTextNode("italic")
        italic.toggleFormat("italic")
        const sep = $createTextNode(", ")
        const strike = $createTextNode("old")
        strike.toggleFormat("strikethrough")
        const sep2 = $createTextNode(", ")
        const inlineCode = $createTextNode("const x = 1")
        inlineCode.toggleFormat("code")
        const sep3 = $createTextNode(", ")
        const backtickCode = $createTextNode("`nested`")
        backtickCode.toggleFormat("code")
        const sep4 = $createTextNode(", ")
        const boldItalic = $createTextNode("both")
        boldItalic.toggleFormat("bold")
        boldItalic.toggleFormat("italic")

        p.append(plain, bold, italic, sep, strike, sep2, inlineCode, sep3, backtickCode, sep4, boldItalic)
        root.append(p)
      },
      { discrete: true },
    )

    expect(serializeEditorState(editor)).toBe(
      "Plain foo_bar * 2 [x]:  **bold** *italic*, ~~old~~, `const x = 1`, `` `nested` ``, ***both***",
    )
  })

  it("serializes headings, quotes, lists, checklists, nested lists, code fences, and links", () => {
    const editor = makeTestEditor("composer-test-blocks")

    editor.update(
      () => {
        const root = $getRoot()
        root.clear()

        const h2 = $createHeadingNode("h2")
        h2.append($createTextNode("Release Plan"))

        const quote = $createQuoteNode()
        quote.append($createTextNode("Line one"), $createLineBreakNode(), $createTextNode("Line two"))

        const afterQuote = $createParagraphNode()
        const link = $createLinkNode("https://example.com/guide")
        link.append($createTextNode("Guide"))
        const autoLink = $createAutoLinkNode("https://example.com")
        autoLink.append($createTextNode("https://example.com"))
        afterQuote.append($createTextNode("Read "), link, $createTextNode(" or "), autoLink)

        const bullet = $createListNode("bullet")
        const b1 = $createListItemNode()
        b1.append($createTextNode("Parent item"))
        const nestedWrapper = $createListItemNode()
        const nestedList = $createListNode("bullet")
        const subItem = $createListItemNode()
        subItem.append($createTextNode("Child item"))
        nestedList.append(subItem)
        nestedWrapper.append(nestedList)
        bullet.append(b1, nestedWrapper)

        const ordered = $createListNode("number", 3)
        const o1 = $createListItemNode()
        o1.append($createTextNode("Third"))
        const o2 = $createListItemNode()
        o2.append($createTextNode("Fourth"))
        ordered.append(o1, o2)

        const checks = $createListNode("check")
        const c1 = $createListItemNode(true)
        c1.append($createTextNode("Done task"))
        const c2 = $createListItemNode(false)
        c2.append($createTextNode("Pending task"))
        checks.append(c1, c2)

        const code = $createCodeNode("ts")
        code.append($createTextNode("const a = 1\nconst b = ```fence```"))

        root.append(h2, quote, afterQuote, bullet, ordered, checks, code)
      },
      { discrete: true },
    )

    expect(serializeEditorState(editor)).toBe(
      [
        "## Release Plan",
        "> Line one",
        "> Line two",
        "",
        "Read [Guide](https://example.com/guide) or https://example.com",
        "- Parent item",
        "  - Child item",
        "3. Third",
        "4. Fourth",
        "- [x] Done task",
        "- [ ] Pending task",
        "````ts",
        "const a = 1",
        "const b = ```fence```",
        "````",
      ].join("\n"),
    )
  })

  it("serializes an empty editor to an empty string", () => {
    const editor = makeTestEditor("composer-test-empty")
    expect(serializeEditorState(editor)).toBe("")
  })

  it("evaluates hasComposerContent across text, attachments, and page data", () => {
    expect(hasComposerContent("")).toBe(false)
    expect(hasComposerContent("   \n\t  ")).toBe(false)
    expect(hasComposerContent("", [])).toBe(false)
    expect(hasComposerContent("hi")).toBe(true)
    expect(hasComposerContent("   ", [{ id: "1" }])).toBe(true)
    expect(hasComposerContent("", [], true)).toBe(true)
  })

  it("escapes markdown characters in attachment links and skips already-referenced files", () => {
    expect(formatAttachmentLink({ id: "f-1", name: "spec_[v2]*final.pdf" })).toBe(
      "[spec\\_\\[v2\\]\\*final.pdf](tock-file:f-1)",
    )

    const appended = appendAttachmentLinks("See @file:f-1/a.png", [
      { id: "f-1", name: "a.png" },
      { id: "f-2", name: "notes.txt" },
    ])
    expect(appended).toBe("See @file:f-1/a.png\n\n[notes.txt](tock-file:f-2)")

    const filesOnly = appendAttachmentLinks("   ", [{ id: "f-2", name: "notes.txt" }])
    expect(filesOnly).toBe("[notes.txt](tock-file:f-2)")
  })

  it("prepends [Page data] block cleanly and wraps withQuote cleanly", () => {
    const pageData: PageDataPayload = {
      title: "Q4 Revenue Dashboard",
      kind: "artifact",
      selectionKind: "text",
      slug: "q4-revenue",
      selector: "#summary-card",
      text: "ARR grew 42% YoY",
    }

    const composed = composeOutgoingText({
      text: "Break this down by region",
      attachments: [{ id: "att-7", name: "regions.csv" }],
      pageData,
    })

    const parsedPage = splitPageData(composed)
    expect(parsedPage.pageData).not.toBeNull()
    expect(parsedPage.pageData?.title).toBe("Q4 Revenue Dashboard")
    expect(parsedPage.pageData?.kindLabel).toBe("Selected text")
    expect(parsedPage.text).toBe("Break this down by region\n\n[regions.csv](tock-file:att-7)")

    const quote: Quote = {
      ref: "entry-9:0:1",
      kind: "code",
      text: "ts: const total = arr.reduce((a, b) => a + b, 0)",
      partial: true,
    }
    const quotedOutgoing = withQuote(quote, composed)
    const parsedQuote = parseQuote(quotedOutgoing)
    expect(parsedQuote).toBeDefined()
    expect(parsedQuote?.ref).toBe("entry-9:0:1")
    expect(parsedQuote?.kind).toBe("code")
    expect(parsedQuote?.partial).toBe(true)
    expect(parsedQuote?.excerpt).toBe("ts: const total = arr.reduce((a, b) => a + b, 0)")
    expect(parsedQuote?.body).toBe(composed)
  })
})

describe("AutoLinkChipPlugin URL helpers", () => {
  it("normalizes typed URLs and rejects invalid or non-http schemes", () => {
    expect(linkHref("https://example.com")).toBe("https://example.com")
    expect(linkHref("https://example.com/")).toBe("https://example.com/")
    expect(linkHref("example.com/docs")).toBe("https://example.com/docs")
    expect(linkHref("javascript:alert(1)")).toBeNull()
    expect(linkHref("not a url")).toBeNull()
  })

  it("detects typed URLs followed by space and strips trailing punctuation", () => {
    expect(extractTypedUrl("https://example.com ")).toEqual({
      start: 0,
      end: 19,
      href: "https://example.com",
      caretAfterOffset: 1,
    })

    expect(extractTypedUrl("See https://example.com/path. ")).toEqual({
      start: 4,
      end: 28,
      href: "https://example.com/path",
      caretAfterOffset: 2,
    })

    expect(extractTypedUrl("Check example.com ")).toEqual({
      start: 6,
      end: 17,
      href: "https://example.com",
      caretAfterOffset: 1,
    })

    expect(extractTypedUrl("https://example.com")).toBeNull()
  })

  it("parses pasted bare http(s) URLs only", () => {
    expect(parseBareUrl("  https://github.com/tock/tock  ")).toBe("https://github.com/tock/tock")
    expect(parseBareUrl("http://localhost:5174/chat")).toBe("http://localhost:5174/chat")
    expect(parseBareUrl("example.com")).toBeNull()
    expect(parseBareUrl("check https://example.com now")).toBeNull()
  })
})

describe("MentionPlugin trigger detection, workspace folders & filtering", () => {
  it("detects @, #, and / triggers at valid boundaries and ignores mid-word sigils", () => {
    expect(detectMentionTrigger("@")).toEqual({
      trigger: "@",
      query: "",
      startOffset: 0,
      endOffset: 1,
    })
    expect(detectMentionTrigger("check @rep")).toEqual({
      trigger: "@",
      query: "rep",
      startOffset: 6,
      endOffset: 10,
    })
    expect(detectMentionTrigger("(#eng")).toEqual({
      trigger: "#",
      query: "eng",
      startOffset: 1,
      endOffset: 5,
    })
    expect(detectMentionTrigger("/sched")).toEqual({
      trigger: "/",
      query: "sched",
      startOffset: 0,
      endOffset: 6,
    })
    expect(detectMentionTrigger("alice@example.com")).toBeNull()
    expect(detectMentionTrigger("https://tock.local")).toBeNull()
    expect(detectMentionTrigger("check @report done")).toBeNull()
  })

  it("derives deduplicated sorted workspace folders from file paths", () => {
    expect(
      extractWorkspaceFolders([
        "apps/web-react/src/App.tsx",
        "apps/web-react/src/chat/composer/Composer.tsx",
        "README.md",
      ]),
    ).toEqual([
      "apps",
      "apps/web-react",
      "apps/web-react/src",
      "apps/web-react/src/chat",
      "apps/web-react/src/chat/composer",
    ])
  })

  it("ranks prefix matches ahead of substring matches", () => {
    const items: MentionOption[] = [
      { id: "1", kind: "skill", value: "my-digest", label: "my-digest", subtitle: "Summary", group: "Skills" },
      { id: "2", kind: "skill", value: "digest", label: "digest", subtitle: "Daily summary", group: "Skills" },
      { id: "3", kind: "skill", value: "calendar", label: "calendar", subtitle: "Digest events", group: "Skills" },
    ]

    expect(filterMentionItems(items, "dig").map((item) => item.id)).toEqual(["2", "1", "3"])
    expect(filterMentionItems(items, "").map((item) => item.id)).toEqual(["1", "2", "3"])
  })
})

describe("Prompt history extraction & recall", () => {
  it("extracts user prompts from committed entries and steps backward/forward cleanly", () => {
    const entries: EntryRecord[] = [
      {
        id: "e1",
        kind: "message",
        model: [
          { role: "user", content: "First prompt" },
          { role: "assistant", content: [{ type: "text", text: "Reply 1" }] },
        ],
      },
      {
        id: "e2",
        kind: "message",
        model: [
          { role: "user", content: "> [Reply 1](tock-quote:e1:1:0)\n\nSecond prompt with @helper:claude" },
        ],
      },
    ]

    const history = extractSentPromptHistory(entries)
    expect(history).toEqual([
      { id: "e1:0", prompt: "First prompt" },
      { id: "e2:0", prompt: "Second prompt with @helper:claude" },
    ])

    const step1 = stepComposerPromptHistory({
      direction: "backward",
      entries: history,
      position: null,
      currentPrompt: "",
    })
    expect(step1?.prompt).toBe("Second prompt with @helper:claude")

    const step2 = stepComposerPromptHistory({
      direction: "backward",
      entries: history,
      position: step1?.position ?? null,
      currentPrompt: step1?.prompt ?? "",
    })
    expect(step2?.prompt).toBe("First prompt")

    const stepForward1 = stepComposerPromptHistory({
      direction: "forward",
      entries: history,
      position: step2?.position ?? null,
      currentPrompt: step2?.prompt ?? "",
    })
    expect(stepForward1?.prompt).toBe("Second prompt with @helper:claude")

    const stepForward2 = stepComposerPromptHistory({
      direction: "forward",
      entries: history,
      position: stepForward1?.position ?? null,
      currentPrompt: stepForward1?.prompt ?? "",
    })
    expect(stepForward2).toEqual({ position: null, prompt: "" })
  })
})
