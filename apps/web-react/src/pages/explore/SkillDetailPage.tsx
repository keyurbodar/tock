import { ArrowUpRight01Icon, Delete02Icon, PlusSignIcon, SparklesIcon, Tick02Icon } from "@hugeicons/core-free-icons"
import { useNavigate, useParams } from "@tanstack/react-router"
import { KIKO_ROUTES, MAIN_THREAD_ID } from "@kiko/protocol"
import { type ReactElement, useMemo, useState } from "react"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "~/components/ui/menu"
import { Skeleton } from "~/components/ui/controls"
import { toast } from "~/components/ui/toast"
import { AppIcon, MoreDotsIcon } from "~/components/ui/huge-icon"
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
  slugifyCategory,
} from "./explore-shared"

function isSkillMdPath(path: string): boolean {
  const clean = path.replace(/^\/+/, "").toLowerCase()
  return clean === "skill.md" || clean.endsWith("/skill.md")
}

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
  const params = useParams({ strict: false }) as {
    readonly id?: string
    readonly name?: string
  }
  const rawName = params.id ?? params.name ?? ""

  const [viewMode, setViewMode] = useState<SkillViewMode>("md")

  const skillsQuery = useSkillsDetailQuery()
  const exploreQuery = useCatalogExploreQuery({})
  const importSkill = useSkillImportMutation()
  const deleteSkill = useSkillDeleteMutation()

  const catalogItem = useMemo(() => {
    const lower = rawName.toLowerCase()
    const normalized = slugifyCategory(rawName)
    return (exploreQuery.data?.items ?? []).find(
      (i) =>
        i.kind === "skill" &&
        (i.slug.toLowerCase() === lower ||
          i.name.toLowerCase() === lower ||
          slugifyCategory(i.slug) === normalized ||
          slugifyCategory(i.name) === normalized ||
          i.id === rawName),
    )
  }, [exploreQuery.data?.items, rawName])

  const installedSkill = useMemo(() => {
    const lower = rawName.toLowerCase()
    const normalized = slugifyCategory(rawName)
    const catalogNameLower = catalogItem?.name.toLowerCase()
    const catalogSlugLower = catalogItem?.slug.toLowerCase()
    const catalogSlugNorm = catalogItem ? slugifyCategory(catalogItem.slug) : ""
    const catalogSkillNames = new Set(
      (catalogItem?.skills ?? []).map((cs) => cs.name.toLowerCase()),
    )
    return (skillsQuery.data ?? []).find((s) => {
      const sLower = s.name.toLowerCase()
      const sNorm = slugifyCategory(s.name)
      return (
        sLower === lower ||
        sNorm === normalized ||
        (catalogNameLower !== undefined && sLower === catalogNameLower) ||
        (catalogSlugLower !== undefined && sLower === catalogSlugLower) ||
        (catalogSlugNorm !== "" && sNorm === catalogSlugNorm) ||
        catalogSkillNames.has(sLower)
      )
    })
  }, [skillsQuery.data, rawName, catalogItem])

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
        const existingSkillMdKey = Object.keys(out).find(isSkillMdPath)
        out[existingSkillMdKey ?? `skills/${installedSkill.name}/SKILL.md`] =
          installedSkill.bodyMd
      }
    }
    const hasInstalledSkillMd = Boolean(
      installedSkill && Object.keys(out).some(isSkillMdPath),
    )
    if (catalogItem?.files) {
      for (const [path, content] of Object.entries(catalogItem.files)) {
        if (hasInstalledSkillMd && isSkillMdPath(path)) continue
        if (out[path] === undefined) out[path] = content
      }
    }
    if (catalogItem?.skills) {
      for (const s of catalogItem.skills) {
        const p = s.path || `skills/${s.name}/SKILL.md`
        if (hasInstalledSkillMd && isSkillMdPath(p)) continue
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
        <BackToPluginsLink onClick={() => void navigate({ to: KIKO_ROUTES.explore() as never })} />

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
              <AppIcon icon={SparklesIcon} className="size-3.5" />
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
                          void navigate({ to: KIKO_ROUTES.explore() as never })
                        })
                        .catch((err) =>
                          toast.error(
                            err instanceof Error
                              ? err.message
                              : `Failed to delete ${installedSkill.name}`,
                          ),
                        )
                    }
                  >
                    <AppIcon icon={Delete02Icon} className="size-4" />
                    <span>Delete skill</span>
                  </MenuItem>
                </MenuContent>
              </Menu>
            ) : null}

            {installedSkill ? (
              <span className={SECONDARY_PILL_BUTTON_CLASS}>
                <AppIcon icon={Tick02Icon} className="size-3.5 text-tint-green" />
                <span>Installed</span>
              </span>
            ) : repoUrl ? (
              <button
                type="button"
                disabled={importSkill.isPending}
                onClick={() => void handleImport()}
                className={PRIMARY_PILL_BUTTON_CLASS}
              >
                <AppIcon icon={PlusSignIcon} className="size-3.5" />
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
              <AppIcon icon={ArrowUpRight01Icon} className="size-3.5" />
            </a>
          </div>
        ) : null}
      </div>
    </div>
  )
}
