import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RepositoryInfo } from "../../../shared/repositories";
import { Icon } from "../panels/Icon";

export interface RepositoryFilterProps {
  projectName: string;
  projectId: string;
  paths?: string[];
  save?: (paths: string[] | null) => boolean;
}

export function RepositoryFilter({
  filter,
  repositories,
  count,
}: {
  filter: RepositoryFilterProps;
  repositories: RepositoryInfo[];
  count: number;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        type="button"
        className="repo-filter"
        aria-label="Choose repositories"
        aria-haspopup="dialog"
        disabled={!filter.save}
        onClick={() => setOpen(true)}
      >
        <Icon name="branch" />
        <span>{filter.paths ? `Watching ${filter.paths.length}` : "All repositories"}</span>
        <small>{count} changed</small>
        <Icon name="chevronDown" />
      </button>
      {open &&
        createPortal(
          <RepositoryDialog filter={filter} repositories={repositories} close={close} />,
          document.body,
        )}
    </>
  );
}

function RepositoryDialog({
  filter,
  repositories,
  close,
}: {
  filter: RepositoryFilterProps;
  repositories: RepositoryInfo[];
  close: () => void;
}) {
  const [paths, setPaths] = useState(() => new Set(filter.paths));
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [close]);
  const known = new Set(repositories.map((r) => r.path));
  const options = [...known, ...(filter.paths ?? []).filter((p) => !known.has(p))].filter((p) =>
    p.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div
      className="dialog-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        className="dialog repo-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Project repositories"
      >
        <h2 className="dialog-title">Repositories · {filter.projectName}</h2>
        <p className="dialog-body">
          Choose which repositories appear in Changes. Only repositories with changes are shown.
        </p>
        <label className="dialog-field">
          <input
            ref={ref}
            type="search"
            placeholder="Find a repository…"
            aria-label="Find a repository"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="repo-all"
          role="checkbox"
          aria-checked={paths.size === 0}
          onClick={() => setPaths(new Set())}
        >
          <Icon name="branch" />
          All repositories <small>Includes new ones</small>
          {!paths.size && <Icon name="check" />}
        </button>
        <div className="repo-options">
          {options.map((p) => (
            <label key={p}>
              <input
                type="checkbox"
                checked={paths.has(p)}
                onChange={() =>
                  setPaths((prev) => {
                    const next = new Set(prev);
                    if (!next.delete(p)) next.add(p);
                    return next;
                  })
                }
              />
              <span>{p}</span>
              {!known.has(p) && <small>Unavailable</small>}
            </label>
          ))}
          {!options.length && (
            <p className="dialog-body">
              {query ? "No matching repositories" : "No Git repositories found"}
            </p>
          )}
        </div>
        <div className="dialog-actions">
          <small>{paths.size ? `${paths.size} selected` : "All"}</small>
          <button type="button" className="btn-secondary" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!filter.save}
            onClick={() => {
              if (filter.save?.(paths.size ? [...paths] : null)) close();
            }}
          >
            Apply
          </button>
        </div>
      </section>
    </div>
  );
}
