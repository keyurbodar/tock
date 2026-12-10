import {
  Alert02Icon,
  ArrowLeft01Icon,
  CloudIcon,
  LinkSquare02Icon,
  Mail01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons"
import { useEffect, useMemo, useState } from "react"
import { AppIcon } from "~/components/ui/huge-icon"
import { useKikoAuth } from "~/lib/clerk"
import { startCloudflareOAuth } from "~/lib/cloudflare-onboarding"
import { cn } from "~/lib/utils"
import {
  useMcpServersQuery,
  useProviderOAuthStartMutation,
  useProviderOAuthStatusMutation,
  useProviderOAuthSubmitMutation,
  useProviderSetApiKeyMutation,
  useProvidersQuery,
  useSettingsUpdateMutation,
} from "~/state/queries"

const ONBOARDING_DONE_KEY = "kiko.onboarding.done.v1"

export function isOnboardingDone(): boolean {
  if (typeof window === "undefined") return true
  try {
    return window.localStorage.getItem(ONBOARDING_DONE_KEY) === "1"
  } catch {
    return false
  }
}

export function markOnboardingDone(): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(ONBOARDING_DONE_KEY, "1")
  } catch {
    // ignore storage errors
  }
}

interface OnboardingProviderOption {
  readonly id: string
  readonly name: string
  readonly subtitle: string
  readonly kind: "oauth" | "api_key"
  readonly placeholder?: string
}

const PLAN_PROVIDERS: readonly OnboardingProviderOption[] = [
  {
    id: "openai-codex",
    name: "ChatGPT",
    subtitle: "Your Plus or Pro plan",
    kind: "oauth",
  },
  {
    id: "anthropic",
    name: "Claude",
    subtitle: "Your Pro or Max plan",
    kind: "oauth",
  },
]

const API_KEY_PROVIDERS: readonly OnboardingProviderOption[] = [
  {
    id: "openrouter",
    name: "OpenRouter",
    subtitle: "Many providers behind one key",
    kind: "api_key",
    placeholder: "sk-or-v1-...",
  },
  {
    id: "opencode-go",
    name: "OpenCode Go",
    subtitle: "Fast OpenCode Go models with your key",
    kind: "api_key",
    placeholder: "Paste your OpenCode Go API key",
  },
]

const ONBOARDING_APPS = [
  { id: "x", name: "X", subtitle: "Post, reply and read mentions" },
  { id: "google", name: "Google Workspace", subtitle: "Gmail, Calendar and Drive" },
  { id: "notion", name: "Notion", subtitle: "Pages and databases" },
  { id: "telegram", name: "Telegram", subtitle: "Message Yuki from your phone" },
] as const

export interface OnboardingOverlayProps {
  readonly forceOpen?: boolean
  readonly onComplete?: () => void
  readonly onNavigateExplore?: () => void
}

function StepProgress({ step }: { readonly step: number }) {
  return (
    <div className="mb-[18px] flex items-center gap-3">
      <div className="flex flex-1 gap-1">
        {[0, 1, 2, 3].map((idx) => (
          <span
            key={idx}
            className={cn(
              "h-[3px] flex-1 rounded-[2px] transition-colors duration-base",
              idx <= step ? "[background:var(--yk-btn-primary)]" : "bg-control",
            )}
          />
        ))}
      </div>
      <span className="text-caption text-muted">{step + 1} of 4</span>
    </div>
  )
}

