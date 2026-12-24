import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  branchComparison,
  changes,
  localChanges,
  mapBounded,
  scopedFileDiff,
  type ChangedFile,
  type Changes,
  type LocalChanges,
  type DiffScope,
} from "./diff";
import { resolveWorkingTreeRoot } from "./file-roots";
import type { RepositoryInfo, RepositoryScan } from "../../../shared/repositories";

const skip = new Set([
  "node_modules",
  "dist",
  "build",
  "target",
  "coverage",
  "__pycache__",
  "venv",
]);
const maxDirs = 5000;
const maxRepos = 256;
const concurrent = new Map<string, Promise<RepositoryScan>>();

// Walk breadth first, stopping at checkout boundaries (including .git files
// in linked worktrees). Only inspected roots can contribute changes.
async function discover(root: string): Promise<RepositoryScan> {
  const queue = [""];
  const repositories: RepositoryInfo[] = [];
  let incomplete = false;
  const deadline = Date.now() + 5000;
  for (let i = 0; i < queue.length; i++) {
    if (repositories.length === maxRepos || Date.now() > deadline) {
      incomplete = true;
      break;
    }
    const relative = queue[i];
    try {
      const entries = await fs.readdir(path.join(root, relative), { withFileTypes: true });
      const marker = entries.find((e) => e.name === ".git");
      if (relative && marker) {
        if (marker.isDirectory() || marker.isFile()) repositories.push({ path: relative });
        continue;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith(".") || skip.has(e.name)) continue;
        if (queue.length >= maxDirs) {
          incomplete = true;
          break;
        }
        queue.push(relative ? `${relative}/${e.name}` : e.name);
      }
    } catch {
      incomplete = true;
    }
  }
  repositories.sort((a, b) => a.path.localeCompare(b.path));
  return { repositories, incomplete };
}

function scan(root: string) {
  let pending = concurrent.get(root);
  if (!pending) {
    pending = discover(root).finally(() => concurrent.delete(root));
    concurrent.set(root, pending);
  }
  return pending;
}

type NestedFile = ChangedFile & { repository: string; against?: string };
export async function repositoryChanges(root: string, mode: "local" | "branch", watch?: string[]) {
  const discovery = await scan(root);
  const repositories = discovery.repositories.map((r) => ({ ...r }));
  const selected = watch ? new Set(watch) : null;
  const local: LocalChanges = {
    mode: "local",
    top: root,
    branch: null,
    staged: [],
    unstaged: [],
    untracked: [],
    truncated: false,
  };
  const branch: Changes = {
    top: root,
    branch: null,
    base: null,
    against: "",
    files: [],
    truncated: false,
  };
  const results = await mapBounded(
    repositories.filter((r) => !selected || selected.has(r.path)),
    3,
    async (repo) => {
      try {
        const dir = path.join(root, repo.path);
        const result = mode === "local" ? await localChanges(dir) : await changes(dir);
        if (result.top !== dir) throw new Error("Checkout changed during scan");
        repo.branch = result.branch;
        if ("files" in result) repo.base = result.base;
        return { repo, result };
      } catch (e) {
        repo.error = e instanceof Error ? e.message : "Unable to read Git status";
        return null;
      }
    },
  );
  for (const entry of results) {
    if (!entry) continue;
    const { repo, result } = entry;
    const prefix = (f: ChangedFile): NestedFile => ({
      ...f,
      repository: repo.path,
      path: repo.path + "/" + f.path,
      ...(f.oldPath && { oldPath: repo.path + "/" + f.oldPath }),
      ...("files" in result && { against: result.against }),
    });
    if ("files" in result) {
      branch.files.push(...result.files.map(prefix));
      branch.truncated ||= result.truncated;
    } else {
      for (const scope of ["staged", "unstaged", "untracked"] as const)
        local[scope].push(...result[scope].map(prefix));
      local.truncated ||= result.truncated;
    }
  }
  return { ...(mode === "local" ? local : branch), repositories, incomplete: discovery.incomplete };
}

// Walk the requested path to its first repository. A deleted file may have
// no parent directory left, so only the checkout itself needs to exist.
export async function repositoryFileDiff(
  root: string,
  file: string,
  old: string,
  scope: DiffScope,
  against: string,
) {
  const parts = file.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || p === ".git") || file.includes("\0"))
    throw new Error("Invalid repository path");
  let dir = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const name = parts[i];
    if (name.startsWith(".") || skip.has(name)) break;
    dir = path.join(dir, name);
    if (!(await fs.lstat(dir)).isDirectory()) break;
    const marker = await fs.lstat(path.join(dir, ".git")).catch(() => null);
    if (!marker) continue;
    if (!marker.isFile() && !marker.isDirectory()) break;
    const info = await resolveWorkingTreeRoot(dir);
    if (!info.isGit || info.root !== dir) break;
    const prefix = parts.slice(0, i + 1).join("/") + "/";
    if (
      old &&
      (!old.startsWith(prefix) ||
        old.split("/").some((p) => !p || p === "." || p === ".." || p === ".git"))
    )
      throw new Error("Rename crosses repositories");
    if (scope === "untracked") {
      let parent = dir;
      for (const part of parts.slice(i + 1, -1)) {
        parent = path.join(parent, part);
        if (!(await fs.lstat(parent)).isDirectory()) throw new Error("Invalid untracked path");
      }
    }
    // Switching from a local diff to Branch in the editor has no cached base.
    if (scope === "branch" && !against) against = (await branchComparison(dir)).against;
    const result = await scopedFileDiff(
      dir,
      { path: file.slice(prefix.length), ...(old && { oldPath: old.slice(prefix.length) }) },
      scope,
      against,
    );
    return { ...result, path: file };
  }
  throw new Error("No nested repository for this path");
}
