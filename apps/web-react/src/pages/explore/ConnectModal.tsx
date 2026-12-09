import { ArrowUpRight, KeyRound, Layers, Plug } from "lucide-react"
import { type FormEvent, type ReactElement, useEffect, useState } from "react"
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  Input,
  toast,
} from "~/components/ui"
import { cn } from "~/lib/utils"
import {
  type ManagedHubSpec,
  useMcpConnectOAuthMutation,
  useMcpUpsertMutation,
  useVaultSetMutation,
} from "~/state/queries"
import {
  ItemIcon,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
} from "./explore-shared"

export type ConnectModalMode = "oauth" | "headers" | "hub"

export interface ConnectModalProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly managedHubs?: readonly ManagedHubSpec[]
  readonly initialMode?: ConnectModalMode
  readonly initialHubId?: string
  readonly initialName?: string
  readonly initialUrl?: string
}

const DEFAULT_MANAGED_HUBS: readonly ManagedHubSpec[] = [
  {
    id: "composio",
    name: "Composio",
    description: "Managed OAuth & 250+ app connectors via a single MCP endpoint",
    docsUrl: "https://docs.composio.dev",
    urlPlaceholder: "https://mcp.composio.dev/...",
    authMode: "headers",
  },
  {
    id: "monid",
    name: "Monid",
    description: "Unified MCP hub for enterprise SaaS & workspace tools",
    docsUrl: "https://monid.ai",
    urlPlaceholder: "https://mcp.monid.ai/...",
    authMode: "oauth",
  },
  {
    id: "flovia",
    name: "Flovia",
    description: "Managed connector hub with automatic token refresh",
    docsUrl: "https://flovia.io",
    urlPlaceholder: "https://mcp.flovia.io/...",
    authMode: "oauth",
  },
]

function toSecretKeyName(serverName: string): string {
  const slug = serverName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
  return `MCP_${slug || "CUSTOM"}_API_KEY`
}

