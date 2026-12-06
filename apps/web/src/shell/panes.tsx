/**
 * The right-hand panes, 1:1 with Duet: Tasks (Today, All, Scheduled, a task's page), Make (home, the new-item menu, compose
 * and a run), Sessions, and an open file or page. They read and write state/workspace.ts.
 */
import { createEffect, createMemo, createSignal, For, Match, onCleanup, Show, Switch } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { Button, buttonClass, IconButton, Pressable } from "~/components/ui/button"
import { CheckboxPrimitive } from "~/components/ui/checkbox"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "~/components/ui/menu"
import { ScrollArea } from "~/components/ui/scroll-area"
import { SegmentedControl, SegmentedControlItem } from "~/components/ui/segmented-control"
import { PillTab, PillTabsList, Tabs } from "~/components/ui/tabs"
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarIconButton, ToolbarSeparator } from "~/components/ui/toolbar"
import { Input, Textarea } from "~/components/ui/field"
import { cn } from "~/lib/utils"
import { prefersReducedMotion, speed } from "~/lib/motion"
import { MAKE_HERO, MAKE_KINDS, MAKE_TEMPLATES, fixtureChanged, fixturePageBodies, taskOpening, type MakeKind, type Task } from "../fixtures/workspace"
import { fixtureFiles } from "../fixtures/files"
import { FilePreview } from "../chat/file-card"
import {
  addTask,
  anyWorking,
  checkTask,
  closePane,
  openPage,
  openPane,
  openTask,
  pane,
  setMakeView,
  setNewMenu,
  setWorkspace,
  showTasks,
  startMake,
  undoTask,
  workspace,
  type TaskTab,
} from "../state/workspace"
import { postTaskAsk } from "../fixtures/chat"
import { sidebarOpen } from "./sidebar"

const TONE: Record<"orange" | "purple" | "yellow" | "blue", { ink: string; chip: string }> = {
  orange: { ink: "text-tint-orange", chip: "bg-kind-orange" },
  purple: { ink: "text-tint-violet", chip: "bg-kind-violet" },
  yellow: { ink: "text-tint-yellow", chip: "bg-kind-yellow" },
  blue: { ink: "text-tint-blue", chip: "bg-kind-blue" },
}
const kindOf = (kind: MakeKind) => MAKE_KINDS.find((k) => k.kind === kind)!

/** A pane's head, as Duet's: pt-md px-lg pb-sm, the title in body text at the control weight, a 28px ghost close. */
function PaneHeader(props: { title: string; onClose: () => void; children?: any; closeLabel: string }) {
  return (
    <div class="flex h-12 flex-none items-start justify-between gap-md px-lg pt-md pb-sm">
      <span class="flex min-w-0 items-center gap-sm pt-1">
        <h2 class="m-0 min-w-0 truncate text-body font-control text-primary">{props.title}</h2>
        {props.children}
      </span>
      <IconButton variant="ghost" label={props.closeLabel} class="-mt-0" onClick={() => props.onClose()}>
        <Icon class="size-5" name="x" />
      </IconButton>
    </div>
  )
}

/** Duet's task marks: a blue arc that turns while working, half a circle when it needs you, a dashed ring when idle. */
export function TaskMark(props: { status: Task["status"] }) {
  return (
    <Switch>
      <Match when={props.status === "working"}>
        <span class="size-4 animate-spin rounded-full border-[1.5px] border-line border-t-fill-accent" />
      </Match>
      <Match when={props.status === "needs-input"}>
        <svg viewBox="0 0 16 16" class="size-4 text-warning" aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5" />
          <path d="M8 1.75a6.25 6.25 0 0 1 0 12.5Z" fill="currentColor" />
        </svg>
      </Match>
      <Match when={true}>
        <svg viewBox="0 0 16 16" class="size-4 text-secondary" aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.2 2.6" />
        </svg>
      </Match>
    </Switch>
  )
}

const STATUS: Record<Task["status"], { label: string; ink: string }> = {
  working: { label: "Working", ink: "text-accent" },
  "needs-input": { label: "Needs input", ink: "text-warning" },
  idle: { label: "Idle", ink: "text-secondary" },
  ready: { label: "Ready for you", ink: "text-secondary" },
  done: { label: "Done", ink: "text-secondary" },
}

/**
 * A task row, as Duet's: a 12px-radius block that washes on hover. The state mark sits in a 28px tick button (inset 4,
 * 6) that shows the checkbox on hover; title in body text, a footnote line of status and note, the age muted at the end
 * until hover swaps it for a 24px "…". Ticked, the row reads done with Undo until it leaves.
 */
