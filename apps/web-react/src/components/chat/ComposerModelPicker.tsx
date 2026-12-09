import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { Check, Search } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger, toast } from "~/components/ui"
import { cn } from "~/lib/utils"
import {
  setThreadModelOverride,
  useSessionById,
  useThreadModelOverride,
} from "~/state/app-store"
import {
  useModelsQuery,
  useSessionConfigureMutation,
  useSettingsQuery,
  type ModelListEntry,
} from "~/state/queries"

const PROVIDER_LABELS: Readonly<Record<string, string>> = {
  opencode: "OpenCode",
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  openrouter: "OpenRouter",
}

const THINKING_TRIGGER_LABELS: Readonly<Record<string, string>> = {
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
}

const THINKING_PILL_LABELS: Readonly<Record<string, string>> = {
  off: "Off",
  minimal: "Min",
  low: "Low",
  medium: "Med",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
}

interface SessionConfigShape {
  readonly model?: string
  readonly thinkingLevel?: string
}

function readSessionConfig(meta: unknown): SessionConfigShape | null {
  if (!meta || typeof meta !== "object" || !("config" in meta)) return null
  const config = meta.config
  if (!config || typeof config !== "object") return null
  const model = "model" in config && typeof config.model === "string" ? config.model : undefined
  const thinkingLevel =
    "thinkingLevel" in config && typeof config.thinkingLevel === "string"
      ? config.thinkingLevel
      : undefined
  if (!model && !thinkingLevel) return null
  return { model, thinkingLevel }
}

function modelSpecOf(model: ModelListEntry): string {
  return `${model.provider}/${model.id}`
}

function formatProviderLabel(provider: string): string {
  const known = PROVIDER_LABELS[provider.toLowerCase()]
  if (known) return known
  return provider.length > 0 ? provider[0]!.toUpperCase() + provider.slice(1) : provider
}

function formatModelFallbackName(spec: string): string {
  const trimmed = spec.trim()
  if (!trimmed) return "Model"
  const slash = trimmed.indexOf("/")
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed
}

function formatThinkingTrigger(level: string, supported: readonly string[]): string | null {
  if (!level || level === "off" || supported.length === 0) return null
  if (!supported.includes(level)) return null
  return (
    THINKING_TRIGGER_LABELS[level] ??
    (level.length > 0 ? level[0]!.toUpperCase() + level.slice(1) : null)
  )
}

function formatThinkingPill(level: string): string {
  return (
    THINKING_PILL_LABELS[level] ??
    (level.length > 0 ? level[0]!.toUpperCase() + level.slice(1) : level)
  )
}

function isUnknownThreadError(err: unknown): boolean {
  if (err && typeof err === "object") {
    if ("code" in err && err.code === "unknown_thread") return true
    if ("message" in err && typeof err.message === "string" && err.message.includes("unknown_thread")) {
      return true
    }
  }
  return err instanceof Error && err.message.includes("unknown_thread")
}

interface ProviderGroup {
  readonly provider: string
  readonly label: string
  readonly items: readonly { readonly model: ModelListEntry; readonly flatIndex: number }[]
}

