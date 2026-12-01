import path from "node:path";
import { HarnessError } from "./errors.ts";
import type { Runner } from "./runner.ts";
import type { GitContext } from "./types.ts";

async function gitLine(runner: Runner, worktree: string, args: string[]): Promise<string> {
  const result = await runner("git", ["-C", worktree, ...args]);
  if (result.code !== 0) {
    throw new HarnessError("git_failed", `git ${args.join(" ")} falhou`, {
      code: result.code,
      stderr: result.stderr.trim().slice(0, 400),
    });
  }
  return result.stdout.trim();
}

function resolveDir(base: string, value: string): string {
  if (value === "") return base;
  return path.isAbsolute(value) ? value : path.resolve(base, value);
}

export interface GitAdapter {
  inspect(worktree: string): Promise<GitContext>;
}

export function createGitAdapter(runner: Runner): GitAdapter {
  return {
    async inspect(worktree: string): Promise<GitContext> {
      const toplevel = await gitLine(runner, worktree, ["rev-parse", "--show-toplevel"]);
      const gitDirRaw = await gitLine(runner, worktree, ["rev-parse", "--absolute-git-dir"]);
      const commonDirRaw = await gitLine(runner, worktree, ["rev-parse", "--git-common-dir"]);
      const branch = await gitLine(runner, worktree, ["rev-parse", "--abbrev-ref", "HEAD"]);
      const headCommit = await gitLine(runner, worktree, ["rev-parse", "HEAD"]);
      const gitDir = resolveDir(worktree, gitDirRaw);
      const commonDir = resolveDir(worktree, commonDirRaw);
      return {
        worktree,
        toplevel,
        gitDir,
        commonDir,
        branch,
        headCommit,
        linkedWorktree: gitDir !== commonDir,
      };
    },
  };
}