function TaskRow(props: { task: Task }) {
  const leaving = () => Boolean(workspace.leaving[props.task.id])
  return (
    <li class="rounded-xl" data-row-id={props.task.id}>
      <div class={cn("group/task relative isolate flex items-center overflow-hidden rounded-xl hover:bg-fill-ghost-hover has-[[aria-expanded=true]]:bg-fill-ghost-hover", leaving() && "bg-task-done hover:bg-task-done")}>
        <Show when={props.task.fresh}>
          <span class="pointer-events-none absolute inset-0 animate-glint rounded-xl bg-[linear-gradient(100deg,transparent_0%,var(--cds-fill-ghost-hover)_45%,var(--cds-fill-secondary)_50%,var(--cds-fill-ghost-hover)_55%,transparent_100%)] bg-[length:250%_100%]" />
        </Show>
        <CheckboxPrimitive
          data-part="task-state-tick"
          checked={leaving()}
          onCheckedChange={(checked) => checked && checkTask(props.task.id)}
          aria-label={`Mark as done, ${props.task.title}`}
          class="absolute start-1 top-1.5 z-1 grid size-7 cursor-pointer place-items-center rounded-lg outline-hidden hover:bg-fill-ghost-hover focus-visible:shadow-focus"
        >
          <Show
            when={leaving()}
            fallback={
              <span class="grid size-5 *:col-start-1 *:row-start-1" data-size="sm">
                <span class="grid place-items-center group-hover/task:opacity-0 group-has-[:focus-visible]/task:opacity-0">
                  <TaskMark status={props.task.status} />
                </span>
                <span class="grid place-items-center opacity-0 group-hover/task:opacity-100 group-has-[:focus-visible]/task:opacity-100">
                  <span class="size-(--cds-checkbox) rounded-(--cds-checkbox-radius) border border-strong" />
                </span>
              </span>
            }
          >
            <span class="grid size-5 place-items-center" data-size="sm">
              <span class="grid size-(--cds-checkbox) place-items-center rounded-(--cds-checkbox-radius) bg-fill-primary text-on-primary">
                <Icon class="size-3" name="check" />
              </span>
            </span>
          </Show>
        </CheckboxPrimitive>
        <Pressable class="flex w-full min-w-0 flex-1 items-center gap-sm rounded-xl p-sm text-start outline-hidden focus-visible:shadow-focus" onClick={() => openTask(props.task.id)} aria-label={`${props.task.title}, ${STATUS[props.task.status].label}`}>
          <span class="flex h-6 shrink-0 items-center self-start">
            <span class="size-5" />
          </span>
          <span class={cn("flex min-w-0 flex-1 flex-col gap-0.5", leaving() && "opacity-45")}>
            <span class="block min-w-0 truncate pe-md text-body text-primary">{props.task.title}</span>
            <span class="flex items-baseline gap-1 pt-0.5 text-footnote">
              <span class={cn("shrink-0", STATUS[props.task.status].ink)}>
                {STATUS[props.task.status].label}
                <Show when={props.task.note}> ·</Show>
              </span>
              <Show when={props.task.note}>
                <span class="min-w-0 truncate pe-md text-secondary">{props.task.note}</span>
              </Show>
            </span>
          </span>
          <span class="shrink-0 self-start pt-0.5 text-footnote text-muted group-hover/task:opacity-0 group-focus-within/task:opacity-0">{props.task.age}</span>
        </Pressable>
        <span class="absolute end-1.5 top-1.5 size-6">
          <Show
            when={!leaving()}
            fallback={
              <Button size="xs" variant="secondary" class="absolute end-0 top-0" onClick={() => undoTask(props.task.id)}>
                Undo
              </Button>
            }
          >
            <span class="absolute inset-0 grid place-items-center opacity-0 group-hover/task:opacity-100 group-focus-within/task:opacity-100">
              <IconButton label={`More for ${props.task.title}`} size="icon-xs" variant="ghost">
                <Icon name="dots-three" />
              </IconButton>
            </span>
          </Show>
        </span>
      </div>
    </li>
  )
}