export const ComposerModelPicker = memo(function ComposerModelPicker({
  sessionId,
}: {
  readonly sessionId: string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeIndex, setActiveIndex] = useState(0)

  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  const { data: models = [] } = useModelsQuery()
  const { data: settings } = useSettingsQuery()
  const session = useSessionById(sessionId)
  const override = useThreadModelOverride(sessionId)
  const sessionConfigure = useSessionConfigureMutation()

  const sessionConfig = useMemo(() => readSessionConfig(session?.meta), [session?.meta])

  const activeModelSpec =
    override?.model || sessionConfig?.model || settings?.model || ""
  const activeThinking =
    override?.thinkingLevel || sessionConfig?.thinkingLevel || ""

  const selectedModel = useMemo(() => {
    if (!activeModelSpec) return undefined
    return (
      models.find((m) => modelSpecOf(m) === activeModelSpec) ??
      models.find((m) => m.id === activeModelSpec)
    )
  }, [models, activeModelSpec])

  const modelLabel = selectedModel?.name || formatModelFallbackName(activeModelSpec)
  const thinkingLabel = useMemo(
    () => formatThinkingTrigger(activeThinking, selectedModel?.thinkingLevels ?? []),
    [activeThinking, selectedModel],
  )

  const filteredModels = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return models
    return models.filter(
      (m) =>
        m.name.toLowerCase().includes(needle) ||
        m.id.toLowerCase().includes(needle) ||
        m.provider.toLowerCase().includes(needle) ||
        formatProviderLabel(m.provider).toLowerCase().includes(needle),
    )
  }, [models, query])

  const groups = useMemo<readonly ProviderGroup[]>(() => {
    const byProvider = new Map<string, { model: ModelListEntry; flatIndex: number }[]>()
    filteredModels.forEach((model, flatIndex) => {
      let bucket = byProvider.get(model.provider)
      if (!bucket) {
        bucket = []
        byProvider.set(model.provider, bucket)
      }
      bucket.push({ model, flatIndex })
    })
    return Array.from(byProvider.entries()).map(([provider, items]) => ({
      provider,
      label: formatProviderLabel(provider),
      items,
    }))
  }, [filteredModels])

  useEffect(() => {
    if (!open) {
      setQuery("")
      return
    }
    const selectedIdx = filteredModels.findIndex(
      (m) => selectedModel && modelSpecOf(m) === modelSpecOf(selectedModel),
    )
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0)
    const frame = requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  useEffect(() => {
    setActiveIndex((prev) => {
      if (filteredModels.length === 0) return 0
      return Math.min(prev, filteredModels.length - 1)
    })
  }, [filteredModels.length])

  useEffect(() => {
    if (!open) return
    itemRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" })
  }, [activeIndex, open])

  const persistConfiguration = useCallback(
    (nextModel: string | undefined, nextThinking: string | undefined) => {
      if (!session) return
      sessionConfigure.mutate(
        {
          sessionId,
          ...(nextModel ? { model: nextModel } : {}),
          ...(nextThinking ? { thinkingLevel: nextThinking } : {}),
        },
        {
          onError: (err) => {
            if (isUnknownThreadError(err)) return
            toast.error(
              "Couldn’t update model",
              err instanceof Error ? err.message : String(err),
            )
          },
        },
      )
    },
    [session, sessionConfigure, sessionId],
  )

  const handleSelectModel = useCallback(
    (model: ModelListEntry) => {
      const nextSpec = modelSpecOf(model)
      const nextThinking =
        activeThinking && model.thinkingLevels.includes(activeThinking)
          ? activeThinking
          : undefined
      setThreadModelOverride(sessionId, {
        model: nextSpec,
        thinkingLevel: nextThinking,
      })
      persistConfiguration(nextSpec, nextThinking)
      setOpen(false)
    },
    [activeThinking, persistConfiguration, sessionId],
  )

  const handleSelectThinking = useCallback(
    (level: string) => {
      const nextModel = selectedModel ? modelSpecOf(selectedModel) : activeModelSpec || undefined
      setThreadModelOverride(sessionId, {
        ...(nextModel ? { model: nextModel } : {}),
        thinkingLevel: level,
      })
      persistConfiguration(nextModel, level)
    },
    [activeModelSpec, persistConfiguration, selectedModel, sessionId],
  )

  const handleSearchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "ArrowDown") {
        event.preventDefault()
        if (filteredModels.length === 0) return
        setActiveIndex((prev) => (prev + 1) % filteredModels.length)
      } else if (event.key === "ArrowUp") {
        event.preventDefault()
        if (filteredModels.length === 0) return
        setActiveIndex((prev) => (prev - 1 + filteredModels.length) % filteredModels.length)
      } else if (event.key === "Enter") {
        event.preventDefault()
        const picked = filteredModels[activeIndex]
        if (picked) handleSelectModel(picked)
      } else if (event.key === "Escape") {
        event.preventDefault()
        setOpen(false)
      }
    },
    [activeIndex, filteredModels, handleSelectModel],
  )

  const showThinkingBar = Boolean(selectedModel && selectedModel.thinkingLevels.length > 0)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        data-composer-model-picker=""
        aria-label="Select model and thinking level"
        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-footnote transition-colors duration-fast hover:bg-fill-ghost-hover focus-visible:shadow-focus focus-visible:outline-none aria-expanded:bg-fill-ghost-hover"
      >
        <span className="max-w-44 truncate text-primary">{modelLabel}</span>
        {thinkingLabel ? <span className="text-secondary">{thinkingLabel}</span> : null}
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        padding="none"
        className="w-[300px] overflow-hidden rounded-xl border border-hairline bg-surface-popover p-1.5 shadow-lg"
      >
        <div className="flex items-center gap-1.5 border-b border-hairline px-2 pb-1.5">
          <Search className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search models…"
            aria-label="Search models"
            className="h-7 w-full min-w-0 bg-transparent text-base text-primary outline-none placeholder:text-muted pointer-fine:text-footnote"
          />
        </div>

        <div
          role="listbox"
          aria-label="Available models"
          className="tk-scroll mt-1 max-h-[280px] overflow-y-auto"
        >
          {groups.length === 0 ? (
            <div className="px-2 py-6 text-center text-footnote text-muted">No models found</div>
          ) : (
            groups.map((group, groupIndex) => (
              <div key={group.provider} className={cn(groupIndex > 0 && "mt-1.5")}>
                <div className="px-2 py-1 text-2xs font-medium tracking-wide text-muted uppercase">
                  {group.label}
                </div>
                {group.items.map(({ model, flatIndex }) => {
                  const spec = modelSpecOf(model)
                  const isSelected = Boolean(
                    selectedModel
                      ? modelSpecOf(selectedModel) === spec
                      : activeModelSpec === spec || activeModelSpec === model.id,
                  )
                  const isHighlighted = flatIndex === activeIndex
                  return (
                    <button
                      key={spec}
                      ref={(el) => {
                        itemRefs.current[flatIndex] = el
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => handleSelectModel(model)}
                      className={cn(
                        "flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border-0 bg-transparent px-2 text-left text-footnote transition-colors duration-fast outline-none",
                        isSelected
                          ? "bg-fill-ghost-selected text-primary"
                          : isHighlighted
                            ? "bg-fill-ghost-hover text-primary"
                            : "text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                      )}
                    >
                      <span className="min-w-0 truncate">{model.name}</span>
                      {isSelected ? (
                        <Check className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                      ) : model.reasoning ? (
                        <span
                          className="size-1.5 shrink-0 rounded-full bg-fill-accent/60"
                          title="Supports reasoning"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        {showThinkingBar && selectedModel ? (
          <div className="mt-1.5 flex items-center justify-between gap-2 border-t border-hairline px-1 pt-1.5">
            <span className="shrink-0 text-2xs text-muted">Thinking</span>
            <div className="flex flex-wrap items-center justify-end gap-0.5">
              {selectedModel.thinkingLevels.map((level) => {
                const isActive =
                  activeThinking === level || (!activeThinking && level === "off")
                return (
                  <button
                    key={level}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleSelectThinking(level)}
                    className={cn(
                      "h-6 cursor-pointer rounded-md border-0 px-1.5 text-2xs transition-colors duration-fast outline-none focus-visible:shadow-focus",
                      isActive
                        ? "bg-fill-ghost-selected font-medium text-primary"
                        : "bg-transparent text-secondary hover:bg-fill-ghost-hover hover:text-primary",
                    )}
                  >
                    {formatThinkingPill(level)}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
})
