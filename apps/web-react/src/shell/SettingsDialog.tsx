import { CURRENT_RELEASE, KIKO_API } from "@kiko/protocol"
import {
  Alert02Icon,
  Cancel01Icon,
  CloudIcon,
  Copy01Icon,
  CpuIcon,
  Download01Icon,
  FlashIcon,
  Key01Icon,
  LinkSquare02Icon,
  MagicWand01Icon,
  Search01Icon,
  Settings02Icon,
  Tick02Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"
import { useEffect, useMemo, useRef, useState } from "react"
import { toast } from "~/components/ui"
import { AppIcon } from "~/components/ui/huge-icon"
import { backendFetch } from "~/lib/backend-config"
import { useKikoAuth } from "~/lib/clerk"
import {
  deployCloudflareBackend,
  disconnectBackend,
  startCloudflareOAuth,
} from "~/lib/cloudflare-onboarding"
import { applyTheme, getStoredTheme, type YukiTheme } from "~/lib/theme"
import { cn } from "~/lib/utils"
import {
  useProviderDisconnectMutation,
  useProviderOAuthStartMutation,
  useProviderOAuthStatusMutation,
  useProviderOAuthSubmitMutation,
  useProviderSetApiKeyMutation,
  useProvidersQuery,
  useSettingsQuery,
  useSettingsUpdateMutation,
} from "~/state/queries"
import { clearOnboardingDone } from "./OnboardingOverlay"
import { useWorkspaceStore, type SettingsSectionId } from "~/state/workspace-store"

interface NavItem {
  readonly id: SettingsSectionId
  readonly label: string
  readonly icon: typeof Settings02Icon
  readonly keywords: string
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "general",
    label: "General",
    icon: Settings02Icon,
    keywords: "theme appearance lighter moss density quiet hours morning brief timezone heartbeat memory composer",
  },
  {
    id: "models",
    label: "Models and providers",
    icon: CpuIcon,
    keywords: "providers models api key oauth chatgpt claude openrouter opencode go picker default",
  },
  {
    id: "account",
    label: "Account and backend",
    icon: CloudIcon,
    keywords: "account clerk cloudflare worker backend version update r2 storage disconnect sign out",
  },
  {
    id: "maintenance",
    label: "Maintenance",
    icon: Wrench01Icon,
    keywords: "backup export cache reload diagnostics reset onboarding",
  },
  {
    id: "labs",
    label: "Labs",
    icon: MagicWand01Icon,
    keywords: "experiments beta preview labs",
  },
]

const LABS_STORAGE_KEY = "kiko.labs.v1"

interface LabsState {
  readonly liveVisualStreaming: boolean
  readonly proactiveRoutineHints: boolean
  readonly compactTranscriptMode: boolean
}

function readLabsState(): LabsState {
  if (typeof window === "undefined") {
    return {
      liveVisualStreaming: true,
      proactiveRoutineHints: false,
      compactTranscriptMode: false,
    }
  }
  try {
    const parsed = JSON.parse(window.localStorage.getItem(LABS_STORAGE_KEY) || "{}") as Partial<LabsState>
    return {
      liveVisualStreaming: parsed.liveVisualStreaming ?? true,
      proactiveRoutineHints: Boolean(parsed.proactiveRoutineHints),
      compactTranscriptMode: Boolean(parsed.compactTranscriptMode),
    }
  } catch {
    return {
      liveVisualStreaming: true,
      proactiveRoutineHints: false,
      compactTranscriptMode: false,
    }
  }
}

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  readonly checked: boolean
  readonly onChange: (next: boolean) => void
  readonly label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-block h-5 w-[34px] shrink-0 cursor-pointer rounded-full border-0 p-0 transition-colors duration-base",
        checked ? "[background:var(--yk-switch-on)]" : "[background:var(--yk-switch-off)]",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 block size-4 rounded-full transition-[left] duration-base",
          checked
            ? "left-4 [background:var(--yk-switch-knob-on)]"
            : "left-0.5 [background:var(--yk-switch-knob-off)]",
        )}
      />
    </button>
  )
}