function TaskList() {
  const [draft, setDraft] = createSignal("")
  const add = () => {
    addTask(draft(), postTaskAsk)
    setDraft("")
  }
  const visible = createMemo(() => (workspace.tab === "scheduled" ? [] : workspace.tasks.filter((task) => (workspace.tab === "today" ? !task.resolved : true))))
  return (
    <div class="flex h-full flex-col">
      <PaneHeader title="Tasks" closeLabel="Hide tasks" onClose={closePane}>
        <Show when={anyWorking()}>
          <span class="size-3 animate-spin rounded-full border-[1.5px] border-strong border-t-fill-accent" />
        </Show>
      </PaneHeader>
      <div class="flex-none px-lg pb-sm">
        <Tabs value={workspace.tab} onValueChange={(value: unknown) => setWorkspace({ tab: value as TaskTab })}>
          <PillTabsList aria-label="Which tasks to show">
            <PillTab value="today">Today</PillTab>
            <PillTab value="all">All</PillTab>
            <PillTab value="scheduled">Scheduled</PillTab>
          </PillTabsList>
        </Tabs>
      </div>
      <ScrollArea class="-mt-1 flex-1">
        <div class="px-sm pt-1">
          <Show when={workspace.tab !== "scheduled"} fallback={<p class="px-3 py-6 text-body text-secondary">No scheduled tasks yet.</p>}>
            <ul class="m-0 flex list-none flex-col gap-0.5 p-0">
              <For each={visible()} keyed={(task) => task.id}>
                {(task) => <TaskRow task={task()} />}
              </For>
            </ul>
            <Show when={workspace.tab === "today"}>
              <div class="px-3 pt-6 pb-2.5 text-body text-primary">Based on your activity</div>
              <div class="flex gap-3 rounded-lg px-3 py-2.5 hover:bg-fill-ghost-hover">
                <Icon class="mt-0.5 size-4 text-secondary" name="lightbulb" />
                <div>
                  <div class="text-body text-primary">Design post templates for your daily X posts</div>
                  <div class="mt-0.5 text-footnote text-secondary">Reusable layouts would speed up your 10+ posts a day.</div>
                </div>
              </div>
            </Show>
          </Show>
        </div>
      </ScrollArea>
      <div class="relative flex-none p-3">
        <Input
          bare
          aria-label="Add a task"
          placeholder="Add a task…"
          value={draft()}
          onValueChange={setDraft}
          onKeyDown={(e) => e.key === "Enter" && add()}
          class="h-10 w-full rounded-full border border-hairline bg-fill-field px-4 pe-11 text-base text-primary placeholder:text-muted outline-none focus:border-fill-accent focus:shadow-focus pointer-fine:text-body"
        />
        <Show when={draft().trim()}>
          <Pressable aria-label="Add task" class="absolute end-5 top-4.5 grid size-6.5 animate-pop place-items-center rounded-full bg-fill-primary text-on-primary" onClick={add}>
            <Icon class="size-3.5" name="arrow-up" />
          </Pressable>
        </Show>
      </div>
    </div>
  )
}

/**
 * A task's page, as Duet's (screen 14). The head: Back, the title as a small secondary ghost button over its status, a
 * joined pair of secondary buttons (More, Done) and the pane's close. The body: what the task is for, a footnote line
 * (where it came from, a link back to the channel), then the channel's updates on it, each a "#channel · time" ghost
 * over Claude's bubble. A reply box in Duet's composer sits at the foot.
 */
