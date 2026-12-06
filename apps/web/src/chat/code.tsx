import { createMemo } from "solid-js"
import { cn } from "~/lib/utils"
import { dedent, parseFence } from "~/lib/code-highlight"
import { MarkdownCodeBlock } from "~/components/chat/MarkdownCodeBlock"

export { codeRanges, dedent, fenceLanguage, highlightCode, parseFence } from "~/lib/code-highlight"

/**
 * Code outside a reply (lightbox sources, notebook cells, a mermaid fence that could not draw): t3code's MarkdownCodeBlock,
 * inside the chat-markdown scope its index.css rules hang on. A fence naming a file shows that path as its title.
 */
export function CodeBlock(props: { code: string; lang?: string | null; open?: boolean; class?: string }) {
  const fence = createMemo(() => parseFence(props.lang))
  const title = () => {
    const file = fence().file
    return file ? (file.dir ? file.dir + "/" : "") + file.name : null
  }
  return (
    <div class={cn("chat-markdown w-full min-w-0", props.class)}>
      <MarkdownCodeBlock code={props.open ? props.code : dedent(props.code)} language={fence().language} fenceTitle={title()} isStreaming={props.open ?? false} />
    </div>
  )
}
