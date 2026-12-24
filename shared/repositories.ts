// Paths use workspace-relative names, including any intermediate directories.
export interface RepositoryInfo {
  path: string;
  branch?: string | null;
  base?: string | null;
  error?: string;
}

export interface RepositoryScan {
  repositories: RepositoryInfo[];
  incomplete: boolean;
}

export function validRepositoryList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 512 &&
    value.every(
      (p) =>
        typeof p === "string" &&
        p.length <= 4096 &&
        !p.includes("\0") &&
        p.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    )
  );
}