function TaskPage(props: { task: Task }) {
  const opening = () => taskOpening(props.task)
  const [reply, setReply] = createSignal("")
  const [replies, setReplies] = createSignal<string[]>([])
  const send = () => {
    const text = reply().trim()
    if (!text) return
    setReplies((list) => [...list, text])
    setReply("")
  }
  return (
    <div class="flex h-full flex-col">
      <header class="flex flex-none items-start gap-3 ps-2 pe-lg pt-1.5 pb-0.5">
        <span class="flex h-10 items-center">
          <IconButton variant="ghost" label="Back" onClick={() => setWorkspace({ openTask: null })}>
            <Icon class="size-5" name="caret-left" />
          </IconButton>
        </span>
        <span class="flex min-w-0 flex-1 flex-col items-start">
          <Button size="xxs" variant="ghost-muted" class="max-w-full gap-1 text-body">
            <span class="min-w-0 truncate">{props.task.title}</span>
            <Icon class="size-4" name="caret-down" />
          </Button>
          <Button size="xxs" variant="ghost" class={cn("text-caption", STATUS[props.task.status].ink)}>
            {STATUS[props.task.status].label}
          </Button>
        </span>
        <Toolbar aria-label="Task actions" class="h-10">
          <ToolbarGroup aria-label="Actions" class="rounded">
            <ToolbarIconButton variant="secondary" label={`More for ${props.task.title}`} class="rounded-e-none">
              <Icon class="size-5" name="dots-three" />
            </ToolbarIconButton>
            <ToolbarSeparator />
            <ToolbarIconButton
              variant="secondary"
              label="Mark as done"
              class="rounded-s-none"
              onClick={() => {
                const id = props.task.id
                setWorkspace({ openTask: null, tab: "today" })
                checkTask(id)
              }}
            >
              <Icon class="size-5" name="check" />
            </ToolbarIconButton>
          </ToolbarGroup>
          <ToolbarIconButton variant="ghost" label="Hide tasks" onClick={closePane}>
            <Icon class="size-5" name="x" />
          </ToolbarIconButton>
        </Toolbar>
      </header>
      <ScrollArea class="flex-1">
        <section class="flex flex-col">
          <Show
            when={!workspace.taskLoading}
            fallback={
              <div class="flex flex-col gap-2 px-6 pt-3">
                <i class="h-5 w-[58%] animate-skeleton rounded-md bg-fill-ghost-hover" />
                <i class="h-5 w-[40%] animate-skeleton rounded-md bg-fill-ghost-hover" />
                <i class="mt-6 h-15 w-[64%] animate-skeleton rounded-bubble bg-fill-ghost-hover" />
              </div>
            }
          >
            <div class="animate-fade-in px-3 pb-3">
              <div class="flex flex-col gap-2 pt-2 ps-3.5 pe-1.5 pb-3">
                <p class="m-0 text-body text-primary">{opening().check}.</p>
              </div>
              <p class="m-0 flex flex-wrap justify-end gap-x-3 pt-2 pb-4 text-footnote text-secondary">
                <span>Made from a message</span>
                <a href="#" class="rounded-xs underline underline-offset-2 hover:text-primary" onClick={(e) => (e.preventDefault(), closePane())}>
                  Show in #design
                </a>
              </p>
              <div aria-label="Updates from the design channel" class="pt-2 pb-3">
                <ul class="m-0 flex list-none flex-col gap-3 p-0">
                  <li class="flex flex-col gap-0.5">
                    <div class="px-3.5">
                      <Button size="xs" variant="ghost-muted" class="-ms-2 gap-3 text-footnote">
                        <span>#design</span>
                        <time>{props.task.age === "now" ? "now" : "5:22 PM"}</time>
                      </Button>
                    </div>
                    <p class="tk-bubble-agent m-0 self-start" style={{ "max-width": "min(100%, 34rem)" }}>
                      {opening().message}
                    </p>
                  </li>
                  <For each={replies()}>
                    {(text) => (
                      <li class="flex flex-col items-end">
                        <p class="tk-bubble-me m-0" data-tail="true">
                          {text}
                        </p>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </div>
          </Show>
        </section>
      </ScrollArea>
      <div class="flex-none px-3 pb-3">
        <div class="flex min-h-11 items-end gap-0 rounded-composer bg-surface-popover p-2 shadow-composer">
          <Input
            bare
            aria-label="Add a reply"
            placeholder="Add a reply"
            value={reply()}
            onValueChange={setReply}
            onKeyDown={(e: KeyboardEvent) => e.key === "Enter" && send()}
            class="h-7 min-w-0 flex-1 bg-transparent ps-1.5 text-base text-primary outline-none placeholder:text-muted pointer-fine:text-prose"
          />
          <IconButton variant="ghost-muted" label="Send" onClick={send}>
            <Icon class="size-5" name="arrow-up" />
          </IconButton>
        </div>
      </div>
    </div>
  )
}

function TasksPane() {
  const open = () => workspace.tasks.find((task) => task.id === workspace.openTask)
  return (
    <Show when={open()} keyed fallback={<TaskList />}>
      {(task) => <TaskPage task={task} />}
    </Show>
  )
}

function useTicker(ms: number) {
  const [now, setNow] = createSignal(Date.now())
  const id = setInterval(() => setNow(Date.now()), ms)
  onCleanup(() => clearInterval(id))
  return now
}

/** Duet's Card: the card radius, its ring, surface-1 fill. A card that links somewhere also washes on hover. */
const cardBase = "group/card relative isolate flex flex-col rounded-card bg-surface-1 shadow-card-ring"
const card = cardBase + " transition-[background-color] duration-fast hover:bg-fill-card-hover"

/**
 * What the tutorial card shows: a kind's page sketched on its deep tint over a pill whose prompt types itself, kind
 * after kind. It is a picture, not a control: inert, hidden from assistive technology, and nothing in it takes a press.
 * With reduced motion each prompt stands whole and nothing ticks.
 */
function MakeHeroScene() {
  const [index, setIndex] = createSignal(0)
  const [typed, setTyped] = createSignal(0)
  const hero = () => MAKE_HERO[index() % MAKE_HERO.length]!
  const still = prefersReducedMotion()
  if (!still) {
    const id = setInterval(() => {
      if (typed() > hero().prompt.length + 40) {
        setTyped(0)
        setIndex((i) => i + 1)
      } else setTyped((n) => n + 1)
    }, speed("fast"))
    onCleanup(() => clearInterval(id))
  }
  const tone = () => TONE[kindOf(hero().kind).tone]
  return (
    <div inert aria-hidden="true" class={cn("pointer-events-none flex h-43 select-none flex-col items-center justify-between p-sm", tone().chip)}>
      <div class="mt-3.5 flex h-21 w-18 flex-col gap-1.5 rounded-lg border border-strong bg-surface-2 p-2">
        <i class="h-0.5 w-7 rounded-full bg-ink" />
        <i class="h-px w-10 rounded-full bg-ink-muted" />
        <i class="h-px w-8 rounded-full bg-ink-muted" />
        <i class="mt-1 h-2 w-6 rounded-sm border border-strong" />
        <i class="h-5 w-full rounded-sm border border-strong" />
      </div>
      <div class="flex h-8 w-full items-center gap-2 rounded-full bg-surface-popover ps-1.5 pe-1 shadow-sm">
        <span class={cn("flex h-5.5 flex-none items-center gap-1 rounded-full px-2 text-caption", tone().ink, tone().chip)}>
          <Icon class="size-3" name={kindOf(hero().kind).icon} />
          {hero().kind}
        </span>
        <span class="min-w-0 flex-1 truncate text-start text-base text-primary pointer-fine:text-caption">{still ? hero().prompt : hero().prompt.slice(0, typed())}</span>
        <span class={buttonClass("brand", "icon-xs", "rounded-full")}>
          <Icon class="size-3.5" name="arrow-up" />
        </span>
      </div>
    </div>
  )
}

/** The tutorial card at the top of Make. Only its close button is a control; closing it unmounts the scene, which stops its typing. */
function MakeHero() {
  const [shown, setShown] = createSignal(true)
  return (
    <Show when={shown()}>
      <div class={cn(cardBase, "mb-6 overflow-hidden")}>
        <MakeHeroScene />
        <IconButton variant="ghost-muted" label="Close tutorial" class="pointer-events-auto absolute end-1 top-1" onClick={() => setShown(false)}>
          <Icon class="size-5" name="x" />
        </IconButton>
      </div>
    </Show>
  )
}

function MakeHome() {
  const [scope, setScope] = createSignal<"channel" | "all">("channel")
  return (
    <ScrollArea class="flex-1">
      <div class="px-lg pb-24">
        <SegmentedControl aria-label="Which items to show" class="mb-7" value={scope()} onValueChange={(value) => void (value && setScope(value))}>
          <SegmentedControlItem value="channel">This channel</SegmentedControlItem>
          <SegmentedControlItem value="all">All</SegmentedControlItem>
        </SegmentedControl>
        <MakeHero />
        <h3 class="m-0 mb-3 text-footnote font-header text-primary">Templates</h3>
        <div class="-mx-lg flex gap-3 overflow-x-auto px-lg pb-1">
          <For each={MAKE_TEMPLATES}>
            {(template) => (
              <Pressable class={cn(card, "w-43 flex-none gap-1 rounded-[10px] p-3 text-start")} onClick={() => setMakeView({ kind: "compose", type: "Web page", title: template.name, draft: template.prompt })}>
                <Icon class="mb-5 size-5 text-secondary" name="caret-left" />
                <span class="text-heading font-header text-primary">{template.name}</span>
                <span class="text-caption text-secondary">{template.note}</span>
              </Pressable>
            )}
          </For>
        </div>
        <Toolbar aria-label="View options" class="mt-4">
          <ToolbarButton size="sm" variant="ghost" class="-ms-2.5 gap-1">
            Recent <Icon class="size-4 text-secondary" name="caret-down" />
          </ToolbarButton>
          <ToolbarButton size="sm" variant="ghost" class="gap-1">
            All types <Icon class="size-4 text-secondary" name="caret-down" />
          </ToolbarButton>
          <ToolbarIconButton variant="ghost-muted" label="Show as grid" class="ms-auto">
            <Icon class="size-5" name="squares-four" />
          </ToolbarIconButton>
        </Toolbar>
        <ul class="m-0 mt-2 flex list-none flex-col gap-1 p-0">
          <For each={workspace.makes} keyed={(item) => item.id}>
            {(item) => {
              const tone = () => TONE[kindOf(item().type).tone]
              return (
                <li class="group/recent relative flex items-center gap-4 rounded-xl py-1.5">
                  <span class={cn("grid h-11.5 w-22 flex-none place-items-center overflow-hidden rounded-md shadow-card-ring", tone().chip)}>
                    <Show when={item().working} fallback={<Icon class={cn("size-5", tone().ink)} name={kindOf(item().type).icon} />}>
                      <span class="size-3.5 animate-spin rounded-full border-[1.5px] border-strong border-t-fill-accent" />
                    </Show>
                  </span>
                  <span class="min-w-0 flex-1">
                    <Pressable class="block max-w-full truncate rounded-sm text-start text-body text-primary outline-none before:absolute before:inset-0 before:rounded-xl focus-visible:before:shadow-focus" onClick={() => openPage(item().id)}>
                      {item().title}
                    </Pressable>
                    <span class="block text-body text-secondary">
                      {item().type} · <Show when={item().working} fallback={item().when}><span class="text-accent">Working</span></Show>
                    </span>
                  </span>
                  <IconButton variant="ghost-muted" class="relative" label={`More options for ${item().title}`}>
                    <Icon class="size-5" name="dots-three" />
                  </IconButton>
                </li>
              )
            }}
          </For>
        </ul>
      </div>
    </ScrollArea>
  )
}

function MakeCompose(props: { type: MakeKind; title?: string; draft: string }) {
  const [draft, setDraft] = createSignal(props.draft)
  const kind = () => kindOf(props.type)
  const tone = () => TONE[kind().tone]
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="grid flex-1 place-items-center">
        <div class="flex flex-col items-center gap-3.5">
          <div class={cn("grid h-18 w-23 place-items-center rounded-xl shadow-card-ring", tone().chip)}>
            <Icon class={cn("size-7.5", tone().ink)} name={kind().icon} />
          </div>
          <div class="text-body text-primary">{props.title ?? "A " + props.type.toLowerCase()}</div>
        </div>
      </div>
      <div class="px-4 pb-4">
        <div class="flex min-h-11 items-start gap-2 rounded-composer bg-surface-popover p-2">
          <span class={cn("mt-0.5 flex h-6 flex-none items-center gap-1.5 rounded-md ps-2.5 pe-1.5 text-footnote", tone().ink, tone().chip)}>
            {props.type}
            <Pressable aria-label="Remove type" class="grid place-items-center" onClick={() => setMakeView({ kind: "home" })}>
              <Icon class="size-3" name="x" />
            </Pressable>
          </span>
          <Textarea
            bare
            aria-label="Describe what to build"
            placeholder="Describe what to build"
            value={draft()}
            onValueChange={setDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                startMake(props.type, draft())
              }
            }}
            class="field-sizing-content max-h-30 min-h-7 flex-1 resize-none bg-transparent py-1 text-base text-primary outline-none placeholder:text-muted pointer-fine:text-body"
          />
          <Pressable aria-label="Make it" class={cn("grid size-7 flex-none place-items-center rounded-full", draft().trim() ? "bg-fill-brand text-primary" : "bg-fill-control text-secondary")} onClick={() => startMake(props.type, draft())}>
            <Icon class="size-3.5" name="arrow-up" />
          </Pressable>
        </div>
      </div>
    </div>
  )
}

