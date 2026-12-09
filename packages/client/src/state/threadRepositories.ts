// Ported from t3code:packages/client-runtime/src/state/threadRepositories.ts (declarations Kiko reaches; bodies verbatim).
import type { CheckpointScopeId, OrchestrationV2Checkpoint, OrchestrationV2CheckpointFileTotals, OrchestrationV2CheckpointScope } from "../contracts";

type ChangedFiles = OrchestrationV2Checkpoint["files"];

/** One tracked Git repository a thread reaches. */
export interface ThreadRepositoryScope {
  readonly scopeId: CheckpointScopeId;
  /** Display name. */
  readonly name: string;
  /** Stable identity; matches `ThreadTurnDiff.repositories[].repositoryPath`. */
  readonly repositoryPath: string;
  /** The repository folder on the environment's disk; file paths resolve against it. */
  readonly cwd: string;
  /**
   * The repository folder from the thread's folder, `/`-separated; starts with `../` outside it.
   * Absent when the two folders share no root.
   */
  readonly relativePath?: string;
}

/** What one turn changed in one repository. `files` paths are relative to the repository. */
export interface TurnRepositoryChanges extends ThreadRepositoryScope {
  /** May be a prefix of the changed files when `filesTotal` is set. */
  readonly files: ChangedFiles;
  readonly filesTotal?: OrchestrationV2CheckpointFileTotals;
  /** The turn changed this repository, but nothing was recorded before it to compare with. */
  readonly baselineMissing: boolean;
}

export function isRepositoryCheckpointScope(
  scope: Pick<OrchestrationV2CheckpointScope, "repositoryPath">,
): boolean {
  return typeof scope.repositoryPath === "string";
}

/** Scopes whose checkpoints belong to a repository, never to the thread's own timeline. */
export function repositoryCheckpointScopeIds(
  scopes: ReadonlyArray<Pick<OrchestrationV2CheckpointScope, "id" | "repositoryPath">>,
): ReadonlySet<CheckpointScopeId> {
  return new Set(scopes.flatMap((scope) => (isRepositoryCheckpointScope(scope) ? [scope.id] : [])));
}
