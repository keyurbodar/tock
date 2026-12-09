import { useNavigate, useParams } from "@tanstack/react-router"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { ArrowUpRight, Check, Plus, Sparkles, Trash2 } from "lucide-react"
import { type ReactElement, useMemo, useState } from "react"
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Skeleton,
  toast,
} from "~/components/ui"
import { MoreDotsIcon } from "~/components/ui/huge-icon"
import { sendMessage } from "~/state/app-store"
import {
  useCatalogExploreQuery,
  useSkillDeleteMutation,
  useSkillImportMutation,
  useSkillsDetailQuery,
} from "~/state/queries"
import { SkillMarkdownViewer, type SkillViewMode } from "./SkillMarkdownViewer"
import {
  BackToPluginsLink,
  EXPLORE_PAGE_INNER_CLASS,
  EXPLORE_PAGE_SHELL_CLASS,
  ICON_BUTTON_CLASS,
  ItemIcon,
  PRIMARY_PILL_BUTTON_CLASS,
  SECONDARY_PILL_BUTTON_CLASS,
  VerifiedBadge,
  extractRepoSlug,
} from "./explore-shared"

function parseFilesJson(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

export function SkillDetailPage(): ReactElement {
  const navigate = useNavigate()
  const params = useParams({ strict: false }) as { readonly name?: string }
  const rawName = decodeURIComponent(params.name ?? "")

  const [viewMode, setViewMode] = useState<SkillViewMode>("md")

  const skillsQuery = useSkillsDetailQuery()
  const exploreQuery = useCatalogExploreQuery({})
  const importSkill = useSkillImportMutation()
  const deleteSkill = useSkillDeleteMutation()

  const installedSkill = useMemo(
    () =>
      (skillsQuery.data ?? []).find(
        (s) => s.name.toLowerCase() === rawName.toLowerCase(),
      ),
    [skillsQuery.data, rawName],
  )

  const catalogItem = useMemo(
    () =>
      (exploreQuery.data?.items ?? []).find(
        (i) =>
          i.kind === "skill" &&
          (i.slug.toLowerCase() === rawName.toLowerCase() ||
            i.name.toLowerCase() === rawName.toLowerCase() ||
            i.id === rawName),
      ),
    [exploreQuery.data?.items, rawName],
  )

  const displayName = installedSkill?.name ?? catalogItem?.name ?? rawName
  const description =
    installedSkill?.description ??
    catalogItem?.description ??
    "Standalone SKILL.md instruction package."
  const repoUrl = catalogItem?.repoUrl ?? ""
  const repoSlug = extractRepoSlug(repoUrl)

  const filesMap = useMemo<Readonly<Record<string, string>>>(() => {
    const out: Record<string, string> = {}
    if (installedSkill) {
      const companions = parseFilesJson(installedSkill.filesJson)
      for (const [path, content] of Object.entries(companions)) {
        out[path] = content
      }
      if (installedSkill.bodyMd) {
        out[`skills/${installedSkill.name}/SKILL.md`] = installedSkill.bodyMd
      }
    }
    if (catalogItem?.files) {
      for (const [path, content] of Object.entries(catalogItem.files)) {
        if (out[path] === undefined) out[path] = content
      }
    }
    if (catalogItem?.skills) {
      for (const s of catalogItem.skills) {
        const p = s.path || `skills/${s.name}/SKILL.md`
        if (out[p] === undefined && s.bodyMd) out[p] = s.bodyMd
      }
    }
    if (Object.keys(out).length === 0) {
      out[`skills/${displayName}/SKILL.md`] = `---\nname: ${displayName}\ndescription: ${description}\n---\n\n# ${displayName}\n\n${description}\n`
    }
    return out
  }, [installedSkill, catalogItem, displayName, description])

  const handleImport = async () => {
    if (!repoUrl) {
      toast.error("No GitHub source URL available for this skill.")
      return
    }
    try {
      await importSkill.mutateAsync({ source: repoUrl })
      toast.success(`Imported ${displayName}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to import ${displayName}`)
    }
  }

  if (skillsQuery.isLoading && exploreQuery.isLoading) {
    return (
      <div className={EXPLORE_PAGE_SHELL_CLASS}>
        <div className={EXPLORE_PAGE_INNER_CLASS}>
          <Skeleton className="h-6 w-24 rounded-[7px]" />
          <Skeleton className="mt-4 h-12 w-72 rounded-[10px]" />
          <Skeleton className="mt-8 h-64 w-full rounded-[12px]" />
        </div>
      </div>
    )
  }

  return (
    <div className={EXPLORE_PAGE_SHELL_CLASS}>
      <div className={EXPLORE_PAGE_INNER_CLASS}>
        <BackToPluginsLink onClick={() => void navigate({ to: "/explore" as never })} />

        <div className="mt-3.5 flex items-start gap-[15px]">
          <ItemIcon name={displayName} slug={displayName} kind="skill" size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="-mt-px mb-0.5 flex items-center gap-2 font-title text-title font-normal text-primary">
              <span className="truncate">{displayName}</span>
              {catalogItem?.verified ? <VerifiedBadge /> : null}
            </h1>
            <div className="truncate text-footnote text-secondary">
              {installedSkill?.source
                ? `Source · ${installedSkill.source}`
                : repoSlug
                  ? repoSlug
                  : catalogItem?.publisher ?? "Skill"}
            </div>
          </div>

          <div className="mt-1.5 flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void navigate({ to: "/" })
                void sendMessage(MAIN_THREAD_ID, `Use the ${displayName} skill to help me.`)
              }}
              className={SECONDARY_PILL_BUTTON_CLASS}
            >
              <Sparkles className="size-3.5" />
              <span>Try</span>
            </button>

            {installedSkill ? (
              <Menu>
                <MenuTrigger className={ICON_BUTTON_CLASS} aria-label="Skill options">
                  <MoreDotsIcon size={17} />
                </MenuTrigger>
                <MenuContent align="end" width="content">
                  <MenuItem
                    variant="danger"
                    onClick={() =>
                      void deleteSkill
                        .mutateAsync({ name: installedSkill.name })
                        .then(() => {
                          toast.success(`Deleted ${installedSkill.name}`)
                          void navigate({ to: "/explore" as never })
                        })
                    }
                  >
                    <Trash2 className="size-4" />
                    <span>Delete skill</span>
                  </MenuItem>
                </MenuContent>
              </Menu>
            ) : null}

            {installedSkill ? (
              <span className={SECONDARY_PILL_BUTTON_CLASS}>
                <Check className="size-3.5 text-tint-green" />
                <span>Installed</span>
              </span>
            ) : repoUrl ? (
              <button
                type="button"
                disabled={importSkill.isPending}
                onClick={() => void handleImport()}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                <Plus className="size-3.5" />
                <span>{importSkill.isPending ? "Importing…" : "Add"}</span>
              </button>
            ) : null}
          </div>
        </div>

        <hr className="my-7 h-px border-0 bg-hairline" />

        <p className="mt-0 mb-6 text-body text-primary">{description}</p>

        <SkillMarkdownViewer
          files={filesMap}
          title={displayName}
          version={installedSkill?.commitSha ? installedSkill.commitSha.slice(0, 7) : undefined}
          syncedAt={installedSkill?.updatedAt}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
        />

        {repoUrl ? (
          <div className="mt-6 flex items-center gap-2 text-footnote text-secondary">
            <span>Source repository:</span>
            <a
              href={repoUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-tint-blue underline underline-offset-2"
            >
              <span>{repoSlug ?? repoUrl}</span>
              <ArrowUpRight className="size-3.5" />
            </a>
          </div>
        ) : null}
      </div>
    </div>
  )
}