function MakeRun(props: { startedAt: number }) {
  const now = useTicker(1000)
  const secs = () => Math.max(0, Math.floor((now() - props.startedAt) / 1000))
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="flex h-7 items-center gap-2.5 ps-5 pe-4 pb-2.5 text-footnote text-secondary">
        <span class="flex-1">{secs() >= 3 ? "Making Claude’s workspace" : "Starting up"}</span>
        <span>0:{String(Math.min(secs(), 59)).padStart(2, "0")}</span>
        <Show when={secs() >= 1}>
          <Pressable class="animate-fade-in rounded-lg bg-fill-control px-3 py-1 text-footnote text-primary hover:bg-fill-control-hover" onClick={showTasks}>
            Open task
          </Pressable>
        </Show>
      </div>
      <div class="mx-4 flex flex-1 flex-col gap-3.5 overflow-hidden rounded-xl bg-fill-card px-4.5 pt-14 pb-4.5">
        <i class="mx-auto h-2.5 w-[36%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i class="mx-auto mb-4.5 h-2 w-[24%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i class="h-2.5 w-[30%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i class="h-5.5 w-[58%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i class="h-1.75 w-full animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i class="h-1.75 w-[88%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i class="min-h-20 w-full flex-1 animate-skeleton rounded-md bg-fill-ghost-hover" />
      </div>
      <Show when={secs() >= 4}>
        <p class="animate-fade-in ps-5 pt-2.5 text-footnote text-secondary">You can leave. Claude keeps working, and the task stays in Tasks.</p>
      </Show>
      <div class="px-4 pt-2.5 pb-4">
        <div class="flex h-11 items-center rounded-composer bg-surface-popover px-3.5">
          <Input bare aria-label="Reply" placeholder="Claude is working on it…" class="min-w-0 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-muted pointer-fine:text-body" />
        </div>
      </div>
    </div>
  )
}

/**
 * Make's new-item menu, as Duet's: the round button opens a column of 48px pills over the pane, which blurs (16px)
 * behind them; each pill is a kind's deep chip and name in heading type, popping in from the button upward. A ui-sdk
 * Menu owns the focus, the arrow keys, Escape and the press outside.
 */
function NewMenu() {
  return (
    <Menu open={workspace.newMenu} onOpenChange={(open) => setNewMenu(open)} onAction={(kind) => setMakeView({ kind: "compose", type: kind as MakeKind, draft: "" })}>
      <Show when={workspace.newMenu}>
        <div class="absolute inset-0 z-10 animate-fade-in backdrop-blur-lg" />
      </Show>
      <MenuTrigger aria-label="Make something new" class={buttonClass(workspace.newMenu ? "secondary" : "brand", "icon-lg", "absolute end-4 bottom-4 z-20 rounded-full shadow-panel")}>
        <Icon class="size-5" name={workspace.newMenu ? "x" : "plus"} />
      </MenuTrigger>
      <MenuContent bare side="top" align="end" sideOffset={8} aria-label="Make something new">
        <For each={MAKE_KINDS}>
          {(kind, index) => (
            <MenuItem
              value={kind.kind}
              class="h-12 w-auto origin-right animate-pill-in gap-3 rounded-full bg-surface-popover py-0 ps-1.5 pe-6 text-heading font-header shadow-panel data-highlighted:bg-surface-popover data-highlighted:layers-1-fill-ghost-hover"
              style={{ "animation-delay": `calc(var(--tock-delay-stagger) * ${MAKE_KINDS.length - 1 - index()})` }}
            >
              <span class={cn("grid size-9 place-items-center rounded-full", TONE[kind.tone].chip)}>
                <Icon class={cn("size-4.5", TONE[kind.tone].ink)} name={kind.icon} />
              </span>
              {kind.kind}
            </MenuItem>
          )}
        </For>
      </MenuContent>
    </Menu>
  )
}

function MakePane() {
  const title = () => (workspace.make.kind === "home" ? "Make" : workspace.make.kind === "run" ? workspace.make.title : "")
  return (
    <div class="relative flex h-full flex-col">
      <PaneHeader title={title()} closeLabel="Close make" onClose={() => (workspace.make.kind === "home" ? closePane() : setMakeView({ kind: "home" }))} />
      <Switch>
        <Match when={workspace.make.kind === "compose" && workspace.make} keyed>
          {(view) => <MakeCompose type={view.type} title={view.title} draft={view.draft} />}
        </Match>
        <Match when={workspace.make.kind === "run" && workspace.make} keyed>
          {(view) => <MakeRun startedAt={view.startedAt} />}
        </Match>
        <Match when={true}>
          <MakeHome />
        </Match>
      </Switch>
      <Show when={workspace.make.kind === "home"}>
        <NewMenu />
      </Show>
    </div>
  )
}

/** Sessions, as Duet's (screen 20): ringed rows (New session; Claude's own computer), the empty state for your own
 * computers in secondary type with a secondary button, and when the list was last checked with Check again. */
function SessionsPane() {
  const [checked, setChecked] = createSignal(new Date())
  const row = "flex w-full items-center gap-3 rounded-xl px-4 py-2 text-start shadow-card-ring outline-none transition-[background-color] duration-fast hover:bg-fill-ghost-hover focus-visible:shadow-focus"
  return (
    <div class="flex h-full flex-col">
      <PaneHeader title="Sessions" closeLabel="Hide sessions" onClose={closePane} />
      <ScrollArea class="flex-1">
        <div class="flex flex-col px-3 pt-0.5">
          <Pressable class={row}>
            <span class="grid w-8 flex-none place-items-center text-secondary">
              <Icon class="size-5" name="plus" />
            </span>
            <span class="min-w-0 flex-1 text-body text-primary">New session</span>
          </Pressable>
          <h3 class="sr-only">Computers</h3>
          <div class="flex flex-col items-center gap-4 px-8 pt-19 pb-15 text-center">
            <h3 class="m-0 text-body font-control text-secondary">No computer of yours yet</h3>
            <p class="m-0 max-w-80 text-footnote text-secondary">You don’t need one: Claude works on its own computer, in the cloud. Add yours to see it here.</p>
            <Button size="sm" variant="secondary">
              Add a computer
            </Button>
          </div>
          <p class="m-0 flex items-center justify-between px-4 pb-7 text-footnote text-secondary">
            <span>Checked at {checked().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
            <Button size="sm" variant="ghost" onClick={() => setChecked(new Date())}>
              Check again
            </Button>
          </p>
          <div class={row}>
            <span class="grid w-8 flex-none place-items-center text-secondary">
              <Icon class="size-5" name="cloud" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="text-body text-primary">Claude’s own computer</span>
              <span class="text-footnote text-secondary">Always on</span>
            </span>
            <IconButton variant="ghost-muted" label="More for Claude’s own computer">
              <Icon class="size-5" name="dots-three" />
            </IconButton>
          </div>
        </div>
      </ScrollArea>
    </div>
  )
}

function FilePane() {
  const file = () => fixtureFiles.find((f) => f.id === workspace.file)
  return (
    <Show when={file()}>
      {(f) => (
        <div class="flex h-full flex-col">
          <div class="flex h-13 flex-none items-center gap-1.5 ps-2 pe-2.5">
            <IconButton label="Back" onClick={closePane}>
              <Icon class="size-4.5" name="caret-left" />
            </IconButton>
            <span class="min-w-0 flex-1 truncate text-heading text-primary">{f().name}</span>
            <span class="me-1.5 text-caption text-secondary">{f().meta}</span>
            <IconButton label="Download">
              <Icon name="download-simple" />
            </IconButton>
            <IconButton label="Close file" onClick={closePane}>
              <Icon class="size-5" name="x" />
            </IconButton>
          </div>
          <ScrollArea class="flex-1">
            <div class="grid place-items-center p-4">
              <FilePreview file={f()} large />
            </div>
          </ScrollArea>
        </div>
      )}
    </Show>
  )
}

/**
 * A page, as Duet's screen 24 opens one: a 49px header on the pane's surface (Back to Make, the page's title, Close) over
 * the page itself. Tock keeps no page bodies, so the fixtures hold the sample a page shows.
 */
function PagePane() {
  const page = () => [...workspace.makes, ...fixtureChanged].find((each) => each.id === workspace.page)
  return (
    <Show when={page()}>
      {(p) => {
        const body = () => fixturePageBodies[p().id]
        return (
          <div class="flex h-full flex-col">
            <div class="flex flex-none items-center gap-sm border-b bg-surface-1 px-2 pt-3 pb-2">
              <IconButton variant="ghost-muted" size="icon-sm" label="Back to Make" onClick={() => openPane("make")}>
                <Icon class="size-5" name="caret-left" />
              </IconButton>
              <h2 class="m-0 flex min-w-0 flex-1 items-center">
                <span class="min-h-control truncate px-[calc(var(--cds-pad-sm)+1px)] py-1 text-body font-control text-primary">{p().title}</span>
              </h2>
              <IconButton variant="ghost-muted" size="icon-xs" label="Close" onClick={closePane}>
                <Icon class="size-4" name="x" />
              </IconButton>
            </div>
            <ScrollArea class="flex-1">
              <article class="px-10 py-12">
                <h1 class="m-0 font-voice text-display font-normal text-primary">{p().title}</h1>
                <p class="mt-2 max-w-120 text-body text-secondary">{body()?.lede ?? `${p().type} · ${p().when}`}</p>
                <Show when={body()?.table}>
                  {(table) => (
                    <table class="mt-8 w-full max-w-160 border-collapse text-body">
                      <thead>
                        <tr>
                          <For each={table().head}>{(cell) => <th class="border-b py-2 pe-4 text-start font-medium text-secondary">{cell}</th>}</For>
                        </tr>
                      </thead>
                      <tbody>
                        <For each={table().rows}>
                          {(row) => (
                            <tr>
                              <For each={row}>{(cell) => <td class="border-b border-hairline py-2 pe-4 text-primary tabular-nums">{cell}</td>}</For>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  )}
                </Show>
              </article>
            </ScrollArea>
          </div>
        )
      }}
    </Show>
  )
}

/** The pane beside the chat, sized as Duet sizes each one. */
export function Panes() {
  /** Duet's pane width, against the chat region (the window less the rail): 699px, or less as the region narrows, always
   * leaving the chat 420px (or 324px at the least). A page opens wider: all but 420-560px of the region. */
  const want = () => (pane() === "page" || pane() === "file" ? "max(699px, calc(var(--region) - min(560px, max(420px, calc(var(--region) - 1096px)))))" : "699px")
  const width = () => `min(${want()}, max(calc(var(--region) - 420px), min(420px, max(calc(var(--region) - 360px), 252px))), calc(var(--region) - 324px))`
  createEffect(pane, () => setNewMenu(false))
  return (
    <Show when={pane()}>
      <aside
        data-tone="clay"
        class="relative flex min-h-0 flex-none flex-col border-s bg-surface-1 transition-[width] duration-base ease-snap in-data-narrow:hidden"
        style={{ "--region": sidebarOpen() ? "calc(100vw - var(--spacing-nav))" : "100vw", width: width() }}
        aria-label="Side pane"
      >
        <Switch>
          <Match when={pane() === "tasks"}>
            <TasksPane />
          </Match>
          <Match when={pane() === "make"}>
            <MakePane />
          </Match>
          <Match when={pane() === "sessions"}>
            <SessionsPane />
          </Match>
          <Match when={pane() === "file"}>
            <FilePane />
          </Match>
          <Match when={pane() === "page"}>
            <PagePane />
          </Match>
        </Switch>
      </aside>
    </Show>
  )
}
