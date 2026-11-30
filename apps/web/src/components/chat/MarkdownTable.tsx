import type { JSX } from "@solidjs/web"
import { ScrollArea } from "~/components/ui/scroll-area"

/**
 * t3code:apps/web/src/components/chat/MarkdownTable.tsx: the table in a scroll-fade area that fits its lane. Its copy menu
 * (Markdown, CSV, HTML, PNG) is not ported: Tock has no table serializers yet.
 */
export function MarkdownTable(props: { attributes: Record<string, string>; children: JSX.Element }) {
  return (
    <div class="chat-markdown-table-container">
      <ScrollArea chainVerticalScroll scrollFade class="w-full max-w-full">
        <table {...props.attributes}>{props.children}</table>
      </ScrollArea>
    </div>
  )
}