export function OnboardingOverlay({
  forceOpen = false,
  onComplete,
  onNavigateExplore,
}: OnboardingOverlayProps) {
  const { enabled, isLoaded, isSignedIn, backend, openSignIn } = useKikoAuth()
  const [dismissed, setDismissed] = useState(() => !forceOpen && isOnboardingDone())
  const [step, setStep] = useState(0)
  const [emailMode, setEmailMode] = useState(false)
  const [email, setEmail] = useState("")

  // Step 2 — live pi-ai provider auth state
  const [expandedProvider, setExpandedProvider] = useState<string | null>(null)
  const [apiKeyDraft, setApiKeyDraft] = useState("")
  const [providerError, setProviderError] = useState<string | null>(null)
  const [oauthFlow, setOauthFlow] = useState<{
    readonly flowId: string
    readonly providerId: string
    readonly authUrl?: string
    readonly instructions?: string
    readonly promptMessage?: string
    readonly promptPlaceholder?: string
  } | null>(null)
  const [oauthCode, setOauthCode] = useState("")

  // Step 4 — selected live model
  const [selectedModel, setSelectedModel] = useState<string | null>(null)
  const [waking, setWaking] = useState(false)
  const [cfConnecting, setCfConnecting] = useState(false)
  const [cfError, setCfError] = useState<string | null>(null)

  const shouldShow =
    forceOpen ||
    (!dismissed && enabled && isLoaded && (!isSignedIn || !backend))

  const canQueryBackend = Boolean(backend) || !enabled
  const providersQuery = useProvidersQuery(shouldShow && canQueryBackend && step >= 1)
  const mcpQuery = useMcpServersQuery()
  const setApiKeyMutation = useProviderSetApiKeyMutation()
  const oauthStartMutation = useProviderOAuthStartMutation()
  const oauthSubmitMutation = useProviderOAuthSubmitMutation()
  const oauthStatusMutation = useProviderOAuthStatusMutation()
  const updateSettingsMutation = useSettingsUpdateMutation()

  // Advance automatically from Step 1 once signed in AND Cloudflare backend is connected
  useEffect(() => {
    if (shouldShow && step === 0 && isSignedIn && backend) {
      setStep(1)
    }
  }, [shouldShow, step, isSignedIn, backend])

  // Poll active OAuth flow until pi-ai finishes login
  useEffect(() => {
    if (!oauthFlow) return
    let cancelled = false
    const timer = window.setInterval(() => {
      if (cancelled) return
      void oauthStatusMutation
        .mutateAsync(oauthFlow.flowId)
        .then((res) => {
          if (cancelled) return
          if (res.status === "completed") {
            setOauthFlow(null)
            setOauthCode("")
            setProviderError(null)
            void providersQuery.refetch()
          } else if (res.status === "failed") {
            setProviderError(res.error ?? "Sign-in did not complete. Please try again.")
            setOauthFlow(null)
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
          // keep polling transiently
        })
    }, 1800)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [oauthFlow, oauthStatusMutation, providersQuery])

  const connectedProviders = useMemo(() => {
    const map = new Map<string, { readonly connected: boolean; readonly authKind: string | null }>()
    for (const p of providersQuery.data ?? []) {
      map.set(p.id, { connected: p.configured, authKind: p.authType })
    }
    return map
  }, [providersQuery.data])

  const liveModels = useMemo(() => {
    const providers = providersQuery.data ?? []
    const connected = providers.filter((p) => p.configured && p.models.length > 0)
    const source = connected.length > 0 ? connected : providers.filter((p) => p.models.length > 0)
    return source.flatMap((p) =>
      p.models.slice(0, 6).map((m) => ({
        key: `${p.id}/${m.id}`,
        providerName: p.name,
        name: m.name,
        reasoning: m.reasoning,
      })),
    )
  }, [providersQuery.data])

  useEffect(() => {
    if (!selectedModel && liveModels.length > 0) {
      setSelectedModel(liveModels[0]!.key)
    }
  }, [liveModels, selectedModel])

  if (!shouldShow) return null

  const connectedMcpNames = new Set(
    (mcpQuery.data ?? [])
      .filter((s) => s.enabled)
      .map((s) => s.name.toLowerCase()),
  )

  const handleStartOAuth = async (providerId: string) => {
    setProviderError(null)
    setExpandedProvider(providerId)
    try {
      const res = await oauthStartMutation.mutateAsync(providerId)
      if (res.status === "completed") {
        setOauthFlow(null)
        void providersQuery.refetch()
        return
      }
      if (res.status === "failed") {
        setProviderError(res.error ?? "OAuth sign-in failed")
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
      setProviderError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSubmitOAuthPrompt = async () => {
    if (!oauthFlow || !oauthCode.trim()) return
    setProviderError(null)
    try {
      const res = await oauthSubmitMutation.mutateAsync({
        flowId: oauthFlow.flowId,
        value: oauthCode.trim(),
      })
      if (res.status === "completed") {
        setOauthFlow(null)
        setOauthCode("")
        void providersQuery.refetch()
      } else if (res.status === "failed") {
        setProviderError(res.error ?? "Invalid code")
      }
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSaveApiKey = async (providerId: string) => {
    const trimmed = apiKeyDraft.trim()
    if (!trimmed) {
      setProviderError("Paste an API key first.")
      return
    }
    setProviderError(null)
    try {
      await setApiKeyMutation.mutateAsync({ providerId, apiKey: trimmed })
      setApiKeyDraft("")
      setExpandedProvider(null)
    } catch (err) {
      setProviderError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleConnectCloudflare = async () => {
    setCfError(null)
    setCfConnecting(true)
    try {
      await startCloudflareOAuth()
    } catch (err) {
      setCfError(err instanceof Error ? err.message : String(err))
      setCfConnecting(false)
    }
  }

  const handleWakeYuki = async () => {
    setWaking(true)
    try {
      if (selectedModel && canQueryBackend) {
        await updateSettingsMutation.mutateAsync({ model: selectedModel })
      }
    } catch {
      // allow finishing even if default model save fails
    } finally {
      markOnboardingDone()
      setDismissed(true)
      setWaking(false)
      onComplete?.()
    }
  }

  return (
    <div
      data-onboarding-overlay=""
      className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-[6px]"
      style={{
        background:
          "radial-gradient(420px 300px at 50% 36%, color-mix(in srgb, var(--yk-a-400) 16%, transparent), transparent 70%), color-mix(in srgb, #000 38%, transparent)",
      }}
    >
      <div className="pointer-events-none fixed top-[22px] left-7 font-title text-heading text-primary">
        Yuki
      </div>

      <div className="relative mt-8 w-full max-w-[440px] rounded-[var(--yk-radius-modal)] bg-overlay shadow-modal">
        <img
          src="/brand/yuki-avatar.svg"
          alt="Yuki"
          className="pointer-events-none absolute -top-[58px] left-1/2 h-[104px] w-[104px] -translate-x-1/2 select-none"
        />

        <div className="px-7 pt-[58px] pb-6">
          <StepProgress step={step} />

          {step === 0 && (
            <div>
              <h1 className="m-0 font-title text-title font-normal text-primary">
                Meet Yuki.
              </h1>
              <p className="mt-1.5 mb-[22px] text-body text-secondary">
                {!isSignedIn
                  ? "She’s asleep for now. Sign in and she’ll start waking up."
                  : "Connect your Cloudflare account so Yuki runs privately on your own Worker and SQLite."}
              </p>

              {!isSignedIn ? (
                emailMode ? (
                  <div className="flex flex-col gap-2">
                    <label className="flex h-10 items-center rounded-[var(--yk-radius-pill)] bg-field px-3 transition-colors duration-base focus-within:bg-raised">
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && email.includes("@")) {
                            openSignIn({ email })
                          }
                        }}
                        placeholder="you@domain.com"
                        aria-label="Email"
                        className="w-full border-0 bg-transparent text-body text-primary placeholder:text-muted focus:outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={!email.includes("@")}
                      onClick={() => openSignIn({ email })}
                      className="inline-flex h-10 w-full cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 text-body font-medium text-white transition-colors duration-base [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)] disabled:cursor-default disabled:opacity-45"
                    >
                      Continue
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmailMode(false)}
                      className="inline-flex h-8 w-full cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 bg-transparent text-footnote font-medium text-primary transition-colors duration-base hover:bg-hover"
                    >
                      Other ways to sign in
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => openSignIn()}
                      className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-[var(--yk-radius-pill)] border-0 text-body font-medium text-white transition-colors duration-base [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)]"
                    >
                      Continue with Google
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmailMode(true)}
                      className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-[var(--yk-radius-pill)] border-0 bg-control text-body font-medium text-primary transition-colors duration-base hover:bg-control-hover"
                    >
                      <AppIcon icon={Mail01Icon} size={15} strokeWidth={1.5} />
                      Continue with email
                    </button>
                  </div>
                )
              ) : (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    disabled={cfConnecting}
                    onClick={() => void handleConnectCloudflare()}
                    className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-[var(--yk-radius-pill)] border-0 text-body font-medium text-white transition-colors duration-base [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)] disabled:cursor-default disabled:opacity-45"
                  >
                    <AppIcon icon={CloudIcon} size={16} strokeWidth={1.5} />
                    {cfConnecting ? "Redirecting to Cloudflare…" : "Connect Cloudflare backend"}
                  </button>
                  {cfError && (
                    <div className="flex items-start gap-2 rounded-[var(--yk-radius-card)] bg-field px-3 py-2 text-caption text-primary">
                      <AppIcon icon={Alert02Icon} size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-secondary" />
                      <span>{cfError}</span>
                    </div>
                  )}
                </div>
              )}

              <p className="mt-4 text-center text-caption text-muted">
                By continuing you agree to Yuki’s Terms and Privacy Policy.
              </p>
            </div>
          )}

          {step === 1 && (
            <div>
              <h1 className="m-0 font-title text-title font-normal text-primary">
                Where should she think?
              </h1>
              <p className="mt-1.5 mb-5 text-body text-secondary">
                Yuki runs on your own model account. Use a plan you already pay for, or an API key.
              </p>

              <div className="-mx-2.5 flex flex-col gap-0.5">
                <span className="mx-2.5 mb-1 text-caption text-muted">Use a plan you have</span>
                {PLAN_PROVIDERS.map((prov) => {
                  const isConnected = Boolean(connectedProviders.get(prov.id)?.connected)
                  const isPendingFlow = oauthFlow?.providerId === prov.id
                  return (
                    <div key={prov.id} className="flex flex-col">
                      <button
                        type="button"
                        onClick={() => void handleStartOAuth(prov.id)}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-[var(--yk-radius-card)] border-0 px-2.5 text-left transition-colors duration-base",
                          isConnected
                            ? "bg-selected [box-shadow:var(--yk-edge-top)] hover:bg-selected-hover"
                            : "bg-transparent hover:bg-hover",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-body font-medium text-primary">{prov.name}</span>
                          <span className="text-caption text-muted">{prov.subtitle}</span>
                        </div>
                        {isConnected ? (
                          <AppIcon icon={Tick02Icon} size={16} strokeWidth={1.5} className="text-[var(--yk-a-300)]" />
                        ) : (
                          <span className="text-caption text-secondary">
                            {isPendingFlow ? "Waiting…" : "Sign in"}
                          </span>
                        )}
                      </button>

                      {isPendingFlow && oauthFlow && (
                        <div className="mx-2.5 my-1.5 flex flex-col gap-2 rounded-[var(--yk-radius-card)] bg-field p-3">
                          {oauthFlow.instructions && (
                            <p className="m-0 text-caption text-secondary">{oauthFlow.instructions}</p>
                          )}
                          {oauthFlow.authUrl && (
                            <a
                              href={oauthFlow.authUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-caption font-medium text-primary no-underline hover:underline"
                            >
                              <AppIcon icon={LinkSquare02Icon} size={13} strokeWidth={1.5} />
                              Open sign-in page
                            </a>
                          )}
                          {oauthFlow.promptMessage && (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={oauthCode}
                                onChange={(e) => setOauthCode(e.target.value)}
                                placeholder={oauthFlow.promptPlaceholder || oauthFlow.promptMessage}
                                className="h-8 flex-1 rounded-[var(--yk-radius-pill)] border-0 bg-raised px-2.5 text-footnote text-primary placeholder:text-muted focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSubmitOAuthPrompt()}
                                className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 px-3 text-caption font-medium text-white [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)]"
                              >
                                Submit
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}

                <span className="mx-2.5 mt-2.5 mb-1 text-caption text-muted">Or an API key</span>
                {API_KEY_PROVIDERS.map((prov) => {
                  const isConnected = Boolean(connectedProviders.get(prov.id)?.connected)
                  const isExpanded = expandedProvider === prov.id
                  return (
                    <div key={prov.id} className="flex flex-col">
                      <button
                        type="button"
                        onClick={() => {
                          setProviderError(null)
                          setApiKeyDraft("")
                          setExpandedProvider(isExpanded ? null : prov.id)
                        }}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-[var(--yk-radius-card)] border-0 px-2.5 text-left transition-colors duration-base",
                          isConnected
                            ? "bg-selected [box-shadow:var(--yk-edge-top)] hover:bg-selected-hover"
                            : "bg-transparent hover:bg-hover",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="text-body font-medium text-primary">{prov.name}</span>
                          <span className="text-caption text-muted">{prov.subtitle}</span>
                        </div>
                        {isConnected && (
                          <AppIcon icon={Tick02Icon} size={16} strokeWidth={1.5} className="text-[var(--yk-a-300)]" />
                        )}
                      </button>

                      {isExpanded && (
                        <div className="mx-2.5 my-1.5 flex items-center gap-1.5 rounded-[var(--yk-radius-card)] bg-field p-2">
                          <input
                            type="password"
                            value={apiKeyDraft}
                            onChange={(e) => setApiKeyDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void handleSaveApiKey(prov.id)
                            }}
                            placeholder={prov.placeholder}
                            className="h-8 flex-1 rounded-[var(--yk-radius-pill)] border-0 bg-raised px-2.5 text-footnote text-primary placeholder:text-muted focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={setApiKeyMutation.isPending}
                            onClick={() => void handleSaveApiKey(prov.id)}
                            className="inline-flex h-8 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 px-3 text-caption font-medium text-white [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)] disabled:opacity-45"
                          >
                            {setApiKeyMutation.isPending ? "Checking…" : "Connect"}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              {providerError && (
                <div className="mt-3 flex items-start gap-2 rounded-[var(--yk-radius-card)] bg-field px-3 py-2 text-caption text-primary">
                  <AppIcon icon={Alert02Icon} size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-secondary" />
                  <span>{providerError}</span>
                </div>
              )}

              <div className="mt-[22px] flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(0)}
                  className="-ml-2 mr-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-[var(--yk-radius-pill)] border-0 bg-transparent px-2 text-caption font-medium text-secondary transition-colors duration-base hover:bg-hover hover:text-primary"
                >
                  <AppIcon icon={ArrowLeft01Icon} size={12} strokeWidth={1.5} />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex h-7 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 bg-transparent px-2.5 text-footnote font-medium text-primary transition-colors duration-base hover:bg-hover"
                >
                  Skip for now
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex h-[34px] cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 px-3.5 text-body font-medium text-white transition-colors duration-base [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)]"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div>
              <h1 className="m-0 font-title text-title font-normal text-primary">
                Where does she work?
              </h1>
              <p className="mt-1.5 mb-5 text-body text-secondary">
                Connect the apps Yuki works in. You can add more any time from Explore.
              </p>

              <div className="-mx-2.5 flex flex-col gap-0.5">
                {ONBOARDING_APPS.map((app) => {
                  const isConnected = Array.from(connectedMcpNames).some((n) => n.includes(app.id))
                  return (
                    <div
                      key={app.id}
                      className="flex min-h-12 items-center gap-3 rounded-[var(--yk-radius-card)] px-2.5 transition-colors duration-base hover:bg-hover"
                    >
                      <div className="flex min-w-0 flex-1 flex-col">
                        <span className="text-body font-medium text-primary">{app.name}</span>
                        <span className="text-caption text-muted">{app.subtitle}</span>
                      </div>
                      {isConnected ? (
                        <span className="inline-flex items-center gap-1.5 text-caption text-secondary">
                          <AppIcon icon={Tick02Icon} size={14} strokeWidth={1.5} className="text-[var(--yk-green)]" />
                          Connected
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            markOnboardingDone()
                            setDismissed(true)
                            onNavigateExplore?.()
                          }}
                          className="inline-flex h-6 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 bg-control px-2.5 text-caption font-medium text-primary transition-colors duration-base hover:bg-control-hover"
                        >
                          Connect
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>

              <div className="mt-[22px] flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="-ml-2 mr-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-[var(--yk-radius-pill)] border-0 bg-transparent px-2 text-caption font-medium text-secondary transition-colors duration-base hover:bg-hover hover:text-primary"
                >
                  <AppIcon icon={ArrowLeft01Icon} size={12} strokeWidth={1.5} />
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="inline-flex h-7 cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 bg-transparent px-2.5 text-footnote font-medium text-primary transition-colors duration-base hover:bg-hover"
                >
                  Skip for now
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="inline-flex h-[34px] cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 px-3.5 text-body font-medium text-white transition-colors duration-base [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)]"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div>
              <h1 className="m-0 font-title text-title font-normal text-primary">
                Choose how she thinks.
              </h1>
              <p className="mt-1.5 mb-5 text-body text-secondary">
                You can switch any time from the composer.
              </p>

              <div className="-mx-2.5 flex max-h-[240px] flex-col gap-0.5 overflow-y-auto">
                {liveModels.length > 0 ? (
                  liveModels.map((m) => {
                    const active = selectedModel === m.key
                    return (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => setSelectedModel(m.key)}
                        className={cn(
                          "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-[var(--yk-radius-card)] border-0 px-2.5 text-left transition-colors duration-base",
                          active
                            ? "bg-selected [box-shadow:var(--yk-edge-top)] hover:bg-selected-hover"
                            : "bg-transparent hover:bg-hover",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-body font-medium text-primary">{m.name}</span>
                          <span className="truncate text-caption text-muted">
                            {m.providerName}{m.reasoning ? " — reasoning" : ""}
                          </span>
                        </div>
                        {active && (
                          <AppIcon icon={Tick02Icon} size={16} strokeWidth={1.5} className="shrink-0 text-[var(--yk-a-300)]" />
                        )}
                      </button>
                    )
                  })
                ) : (
                  <p className="px-2.5 py-4 text-footnote text-muted">
                    No provider connected yet. You can connect a model account anytime in Settings.
                  </p>
                )}
              </div>

              <div className="mt-[22px] flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="-ml-2 mr-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-[var(--yk-radius-pill)] border-0 bg-transparent px-2 text-caption font-medium text-secondary transition-colors duration-base hover:bg-hover hover:text-primary"
                >
                  <AppIcon icon={ArrowLeft01Icon} size={12} strokeWidth={1.5} />
                  Back
                </button>
                <button
                  type="button"
                  disabled={waking}
                  onClick={() => void handleWakeYuki()}
                  className="inline-flex h-[34px] cursor-pointer items-center justify-center rounded-[var(--yk-radius-pill)] border-0 px-4 text-body font-medium text-white transition-colors duration-base [background:var(--yk-btn-primary)] hover:[background:var(--yk-btn-primary-hover)] disabled:opacity-45"
                >
                  {waking ? "Waking Yuki…" : "Wake Yuki up"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
