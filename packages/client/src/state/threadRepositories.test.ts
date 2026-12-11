import { describe, expect, it } from "vitest";
import { CheckpointScopeId } from "../contracts";
import { isRepositoryCheckpointScope, repositoryCheckpointScopeIds } from "./threadRepositories";

describe("repository checkpoint scopes", () => {
  it("keeps only the scopes that belong to a repository", () => {
    const repo = CheckpointScopeId.make("repo");
    const other = CheckpointScopeId.make("other");
    const thread = CheckpointScopeId.make("thread");
    expect(
      repositoryCheckpointScopeIds([
        { id: repo, repositoryPath: "/work/app" },
        { id: thread },
        { id: other, repositoryPath: "" },
      ]),
    ).toEqual(new Set([repo, other]));
    expect(isRepositoryCheckpointScope({ repositoryPath: "/work/app" })).toBe(true);
    expect(isRepositoryCheckpointScope({})).toBe(false);
  });
});