export function SettingsDialog() {
  const open = useWorkspaceStore((s) => s.settingsOpen)
  const section = useWorkspaceStore((s) => s.settingsSection)
  const setSettingsOpen = useWorkspaceStore((s) => s.setSettingsOpen)
  const openSettings = useWorkspaceStore((s) => s.openSettings)

  const { enabled: authEnabled, isSignedIn, userName, userEmail, backend, getToken, signOut } =
    useKikoAuth()

  const [navSearch, setNavSearch] = useState("")
  const [theme, setThemeState] = useState<YukiTheme>(() => getStoredTheme())
  const [labs, setLabs] = useState<LabsState>(() => readLabsState())

  // Models & Providers tab state
  const [modelsTab, setModelsTab] = useState<"providers" | "defaults" | "picker">("providers")
  const [providerSearch, setProviderSearch] = useState("")
  const [providerFilter, setProviderFilter] = useState<"all" | "connected" | "plans" | "keys">("all")
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState("")
  const [providerFeedback, setProviderFeedback] = useState<{
    readonly kind: "error" | "ok"
    readonly text: string
  } | null>(null)
  const [oauthFlow, setOauthFlow] = useState<{
    readonly flowId: string
    readonly providerId: string
    readonly authUrl?: string
    readonly instructions?: string
    readonly promptMessage?: string
    readonly promptPlaceholder?: string
  } | null>(null)
  const [oauthPromptValue, setOauthPromptValue] = useState("")

  // Account & backend upgrade state
  const [upgrading, setUpgrading] = useState(false)
  const [upgradeError, setUpgradeError] = useState<string | null>(null)
  const [needsCfReconnect, setNeedsCfReconnect] = useState(false)

  const settingsQuery = useSettingsQuery()
  const updateSettings = useSettingsUpdateMutation()
  const providersQuery = useProvidersQuery(open)
  const setApiKeyMutation = useProviderSetApiKeyMutation()
  const oauthStartMutation = useProviderOAuthStartMutation()
  const oauthSubmitMutation = useProviderOAuthSubmitMutation()
  const oauthStatusMutation = useProviderOAuthStatusMutation()
  const disconnectProviderMutation = useProviderDisconnectMutation()

  // Close on Escape
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        setSettingsOpen(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, setSettingsOpen])

  // Poll active OAuth flow while dialog is open (keyed strictly by open + flowId)
  const settingsOAuthFlowId = oauthFlow?.flowId ?? null
  const pollOAuthStatusRef = useRef(oauthStatusMutation.mutateAsync)
  pollOAuthStatusRef.current = oauthStatusMutation.mutateAsync
  const refetchProvidersRef = useRef(providersQuery.refetch)
  refetchProvidersRef.current = providersQuery.refetch

  useEffect(() => {
    if (!open || !settingsOAuthFlowId) return
    let cancelled = false
    const timer = window.setInterval(() => {
      if (cancelled) return
      void pollOAuthStatusRef
        .current(settingsOAuthFlowId)
        .then((res) => {
          if (cancelled) return
          if (res.status === "completed") {
            setOauthFlow(null)
            setOauthPromptValue("")
            setProviderFeedback({ kind: "ok", text: "Connected and synced with model picker." })
            void refetchProvidersRef.current()
          } else if (res.status === "failed") {
            setOauthFlow(null)
            setProviderFeedback({
              kind: "error",
              text: res.error ?? "OAuth sign-in failed. Try again.",
            })
          } else if (res.status === "awaiting_input" && res.prompt?.message) {
            setOauthFlow((cur) =>
              cur
                ? {
                    ...cur,
                    promptMessage: res.prompt?.message,
                    promptPlaceholder: res.prompt?.placeholder,
                  }
                : null,
            )
          }
        })
        .catch(() => {
          // ignore transient poll failure
        })
    }, 1800)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [open, settingsOAuthFlowId])

  const allProviders = useMemo(() => providersQuery.data ?? [], [providersQuery.data])
  const connectedCount = useMemo(
    () => allProviders.filter((p) => p.configured).length,
    [allProviders],
  )

  const filteredProviders = useMemo(() => {
    const q = providerSearch.trim().toLowerCase()
    return allProviders.filter((p) => {
      if (providerFilter === "connected" && !p.configured) return false
      if (providerFilter === "plans" && !p.supportsOAuth) return false
      if (providerFilter === "keys" && !p.supportsApiKey) return false
      if (q && !p.name.toLowerCase().includes(q) && !p.id.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [allProviders, providerSearch, providerFilter])

  const activeProvider = useMemo(() => {
    if (selectedProviderId) {
      const found = allProviders.find((p) => p.id === selectedProviderId)
      if (found) return found
    }
    return filteredProviders[0] ?? allProviders[0] ?? null
  }, [allProviders, filteredProviders, selectedProviderId])

  const connectedModels = useMemo(() => {
    return allProviders
      .filter((p) => p.configured)
      .flatMap((p) =>
        p.models.map((m) => ({
          key: `${p.id}/${m.id}`,
          providerId: p.id,
          providerName: p.name,
          id: m.id,
          name: m.name,
          reasoning: m.reasoning,
        })),
      )
  }, [allProviders])

  if (!open) return null

  const filteredNav = NAV_ITEMS.filter((item) => {
    const q = navSearch.trim().toLowerCase()
    if (!q) return true
    return item.label.toLowerCase().includes(q) || item.keywords.includes(q)
  })

  const currentNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0]!
  const settings = settingsQuery.data ?? {}
  const maxSubagents = settings.maxSubagents ?? 4
  const displayUser = userName || "Local user"
  const userInitial = displayUser.charAt(0).toUpperCase()

  const handleSelectTheme = (next: YukiTheme) => {
    setThemeState(next)
    applyTheme(next)
  }

  const handleToggleLab = (key: keyof LabsState, next: boolean) => {
    const updated = { ...labs, [key]: next }
    setLabs(updated)
    try {
      window.localStorage.setItem(LABS_STORAGE_KEY, JSON.stringify(updated))
    } catch {
      // ignore
    }
  }

  const handleSaveProviderKey = async (providerId: string) => {
    const key = apiKeyInput.trim()
    if (!key) {
      setProviderFeedback({ kind: "error", text: "Enter an API key first." })
      return
    }
    setProviderFeedback(null)
    try {
      const res = await setApiKeyMutation.mutateAsync({ providerId, apiKey: key })
      setApiKeyInput("")
      setProviderFeedback({
        kind: "ok",
        text: `Validated and connected (${res.modelCount} models synced).`,
      })
    } catch (err) {
      setProviderFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const handleStartProviderOAuth = async (providerId: string) => {
    setProviderFeedback(null)
    try {
      const res = await oauthStartMutation.mutateAsync(providerId)
      if (res.status === "completed") {
        setOauthFlow(null)
        setProviderFeedback({ kind: "ok", text: "Connected." })
        void providersQuery.refetch()
        return
      }
      if (res.status === "failed") {
        setProviderFeedback({ kind: "error", text: res.error ?? "OAuth sign-in failed." })
        return
      }
      setOauthFlow({
        flowId: res.flowId,
        providerId,
        authUrl: res.authUrl ?? undefined,
        instructions: res.instructions ?? undefined,
        promptMessage: res.prompt?.message,
        promptPlaceholder: res.prompt?.placeholder,
      })
      if (res.authUrl) {
        window.open(res.authUrl, "_blank", "noopener,noreferrer")
      }
    } catch (err) {
      setProviderFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const handleSubmitOAuthCode = async () => {
    if (!oauthFlow || !oauthPromptValue.trim()) return
    setProviderFeedback(null)
    try {
      const res = await oauthSubmitMutation.mutateAsync({
        flowId: oauthFlow.flowId,
        value: oauthPromptValue.trim(),
      })
      if (res.status === "completed") {
        setOauthFlow(null)
        setOauthPromptValue("")
        setProviderFeedback({ kind: "ok", text: "Connected and synced." })
        void providersQuery.refetch()
      } else if (res.status === "failed") {
        setProviderFeedback({ kind: "error", text: res.error ?? "Code rejected." })
      }
    } catch (err) {
      setProviderFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const handleDisconnectProvider = async (providerId: string) => {
    setProviderFeedback(null)
    try {
      await disconnectProviderMutation.mutateAsync(providerId)
      setProviderFeedback({ kind: "ok", text: "Disconnected." })
    } catch (err) {
      setProviderFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const handleUpgradeBackend = async () => {
    setUpgradeError(null)
    setNeedsCfReconnect(false)
    setUpgrading(true)
    try {
      const token = await getToken()
      if (!token) throw new Error("Sign in to update your backend.")
      await deployCloudflareBackend(token, {
        cfAccessToken: "",
        accountId: backend?.cfAccountId ?? "",
        workerName: backend?.workerName ?? undefined,
      })
      toast.info("Backend updated. Reloading to finish…")
      window.setTimeout(() => window.location.reload(), 600)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes("cf_reconnect_required")) {
        setNeedsCfReconnect(true)
        setUpgradeError("Cloudflare sign-in expired. Reconnect to push the update.")
      } else {
        setUpgradeError(msg)
      }
    } finally {
      setUpgrading(false)
    }
  }

  const handleExportBackup = async () => {
    try {
      const res = await backendFetch(KIKO_API.backupExport())
      if (!res.ok) throw new Error(`Backup export failed (${res.status})`)
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `yuki-backup-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(url)
      toast.info("Backup downloaded.")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not download backup.")
    }
  }

  const handleCopyDiagnostics = async () => {
    const payload = {
      appVersion: CURRENT_RELEASE.version,
      backendVersion: backend?.deployedVersion ?? "local",
      backendOrigin: backend?.backendOrigin ?? window.location.origin,
      r2Enabled: Boolean(backend?.r2Enabled),
      connectedProviders: allProviders.filter((p) => p.configured).map((p) => p.id),
      activeModel: settings.model ?? null,
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
      toast.info("Diagnostics copied.")
    } catch {
      toast.error("Clipboard unavailable.")
    }
  }

  return (
    <div
      data-settings-dialog=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setSettingsOpen(false)
      }}
    >
      <div
        role="dialog"
        aria-label="Settings"
        className="flex h-[min(780px,88vh)] w-[min(1120px,94vw)] overflow-hidden rounded-[var(--yk-radius-panel)] bg-raised shadow-modal"
      >
        {/* Left Navigation Rail */}
        <aside className="flex w-[252px] shrink-0 flex-col bg-page px-2.5 py-3">
          <label className="mb-2.5 flex h-8 items-center gap-2 rounded-[var(--yk-radius-pill)] bg-control px-2.5 text-muted">
            <AppIcon icon={Search01Icon} size={14} strokeWidth={1.5} />
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder="Search settings"
              aria-label="Search settings"
              className="min-w-0 flex-1 border-0 bg-transparent text-footnote text-primary placeholder:text-muted focus:outline-none"
            />
          </label>

          <nav className="flex flex-col gap-0.5">
            {filteredNav.map((item) => {
              const active = item.id === section
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openSettings(item.id)}
                  className={cn(
                    "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-[var(--yk-radius-card)] border-0 px-2.5 text-left text-body transition-colors duration-base",
                    active
                      ? "bg-selected text-primary [box-shadow:var(--yk-edge-top)]"
                      : "bg-transparent text-primary hover:bg-hover",
                  )}
                >
                  <AppIcon
                    icon={item.icon}
                    size={16}
                    strokeWidth={1.5}
                    className="shrink-0 text-secondary"
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              )
            })}
            {filteredNav.length === 0 && (
              <p className="mx-2.5 my-2 text-footnote text-muted">No settings match.</p>
            )}
          </nav>

          <div className="mt-auto flex items-center gap-2.5 px-2.5 py-2">
            <span className="grid size-[26px] shrink-0 place-items-center rounded-full bg-[var(--yk-a-500)] text-caption font-medium text-white">
              {userInitial}
            </span>
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-footnote font-medium text-primary">{displayUser}</span>
              <span className="text-caption text-muted">Yuki {CURRENT_RELEASE.version}</span>
            </div>
          </div>
        </aside>

        {/* Right Main Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-2.5 pr-3.5 pl-10">
            <span className="flex-1 text-body text-secondary">
              Settings
              <span className="mx-2 text-muted">/</span>
              <span className="font-medium text-primary">{currentNav.label}</span>
            </span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              aria-label="Close settings"
              className="grid size-7 cursor-pointer place-items-center rounded-[var(--yk-radius-pill)] border-0 bg-transparent text-secondary transition-colors duration-base hover:bg-hover hover:text-primary"
            >
              <AppIcon icon={Cancel01Icon} size={16} strokeWidth={1.5} />
            </button>
          </header>

          {/* GENERAL */}
          {section === "general" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="max-w-[680px] px-10 pt-3 pb-16">
                <section className="mt-4">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">
                    Appearance
                  </h3>
                  <div className="flex items-center gap-8 py-3.5">
                    <div className="min-w-0 flex-1">
                      <span className="block text-body font-medium text-primary">Theme</span>
                      <p className="mt-0.5 mb-0 text-footnote text-secondary">
                        Lighter is the default. Moss is the original green-grey.
                      </p>
                    </div>
                  </div>
                  <div className="mt-1 mb-2 flex gap-4">
                    {(
                      [
                        { id: "lighter" as const, label: "Lighter", bg: "#141414", btn: "#6C6098" },
                        { id: "moss" as const, label: "Moss", bg: "#1B1C1A", btn: "#C0607A" },
                      ] as const
                    ).map((t) => {
                      const on = theme === t.id
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => handleSelectTheme(t.id)}
                          className={cn(
                            "flex cursor-pointer flex-col gap-2 rounded-[var(--yk-radius-modal)] border-0 p-2 text-left transition-colors duration-base",
                            on
                              ? "bg-selected [box-shadow:var(--yk-edge-top)]"
                              : "bg-transparent hover:bg-hover",
                          )}
                        >
                          <span
                            className="flex h-[116px] w-[196px] overflow-hidden rounded-[var(--yk-radius-card)]"
                            style={{ background: t.bg }}
                          >
                            <span
                              className="flex w-14 flex-col gap-1.5 px-1.5 py-2.5 brightness-110"
                              style={{ background: t.bg }}
                            >
                              <span className="h-1.5 rounded-[2px] bg-white/12" />
                              <span className="h-1.5 rounded-[2px] bg-white/12" />
                              <span className="h-1.5 rounded-[2px] bg-white/12" />
                            </span>
                            <span className="flex flex-1 flex-col gap-1.5 px-3 py-3.5">
                              <span className="h-1.5 w-4/5 rounded-[2px] bg-white/14" />
                              <span className="h-1.5 w-3/5 rounded-[2px] bg-white/14" />
                              <span
                                className="mt-auto h-3.5 w-11 self-end rounded-[2px]"
                                style={{ background: t.btn }}
                              />
                            </span>
                          </span>
                          <span className="flex items-center justify-between px-0.5 text-footnote font-medium text-primary">
                            {t.label}
                            {on && (
                              <AppIcon
                                icon={Tick02Icon}
                                size={14}
                                strokeWidth={1.5}
                                className="text-[var(--yk-a-300)]"
                              />
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>

                <section className="mt-10">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">
                    Yuki’s day
                  </h3>
                  <p className="mt-0 mb-4 max-w-[560px] text-footnote text-secondary">
                    When she stays quiet, when she briefs you, and how she reads the clock. Routines
                    follow the same time zone.
                  </p>

                  <div className="mb-3 flex flex-wrap gap-2">
                    <label className="inline-flex h-8 items-center gap-1.5 rounded-[var(--yk-radius-pill)] bg-control px-2.5 text-footnote">
                      <span className="text-muted">Quiet from</span>
                      <input
                        type="time"
                        value={settings.quietHoursStart ?? "23:00"}
                        onChange={(e) =>
                          updateSettings.mutate({ quietHoursStart: e.target.value || null })
                        }
                        className="border-0 bg-transparent text-footnote text-primary focus:outline-none"
                      />
                    </label>
                    <label className="inline-flex h-8 items-center gap-1.5 rounded-[var(--yk-radius-pill)] bg-control px-2.5 text-footnote">
                      <span className="text-muted">until</span>
                      <input
                        type="time"
                        value={settings.quietHoursEnd ?? "08:00"}
                        onChange={(e) =>
                          updateSettings.mutate({ quietHoursEnd: e.target.value || null })
                        }
                        className="border-0 bg-transparent text-footnote text-primary focus:outline-none"
                      />
                    </label>
                    <label className="inline-flex h-8 items-center gap-1.5 rounded-[var(--yk-radius-pill)] bg-control px-2.5 text-footnote">
                      <span className="text-muted">Morning brief</span>
                      <input
                        type="time"
                        value={settings.morningBriefTime ?? "08:30"}
                        onChange={(e) =>
                          updateSettings.mutate({ morningBriefTime: e.target.value || null })
                        }
                        className="border-0 bg-transparent text-footnote text-primary focus:outline-none"
                      />
                    </label>
                    <span className="inline-flex h-8 items-center gap-1.5 rounded-[var(--yk-radius-pill)] bg-control px-2.5 text-footnote text-primary">
                      <span className="text-muted">Time zone</span>
                      {settings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone}
                    </span>
                  </div>

                  <div className="flex items-center gap-8 py-3.5">
                    <div className="min-w-0 flex-1">
                      <span className="block text-body font-medium text-primary">
                        Check in on her own
                      </span>
                      <p className="mt-0.5 mb-0 text-footnote text-secondary">
                        Every 30 minutes Yuki looks at your accounts and only speaks up if something
                        needs you. Never during quiet hours.
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={Boolean(settings.proactiveHeartbeat ?? true)}
                      onChange={(next) => updateSettings.mutate({ proactiveHeartbeat: next })}
                      label="Check in on her own"
                    />
                  </div>

                  <div className="flex items-center gap-8 py-3.5">
                    <div className="min-w-0 flex-1">
                      <span className="block text-body font-medium text-primary">
                        Helpers at once
                      </span>
                      <p className="mt-0.5 mb-0 text-footnote text-secondary">
                        How many subagents Yuki can run in parallel for research and routines.
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                        <button
                          key={n}
                          type="button"
                          aria-label={`${n} helpers`}
                          onClick={() => updateSettings.mutate({ maxSubagents: n })}
                          className={cn(
                            "h-[22px] w-2.5 cursor-pointer rounded-[2px] border-0 p-0 transition-opacity duration-fast hover:opacity-85",
                            n <= maxSubagents ? "[background:var(--yk-btn-primary)]" : "bg-control-hover",
                          )}
                        />
                      ))}
                      <span className="w-6 text-right text-footnote font-medium tabular-nums text-primary">
                        {maxSubagents}
                      </span>
                    </div>
                  </div>
                </section>

                <section className="mt-10">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">
                    Memory
                  </h3>
                  <div className="flex items-center gap-8 py-3.5">
                    <div className="min-w-0 flex-1">
                      <span className="block text-body font-medium text-primary">Pause memory</span>
                      <p className="mt-0.5 mb-0 text-footnote text-secondary">
                        Yuki stops learning new things. What she knows stays until you forget it.
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={Boolean(settings.memoryPaused)}
                      onChange={(next) => updateSettings.mutate({ memoryPaused: next })}
                      label="Pause memory"
                    />
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* MODELS AND PROVIDERS — Tabs + List & Detail synced directly to pi-ai */}
          {section === "models" && (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex shrink-0 gap-1 px-10 pt-1 pb-2.5">
                <button
                  type="button"
                  onClick={() => setModelsTab("providers")}
                  className={cn(
                    "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[var(--yk-radius-card)] border-0 px-3 text-footnote transition-colors duration-base",
                    modelsTab === "providers"
                      ? "bg-selected text-primary [box-shadow:var(--yk-edge-top)]"
                      : "bg-transparent text-secondary hover:bg-hover",
                  )}
                >
                  Providers
                  <span className="text-caption text-muted">{connectedCount} connected</span>
                </button>
                <button
                  type="button"
                  onClick={() => setModelsTab("defaults")}
                  className={cn(
                    "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[var(--yk-radius-card)] border-0 px-3 text-footnote transition-colors duration-base",
                    modelsTab === "defaults"
                      ? "bg-selected text-primary [box-shadow:var(--yk-edge-top)]"
                      : "bg-transparent text-secondary hover:bg-hover",
                  )}
                >
                  Defaults
                </button>
                <button
                  type="button"
                  onClick={() => setModelsTab("picker")}
                  className={cn(
                    "inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[var(--yk-radius-card)] border-0 px-3 text-footnote transition-colors duration-base",
                    modelsTab === "picker"
                      ? "bg-selected text-primary [box-shadow:var(--yk-edge-top)]"
                      : "bg-transparent text-secondary hover:bg-hover",
                  )}
                >
                  Model picker
                  <span className="text-caption text-muted">{connectedModels.length} synced</span>
                </button>
              </div>

              {modelsTab === "providers" && (
                <div className="flex min-h-0 flex-1">
                  {/* Left provider list */}
                  <div className="flex w-[328px] shrink-0 flex-col gap-2.5 pt-1 pr-5 pl-10">
                    <label className="flex h-[34px] shrink-0 items-center gap-2 rounded-[var(--yk-radius-pill)] bg-field px-2.5 text-muted">
                      <AppIcon icon={Search01Icon} size={14} strokeWidth={1.5} />
                      <input
                        type="text"
                        value={providerSearch}
                        onChange={(e) => setProviderSearch(e.target.value)}
                        placeholder={`Search ${allProviders.length} providers`}
                        aria-label="Search providers"
                        className="min-w-0 flex-1 border-0 bg-transparent text-footnote text-primary placeholder:text-muted focus:outline-none"
                      />
                      {providerSearch && (
                        <button
                          type="button"
                          aria-label="Clear search"
                          onClick={() => setProviderSearch("")}
                          className="grid size-5 cursor-pointer place-items-center rounded-[var(--yk-radius-control)] border-0 bg-transparent text-muted hover:bg-control-hover hover:text-primary"
                        >
                          <AppIcon icon={Cancel01Icon} size={12} strokeWidth={1.5} />
                        </button>
                      )}
                    </label>

                    <div className="inline-flex shrink-0 gap-0.5 self-start rounded-[var(--yk-radius-card)] bg-control p-0.5">
                      {(
                        [
                          { id: "all", label: "All" },
                          { id: "connected", label: "Connected" },
                          { id: "plans", label: "Plans" },
                          { id: "keys", label: "Keys" },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setProviderFilter(f.id)}
                          className={cn(
                            "inline-flex h-[22px] cursor-pointer items-center rounded-[var(--yk-radius-pill)] border-0 px-2 text-caption transition-colors duration-fast",
                            providerFilter === f.id
                              ? "bg-selected-hover text-primary [box-shadow:var(--yk-edge-top)]"
                              : "bg-transparent text-secondary hover:text-primary",
                          )}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="-mx-2.5 min-h-0 flex-1 overflow-y-auto pr-2 pb-6">
                      {providersQuery.isLoading ? (
                        <p className="mx-2.5 my-4 text-footnote text-muted">Loading providers…</p>
                      ) : filteredProviders.length === 0 ? (
                        <p className="mx-2.5 my-4 text-footnote text-muted">
                          No providers match this filter.
                        </p>
                      ) : (
                        filteredProviders.map((prov) => {
                          const selected = activeProvider?.id === prov.id
                          return (
                            <button
                              key={prov.id}
                              type="button"
                              onClick={() => {
                                setSelectedProviderId(prov.id)
                                setApiKeyInput("")
                                setProviderFeedback(null)
                              }}
                              className={cn(
                                "flex h-[42px] w-full cursor-pointer items-center gap-2.5 rounded-[var(--yk-radius-card)] border-0 px-2.5 text-left transition-colors duration-base",
                                selected
                                  ? "bg-selected [box-shadow:var(--yk-edge-top)]"
                                  : "bg-transparent hover:bg-hover",
                              )}
                            >
                              <span className="grid size-[18px] shrink-0 place-items-center rounded-[var(--yk-radius-control)] bg-control text-badge font-medium text-secondary">
                                {prov.name.charAt(0).toUpperCase()}
                              </span>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate text-footnote font-medium text-primary">
                                  {prov.name}
                                </span>
                                <span className="truncate text-badge text-muted">
                                  {prov.configured
                                    ? `${prov.authType === "oauth" ? "Plan" : "API key"} (${prov.modelCount})`
                                    : prov.supportsOAuth
                                      ? "Plan or API key"
                                      : "API key"}
                                </span>
                              </span>
                              {prov.configured && (
                                <span className="size-[7px] shrink-0 rounded-full bg-[var(--yk-green)]" />
                              )}
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>

                  {/* Right provider detail */}
                  <div className="min-w-0 flex-1 overflow-y-auto px-7 pt-1.5 pb-12">
                    {activeProvider ? (
                      <div className="flex max-w-[540px] flex-col gap-6">
                        <div className="flex items-start gap-3.5">
                          <span className="grid size-8 shrink-0 place-items-center rounded-[var(--yk-radius-card)] bg-control text-body font-medium text-primary">
                            {activeProvider.name.charAt(0).toUpperCase()}
                          </span>
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="font-title text-heading font-normal text-primary">
                              {activeProvider.name}
                            </span>
                            <span className="text-footnote text-secondary">
                              {activeProvider.configured
                                ? `Connected via ${activeProvider.authType === "oauth" ? "OAuth plan" : "API key"} — ${activeProvider.modelCount} live models`
                                : `${activeProvider.modelCount} models available from pi-ai`}
                            </span>
                          </div>
                          {activeProvider.configured && (
                            <button
                              type="button"
                              disabled={disconnectProviderMutation.isPending}
                              onClick={() => void handleDisconnectProvider(activeProvider.id)}
                              className="inline-flex h-7 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 bg-control px-2.5 text-caption font-medium text-primary hover:bg-control-hover disabled:opacity-45"
                            >
                              Disconnect
                            </button>
                          )}
                        </div>

                        {providerFeedback && (
                          <div className="flex items-start gap-2 rounded-[var(--yk-radius-card)] bg-field px-3 py-2.5 text-footnote text-primary">
                            <AppIcon
                              icon={providerFeedback.kind === "ok" ? Tick02Icon : Alert02Icon}
                              size={15}
                              strokeWidth={1.5}
                              className={cn(
                                "mt-0.5 shrink-0",
                                providerFeedback.kind === "ok"
                                  ? "text-[var(--yk-green)]"
                                  : "text-[var(--yk-amber)]",
                              )}
                            />
                            <span>{providerFeedback.text}</span>
                          </div>
                        )}

                        {activeProvider.supportsOAuth && (
                          <div className="flex flex-col gap-2.5">
                            <span className="text-body font-medium text-primary">
                              Sign in with your plan
                            </span>
                            <p className="m-0 text-footnote text-secondary">
                              Uses live pi-ai OAuth. Tokens refresh automatically in your Vault.
                            </p>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={oauthStartMutation.isPending}
                                onClick={() => void handleStartProviderOAuth(activeProvider.id)}
                                className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--yk-radius-pill)] border-0 px-3.5 text-footnote font-medium text-white [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)] disabled:opacity-45"
                              >
                                <AppIcon icon={FlashIcon} size={14} strokeWidth={1.5} />
                                {activeProvider.configured && activeProvider.authType === "oauth"
                                  ? "Reconnect plan"
                                  : `Sign in to ${activeProvider.name}`}
                              </button>
                            </div>

                            {oauthFlow && oauthFlow.providerId === activeProvider.id && (
                              <div className="flex flex-col gap-2 rounded-[var(--yk-radius-card)] bg-field p-3">
                                {oauthFlow.instructions && (
                                  <p className="m-0 text-caption text-secondary">
                                    {oauthFlow.instructions}
                                  </p>
                                )}
                                {oauthFlow.authUrl && (
                                  <a
                                    href={oauthFlow.authUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1.5 text-caption font-medium text-[var(--yk-a-300)] no-underline hover:underline"
                                  >
                                    <AppIcon icon={LinkSquare02Icon} size={13} strokeWidth={1.5} />
                                    Open sign-in page
                                  </a>
                                )}
                                {oauthFlow.promptMessage && (
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="text"
                                      value={oauthPromptValue}
                                      onChange={(e) => setOauthPromptValue(e.target.value)}
                                      placeholder={
                                        oauthFlow.promptPlaceholder || oauthFlow.promptMessage
                                      }
                                      className="h-8 flex-1 rounded-[var(--yk-radius-pill)] border-0 bg-raised px-2.5 text-footnote text-primary placeholder:text-muted focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => void handleSubmitOAuthCode()}
                                      className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 px-3 text-caption font-medium text-white [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)]"
                                    >
                                      Submit
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {activeProvider.supportsApiKey && (
                          <div className="flex flex-col gap-2.5">
                            <span className="text-body font-medium text-primary">API key</span>
                            <p className="m-0 text-footnote text-secondary">
                              Validated live against {activeProvider.name} before saving to your
                              encrypted Vault. Invalid keys are rejected immediately.
                            </p>
                            <div className="flex items-center gap-2">
                              <input
                                type="password"
                                value={apiKeyInput}
                                onChange={(e) => setApiKeyInput(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    void handleSaveProviderKey(activeProvider.id)
                                  }
                                }}
                                placeholder={`Paste ${activeProvider.name} API key`}
                                className="h-9 flex-1 rounded-[var(--yk-radius-pill)] border-0 bg-field px-3 font-mono text-footnote text-primary placeholder:text-muted focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={setApiKeyMutation.isPending}
                                onClick={() => void handleSaveProviderKey(activeProvider.id)}
                                className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--yk-radius-pill)] border-0 px-3.5 text-footnote font-medium text-white [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)] disabled:opacity-45"
                              >
                                <AppIcon icon={Key01Icon} size={14} strokeWidth={1.5} />
                                {setApiKeyMutation.isPending ? "Validating…" : "Save key"}
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-col gap-2">
                          <span className="text-body font-medium text-primary">
                            Available models ({activeProvider.models.length})
                          </span>
                          <div className="-mx-2.5 flex flex-col gap-0.5">
                            {activeProvider.models.slice(0, 20).map((m) => (
                              <div
                                key={m.id}
                                className="flex h-9 items-center justify-between rounded-[var(--yk-radius-card)] px-2.5 hover:bg-hover"
                              >
                                <span className="truncate text-footnote text-primary">
                                  {m.name}
                                </span>
                                <span className="font-mono text-badge text-muted">{m.id}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="text-footnote text-muted">Select a provider to configure.</p>
                    )}
                  </div>
                </div>
              )}

              {modelsTab === "defaults" && (
                <div className="min-h-0 flex-1 overflow-y-auto px-10 pt-3 pb-12">
                  <div className="flex max-w-[560px] flex-col gap-6">
                    <div className="flex flex-col gap-2">
                      <span className="text-caption text-muted">Default chat model</span>
                      <select
                        value={settings.model ?? ""}
                        onChange={(e) =>
                          updateSettings.mutate({ model: e.target.value || null })
                        }
                        className="h-11 rounded-[var(--yk-radius-pill)] border-0 bg-field px-3.5 text-body text-primary focus:outline-none"
                      >
                        <option value="">Auto (best available)</option>
                        {connectedModels.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.providerName} — {m.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="text-caption text-muted">
                        Background &amp; routine model
                      </span>
                      <select
                        value={settings.backgroundModel ?? ""}
                        onChange={(e) =>
                          updateSettings.mutate({ backgroundModel: e.target.value || null })
                        }
                        className="h-11 rounded-[var(--yk-radius-pill)] border-0 bg-field px-3.5 text-body text-primary focus:outline-none"
                      >
                        <option value="">Same as chat model</option>
                        {connectedModels.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.providerName} — {m.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {modelsTab === "picker" && (
                <div className="min-h-0 flex-1 overflow-y-auto px-10 pt-3 pb-12">
                  <div className="flex max-w-[560px] flex-col gap-2">
                    <p className="mt-0 mb-2 text-footnote text-secondary">
                      The composer model picker stays in direct sync with your connected pi-ai
                      providers.
                    </p>
                    {connectedModels.length === 0 ? (
                      <p className="text-footnote text-muted">
                        Connect a provider in the Providers tab to populate the model picker.
                      </p>
                    ) : (
                      connectedModels.map((m) => (
                        <div
                          key={m.key}
                          className="flex h-10 items-center justify-between rounded-[var(--yk-radius-card)] px-2.5 hover:bg-hover"
                        >
                          <span className="truncate text-body text-primary">{m.name}</span>
                          <span className="text-caption text-muted">{m.providerName}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ACCOUNT AND BACKEND */}
          {section === "account" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="max-w-[680px] px-10 pt-3 pb-16">
                <section className="mt-4">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">You</h3>
                  <div className="my-3.5 flex items-center gap-3.5">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--yk-a-500)] text-body font-medium text-white">
                      {userInitial}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="text-body font-medium text-primary">{displayUser}</span>
                      <span className="text-footnote text-secondary">
                        {userEmail || (authEnabled ? "Not signed in" : "Single-tenant mode")}
                      </span>
                    </div>
                    {authEnabled && isSignedIn && (
                      <button
                        type="button"
                        onClick={() => void signOut()}
                        className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 bg-control px-3 text-footnote font-medium text-primary hover:bg-control-hover"
                      >
                        Sign out
                      </button>
                    )}
                  </div>
                </section>

                <section className="mt-10">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">
                    Your backend
                  </h3>
                  <p className="mt-0 mb-4 text-footnote text-secondary">
                    Yuki runs on a private Cloudflare Worker and SQLite Durable Object inside your
                    own account.
                  </p>

                  <div className="mb-4 flex items-center justify-between rounded-[var(--yk-radius-modal)] bg-control p-4">
                    <div className="flex flex-col gap-1">
                      <span className="flex items-center gap-2 text-body font-medium text-primary">
                        <span className="size-2 rounded-full bg-[var(--yk-green)]" />
                        {backend?.workerName || "kiko-backend"}
                      </span>
                      <span className="font-mono text-caption text-secondary">
                        {backend?.backendOrigin || window.location.origin}
                      </span>
                      <span className="text-caption text-muted">
                        Version {backend?.deployedVersion ?? CURRENT_RELEASE.version}
                        {backend?.updateAvailable && backend?.latestVersion
                          ? ` — ${backend.latestVersion} available`
                          : " — up to date"}
                      </span>
                    </div>

                    {authEnabled && backend && (
                      <button
                        type="button"
                        disabled={upgrading}
                        onClick={() => void handleUpgradeBackend()}
                        className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 px-3.5 text-footnote font-medium text-white [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)] disabled:opacity-45"
                      >
                        {upgrading ? "Updating…" : "Update backend"}
                      </button>
                    )}
                  </div>

                  {upgradeError && (
                    <div className="mb-4 flex items-center justify-between gap-3 rounded-[var(--yk-radius-card)] bg-field px-3.5 py-2.5 text-footnote text-primary">
                      <span className="flex items-center gap-2">
                        <AppIcon icon={Alert02Icon} size={15} strokeWidth={1.5} className="text-[var(--yk-amber)]" />
                        {upgradeError}
                      </span>
                      {needsCfReconnect && (
                        <button
                          type="button"
                          onClick={() => void startCloudflareOAuth()}
                          className="inline-flex h-7 cursor-pointer items-center rounded-[var(--yk-radius-pill)] border-0 px-2.5 text-caption font-medium text-white [background:var(--yk-btn-primary)]"
                        >
                          Reconnect Cloudflare
                        </button>
                      )}
                    </div>
                  )}

                  {authEnabled && backend && (
                    <button
                      type="button"
                      onClick={async () => {
                        const token = await getToken()
                        if (!token) return
                        await disconnectBackend(token)
                        toast.info("Backend disconnected.")
                      }}
                      className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 bg-control px-3 text-footnote font-medium text-secondary hover:bg-control-hover hover:text-primary"
                    >
                      Disconnect backend
                    </button>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* MAINTENANCE */}
          {section === "maintenance" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="max-w-[680px] px-10 pt-3 pb-16">
                <section className="mt-4">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">
                    Backup
                  </h3>
                  <p className="mt-0 mb-3 text-footnote text-secondary">
                    Download a full JSON archive of your chats, memory, and routines.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleExportBackup()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--yk-radius-pill)] border-0 bg-control px-3.5 text-footnote font-medium text-primary hover:bg-control-hover"
                  >
                    <AppIcon icon={Download01Icon} size={14} strokeWidth={1.5} />
                    Download backup
                  </button>
                </section>

                <section className="mt-10">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">
                    Diagnostics
                  </h3>
                  <div className="my-3.5 grid grid-cols-[140px_1fr] gap-x-4 gap-y-2 rounded-[var(--yk-radius-modal)] bg-page p-4 text-footnote">
                    <span className="text-secondary">App version</span>
                    <code className="font-mono text-caption text-primary">
                      {CURRENT_RELEASE.version}
                    </code>
                    <span className="text-secondary">Backend</span>
                    <code className="truncate font-mono text-caption text-primary">
                      {backend?.backendOrigin ?? window.location.origin}
                    </code>
                    <span className="text-secondary">Providers</span>
                    <code className="font-mono text-caption text-primary">
                      {connectedCount} connected ({connectedModels.length} models)
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyDiagnostics()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--yk-radius-pill)] border-0 bg-control px-3.5 text-footnote font-medium text-primary hover:bg-control-hover"
                  >
                    <AppIcon icon={Copy01Icon} size={14} strokeWidth={1.5} />
                    Copy diagnostics
                  </button>
                </section>

                <section className="mt-10">
                  <h3 className="m-0 mb-1 font-title text-heading font-normal text-primary">
                    This browser
                  </h3>
                  <p className="mt-0 mb-3 text-footnote text-secondary">
                    Clear cached UI state and reload a fresh bundle without touching your backend
                    data.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void caches
                          ?.keys()
                          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
                          .finally(() => window.location.reload())
                      }}
                      className="inline-flex h-8 cursor-pointer items-center rounded-[var(--yk-radius-pill)] border-0 bg-control px-3.5 text-footnote font-medium text-primary hover:bg-control-hover"
                    >
                      Clear browser cache &amp; reload
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearOnboardingDone()
                        window.location.reload()
                      }}
                      className="inline-flex h-8 cursor-pointer items-center rounded-[var(--yk-radius-pill)] border-0 bg-control px-3.5 text-footnote font-medium text-secondary hover:bg-control-hover hover:text-primary"
                    >
                      Restart onboarding
                    </button>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* LABS */}
          {section === "labs" && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="max-w-[680px] px-10 pt-3 pb-16">
                <div className="mt-4 flex items-start gap-3.5 rounded-[var(--yk-radius-modal)] bg-[color-mix(in_srgb,var(--yk-a-500)_12%,transparent)] p-4">
                  <AppIcon
                    icon={MagicWand01Icon}
                    size={20}
                    strokeWidth={1.5}
                    className="mt-0.5 shrink-0 text-[var(--yk-a-300)]"
                  />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-body font-medium text-primary">
                      Early experiments
                    </span>
                    <span className="text-footnote text-secondary">
                      Try features while we polish them. Everything here can be turned off safely at
                      any time.
                    </span>
                  </div>
                </div>

                <div className="mt-5 flex flex-col">
                  <div className="flex items-start gap-4 py-4">
                    <div className="flex flex-1 flex-col gap-0.5">
                      <span className="text-body font-medium text-primary">
                        Live OpenUI visual streaming
                      </span>
                      <span className="text-footnote text-secondary">
                        Stream charts, tables, and interactive cards token-by-token as Yuki thinks.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={labs.liveVisualStreaming}
                      onChange={(next) => handleToggleLab("liveVisualStreaming", next)}
                      label="Live OpenUI visual streaming"
                    />
                  </div>

                  <div className="flex items-start gap-4 py-4">
                    <div className="flex flex-1 flex-col gap-0.5">
                      <span className="text-body font-medium text-primary">
                        Proactive routine suggestions
                      </span>
                      <span className="text-footnote text-secondary">
                        Let Yuki suggest one-click routines when she notices repeated tasks.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={labs.proactiveRoutineHints}
                      onChange={(next) => handleToggleLab("proactiveRoutineHints", next)}
                      label="Proactive routine suggestions"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