export function ConnectModal({
  open,
  onOpenChange,
  managedHubs,
  initialMode = "oauth",
  initialHubId,
  initialName = "",
  initialUrl = "",
}: ConnectModalProps): ReactElement {
  const hubs = managedHubs && managedHubs.length > 0 ? managedHubs : DEFAULT_MANAGED_HUBS

  const [mode, setMode] = useState<ConnectModalMode>(initialMode)
  const [selectedHubId, setSelectedHubId] = useState<string>(initialHubId ?? hubs[0]?.id ?? "composio")
  const [name, setName] = useState(initialName)
  const [url, setUrl] = useState(initialUrl)
  const [headerName, setHeaderName] = useState("Authorization")
  const [headerPrefix, setHeaderPrefix] = useState("Bearer ")
  const [secretValue, setSecretValue] = useState("")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const connectOAuth = useMcpConnectOAuthMutation()
  const upsertMcp = useMcpUpsertMutation()
  const vaultSet = useVaultSetMutation()

  const activeHub = hubs.find((h) => h.id === selectedHubId) ?? hubs[0]

  useEffect(() => {
    if (!open) return
    setMode(initialMode)
    setSelectedHubId(initialHubId ?? hubs[0]?.id ?? "composio")
    setName(initialName)
    setUrl(initialUrl)
    setHeaderName("Authorization")
    setHeaderPrefix("Bearer ")
    setSecretValue("")
    setErrorMessage(null)
  }, [open, initialMode, initialHubId, initialName, initialUrl, hubs])

  const isSubmitting = connectOAuth.isPending || upsertMcp.isPending || vaultSet.isPending

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)

    const resolvedName = (mode === "hub" ? name.trim() || activeHub?.name || "" : name.trim())
    const resolvedUrl = url.trim()

    if (!resolvedName) {
      setErrorMessage("Enter a connector name.")
      return
    }
    if (!resolvedUrl) {
      setErrorMessage("Enter a remote MCP endpoint URL.")
      return
    }

    try {
      const useOAuth =
        mode === "oauth" || (mode === "hub" && !secretValue.trim() && activeHub?.authMode === "oauth")

      if (useOAuth) {
        const res = await connectOAuth.mutateAsync({
          name: resolvedName,
          url: resolvedUrl,
          callbackHost: window.location.origin,
        })
        if (res && typeof res === "object" && "authUrl" in res && typeof res.authUrl === "string") {
          window.open(res.authUrl, "_blank", "noopener,noreferrer")
          toast.info(`Continue OAuth sign-in for ${resolvedName} in the opened tab.`)
        } else {
          toast.success(`Connected ${resolvedName}`)
        }
        onOpenChange(false)
        return
      }

      const headers: Record<string, string> = {}
      const trimmedSecret = secretValue.trim()
      if (trimmedSecret) {
        const secretKey = toSecretKeyName(resolvedName)
        await vaultSet.mutateAsync({
          name: secretKey,
          value: trimmedSecret,
          description: `API key for MCP connector ${resolvedName}`,
        })
        const keyHeader = headerName.trim() || "Authorization"
        headers[keyHeader] = `${headerPrefix}${`{{secret:${secretKey}}}`}`
      }

      await upsertMcp.mutateAsync({
        name: resolvedName,
        url: resolvedUrl,
        authMode: "headers",
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
      })
      toast.success(`Connected ${resolvedName}`)
      onOpenChange(false)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to connect MCP server.")
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-[484px]">
        <DialogHeader>
          <DialogTitle className="font-title font-normal text-title">
            Connect to Yuki
          </DialogTitle>
          <DialogDescription>
            Connect a remote MCP server with OAuth, an API key, or a managed connector hub.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)}>
          <DialogPanel className="space-y-4">
            <div className="grid grid-cols-3 rounded-[8px] bg-fill-ghost-hover p-0.5 text-footnote">
              {(
                [
                  { id: "oauth", label: "OAuth (DCR)", icon: Plug },
                  { id: "headers", label: "API Key", icon: KeyRound },
                  { id: "hub", label: "Managed Hub", icon: Layers },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setMode(id)
                    setErrorMessage(null)
                  }}
                  className={cn(
                    "flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-[7px] text-footnote text-secondary transition-colors duration-fast ease-out hover:text-primary",
                    mode === id && "bg-fill-ghost-selected text-primary shadow-card-ring",
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {mode === "hub" ? (
              <div className="space-y-2">
                {hubs.map((hub) => {
                  const selected = hub.id === selectedHubId
                  return (
                    <button
                      key={hub.id}
                      type="button"
                      onClick={() => {
                        setSelectedHubId(hub.id)
                        if (!name.trim() || hubs.some((h) => h.name === name.trim())) {
                          setName(hub.name)
                        }
                      }}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-3.5 rounded-[12px] bg-fill-ghost-hover px-3.5 py-3 text-left transition-colors duration-fast ease-out hover:bg-fill-ghost-selected",
                        selected && "bg-fill-ghost-selected shadow-card-ring",
                      )}
                    >
                      <ItemIcon name={hub.name} slug={hub.id} kind="connector" size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-body text-primary">
                          <span>{hub.name}</span>
                          <a
                            href={hub.docsUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-0.5 text-caption text-tint-blue underline underline-offset-2"
                          >
                            <span>Docs</span>
                            <ArrowUpRight className="size-3" />
                          </a>
                        </div>
                        <div className="mt-0.5 text-footnote text-secondary">
                          {hub.description}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : null}

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-footnote text-secondary" htmlFor="connect-name">
                  Connector name
                </label>
                <Input
                  id="connect-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={mode === "hub" ? activeHub?.name ?? "Composio" : "e.g. Linear"}
                  className="text-base pointer-fine:text-body"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-footnote text-secondary" htmlFor="connect-url">
                  MCP endpoint URL
                </label>
                <Input
                  id="connect-url"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder={
                    mode === "hub"
                      ? activeHub?.urlPlaceholder ?? "https://mcp.composio.dev/..."
                      : "https://mcp.example.com/mcp"
                  }
                  className="text-base pointer-fine:text-body"
                />
              </div>

              {mode === "headers" || mode === "hub" ? (
                <div className="space-y-3 rounded-[12px] bg-fill-ghost-hover p-3">
                  <div className="text-caption text-secondary">
                    {mode === "hub"
                      ? "Optional API key (leave empty to use OAuth when supported)"
                      : "API key is stored encrypted in your Vault"}
                  </div>
                  {mode === "headers" ? (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label
                          className="mb-1 block text-caption text-secondary"
                          htmlFor="connect-header-name"
                        >
                          Header name
                        </label>
                        <Input
                          id="connect-header-name"
                          value={headerName}
                          onChange={(e) => setHeaderName(e.target.value)}
                          placeholder="Authorization"
                          className="text-base pointer-fine:text-body"
                        />
                      </div>
                      <div>
                        <label
                          className="mb-1 block text-caption text-secondary"
                          htmlFor="connect-header-prefix"
                        >
                          Prefix
                        </label>
                        <Input
                          id="connect-header-prefix"
                          value={headerPrefix}
                          onChange={(e) => setHeaderPrefix(e.target.value)}
                          placeholder="Bearer "
                          className="text-base pointer-fine:text-body"
                        />
                      </div>
                    </div>
                  ) : null}
                  <div>
                    <label
                      className="mb-1 block text-caption text-secondary"
                      htmlFor="connect-secret"
                    >
                      Secret / API key
                    </label>
                    <Input
                      id="connect-secret"
                      type="password"
                      value={secretValue}
                      onChange={(e) => setSecretValue(e.target.value)}
                      placeholder="Paste key or token"
                      className="text-base pointer-fine:text-body"
                    />
                  </div>
                </div>
              ) : null}

              {errorMessage ? (
                <div className="rounded-[8px] bg-danger px-3 py-2 text-footnote text-danger">
                  {errorMessage}
                </div>
              ) : null}
            </div>
          </DialogPanel>

          <DialogFooter>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className={PRIMARY_PILL_BUTTON_CLASS}
            >
              {isSubmitting ? "Connecting…" : "Connect"}
            </button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  )
}
