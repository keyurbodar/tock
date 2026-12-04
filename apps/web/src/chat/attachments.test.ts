import { describe, expect, it } from "bun:test"
import { splitFiles, withFiles } from "./attachments"

describe("withFiles and splitFiles", () => {
  it("keeps every character of a file name through the message text", () => {
    const files = [{ name: "a [b]*_c`d\\e.png", id: "f1" }, { name: "plain.txt", id: "f2" }]
    expect(splitFiles(withFiles("hi", files))).toEqual({ text: "hi", files })
  })
})
