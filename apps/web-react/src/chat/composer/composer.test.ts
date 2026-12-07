/// <reference types="bun" />
import { describe, expect, it } from "bun:test"
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from "lexical"
import { parseMentions } from "@tock/protocol"
import type { PageDataPayload } from "@tock/artifact-runtime"
import { splitPageData } from "~/lib/page-data-codec"
import { $createMentionNode, formatComposerMention, MentionNode } from "./MentionNode"
import { detectMentionTrigger, filterMentionItems, type MentionOption } from "./MentionPlugin"
import {
  appendAttachmentLinks,
  composeOutgoingText,
  formatAttachmentLink,
  hasComposerContent,
  serializeEditorState,
} from "./serializer"

describe("MentionNode wire formatting", () => {
  it("formats stored file, workspace file, channel, and skill mentions in Tock wire syntax", () => {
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

    const channel = formatComposerMention({
      kind: "channel",
      value: "ch-999",
      label: "Design",
    })
    expect(channel).toBe("#channel:ch-999")
    expect(parseMentions(channel)[0]).toMatchObject({ kind: "channel", value: "ch-999" })

    const skill = formatComposerMention({
      kind: "skill",
      value: "schedule",
      label: "schedule",
    })
    expect(skill).toBe("/schedule")
    expect(parseMentions(skill)[0]).toMatchObject({ kind: "skill", value: "schedule" })
  })
})

describe("Lexical serializer & composer helpers", () => {
  it("serializes paragraphs, line breaks, and MentionNodes cleanly", () => {
    const editor = createEditor({
      namespace: "composer-test",
      nodes: [MentionNode],
      onError: (err) => {
        throw err
      },
    })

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
          }),
          $createTextNode(" in "),
          $createMentionNode({
            kind: "channel",
            value: "chan-ops",
            label: "Operations",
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
          $createTextNode("Focus on Q4 deltas."),
        )

        root.append(p1, p2)
      },
      { discrete: true },
    )

    expect(serializeEditorState(editor)).toBe(
      'Review @file:"f1/budget 2026.csv" in #channel:chan-ops\n/digest\nFocus on Q4 deltas.',
    )

    const serialized = editor.getEditorState().toJSON()
    const restored = createEditor({
      namespace: "composer-test-restore",
      nodes: [MentionNode],
      onError: (err) => {
        throw err
      },
    })
    restored.setEditorState(restored.parseEditorState(serialized))
    expect(serializeEditorState(restored)).toBe(
      'Review @file:"f1/budget 2026.csv" in #channel:chan-ops\n/digest\nFocus on Q4 deltas.',
    )
  })

  it("serializes an empty editor to an empty string", () => {
    const editor = createEditor({
      namespace: "composer-test-empty",
      nodes: [MentionNode],
      onError: (err) => {
        throw err
      },
    })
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

  it("prepends [Page data] block cleanly and round-trips through splitPageData", () => {
    const pageData: PageDataPayload = {
      title: "Q4 Revenue Dashboard",
      kind: "artifact",
      selectionKind: "text",
      slug: "q4-revenue",
      selector: "#summary-card",
      text: "ARR grew 42% YoY",
    }

    const outgoing = composeOutgoingText({
      text: "Break this down by region",
      attachments: [{ id: "att-7", name: "regions.csv" }],
      pageData,
    })

    const parsed = splitPageData(outgoing)
    expect(parsed.pageData).not.toBeNull()
    expect(parsed.pageData?.title).toBe("Q4 Revenue Dashboard")
    expect(parsed.pageData?.kindLabel).toBe("Selected text")
    expect(parsed.text).toBe("Break this down by region\n\n[regions.csv](tock-file:att-7)")
  })
})

describe("MentionPlugin trigger detection & filtering", () => {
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
