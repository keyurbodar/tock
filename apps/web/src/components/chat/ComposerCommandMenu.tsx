import { createMemo, For, Show } from "solid-js"
import { Icon, type IconName } from "~/components/ui/icon"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { Suggest, SuggestContent, SuggestGroup, SuggestGroupLabel, SuggestItem, SuggestStatus, type SuggestController, type SuggestEditor, type SuggestSelectDetails } from "~/components/ui/suggest"
import { LeadOnly, type View } from "~/chat/mention"
import { TRIGGER_RULES, type MentionToken, type TriggerChar } from "~/components/ui/suggest"

/**
 * The composer's @, # and / suggestions on ui-sdk TriggerMenu (~/components/ui/suggest), which owns the match at the
 * caret, the highlight, the keys and the popup in the top layer. The composer owns what each trigger lists: it hears
 * the trigger and query here and hands back the rows, already filtered, so ui-sdk filters nothing. A row either inserts
 * a mention chip or runs a command.
 */
export type ComposerCommandKind = "path" | "thread" | "slash-command" | "mention"

export interface ComposerCommandItem {
  readonly id: string
  readonly kind: ComposerCommandKind
  readonly label: string
  readonly description: string
  /** The heading this row sits under (helpers, files, apps, commands). */
  readonly group?: string
  /** A path row's file name, drawn with Pierre's icon. */
  readonly path?: string
  /** A mention's chip lead (a helper, an app, a channel, a skill). */
  readonly view?: View
  readonly icon?: IconName
  /** The chip choosing this row inserts in place of the trigger and query. */
  readonly mention?: MentionToken
  /** What choosing this row does once the trigger and query are removed, when it inserts nothing. */
  readonly run?: () => void
}

export interface ComposerTriggerMatch {
  readonly char: TriggerChar
  readonly query: string
}

const triggers = TRIGGER_RULES.map((rule) => ({ ...rule, filter: false as const }))

export function ComposerCommandMenu(props: {
  readonly editor: SuggestEditor | undefined
  readonly controller: SuggestController
  readonly items: ReadonlyArray<ComposerCommandItem>
  readonly label: string
  /** The trigger and query at the caret, or null once the match ends. */
  readonly onMatchChange: (match: ComposerTriggerMatch | null) => void
}) {
  const sections = createMemo(() => {
    const out: { group: string | undefined; items: ComposerCommandItem[] }[] = []
    for (const item of props.items) {
      const last = out.at(-1)
      if (last && last.group === item.group) last.items.push(item)
      else out.push({ group: item.group, items: [item] })
    }
    return out
  })
  const select = (item: ComposerCommandItem, details: SuggestSelectDetails<string>) => {
    if (item.mention) return details.insert({ type: "mention", value: item.mention.value, label: item.mention.label, data: { ...item.mention } })
    details.insert("")
    item.run?.()
  }
  const rows = (items: ComposerCommandItem[]) => (
    <For each={items} keyed={(item) => item.id}>
      {(item) => (
        <SuggestItem value={item().id} label={item().label} onSelect={(_, details) => select(item(), details)}>
          <span class="mx-0.5 flex size-4 shrink-0 items-center justify-center text-secondary" aria-hidden="true">
            <Show when={item().view} fallback={<Show when={item().path} fallback={<Icon class="size-4" name={item().icon ?? (item().kind === "thread" ? "hash" : "command")} />}>{(path) => <PierreEntryIcon pathValue={path()} kind="file" />}</Show>}>
              {(view) => <LeadOnly view={view()} />}
            </Show>
          </span>
          <span class="min-w-0 max-w-[60%] shrink-0 truncate">{item().label}</span>
          <span class="ms-auto min-w-0 truncate ps-3 text-footnote font-normal text-muted" title={item().description}>
            {item().description}
          </span>
        </SuggestItem>
      )}
    </For>
  )
  return (
    <Suggest<string>
      editor={props.editor}
      controller={props.controller}
      triggers={triggers}
      onOpenChange={(open, details) => {
        if (open && details.trigger) props.onMatchChange({ char: details.trigger as TriggerChar, query: props.controller.getQuery() })
        // A list hidden because nothing matches keeps its match, so the next keystroke can show it again.
        else if (!open && !props.controller.getMatch()) props.onMatchChange(null)
      }}
      onQueryChange={(query, details) => props.onMatchChange({ char: details.trigger as TriggerChar, query })}
    >
      <div class="sr-only">
        <SuggestStatus />
      </div>
      <SuggestContent label={props.label} class="w-80" data-composer-suggestions="">
        <For each={sections()} keyed={(section) => section.group ?? ""}>
          {(section) => (
            <Show when={section().group} fallback={rows(section().items)}>
              {(group) => (
                <SuggestGroup>
                  <SuggestGroupLabel>{group()}</SuggestGroupLabel>
                  {rows(section().items)}
                </SuggestGroup>
              )}
            </Show>
          )}
        </For>
      </SuggestContent>
    </Suggest>
  )
}
