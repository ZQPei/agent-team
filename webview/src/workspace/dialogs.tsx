import { useState, useRef, useEffect, type RefObject } from "react";
import { displayAvatar } from "./avatar";
import { EffortSelect, effortOf } from "./EffortSelect";
import { ModelPicker, defaultModelId } from "./ModelPicker";
import type { ModelOption, HostInfo, ProjectLink } from "../state/useServer";
import { agentIdentity, defaultAgentName, rolePrefix, withoutRole } from "../../../shared/agent";

// Only dismiss on clicks that started on the backdrop itself (never after a
// drag out of an input or a click that first closes a nested popover).
function useOverlayDismiss(onClose: () => void, blocked = false) {
  const ignoreRef = useRef(false);
  return {
    onMouseDown: (e: React.MouseEvent) => {
      ignoreRef.current = e.target !== e.currentTarget || blocked;
    },
    onClick: (e: React.MouseEvent) => {
      const ignore = ignoreRef.current;
      ignoreRef.current = false;
      if (!ignore && e.target === e.currentTarget) onClose();
    },
  };
}

// Small modal confirmation used for destructive actions (purging archived
// workspaces). Enter confirms, Escape cancels.
export function ConfirmDialog({
  title,
  body,
  confirmLabel = "Confirm",
  danger = false,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useDialogKeys(confirmRef, onClose);
  const overlay = useOverlayDismiss(onClose);
  return (
    <div className="dialog-overlay" {...overlay}>
      <div className="dialog dialog-confirm" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-title">{title}</div>
        <p className="dialog-body">{body}</p>
        <div className="dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={danger ? "btn-danger" : "btn-primary"}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// Focus moves into the dialog, and Escape closes it. Parents pass fresh
// closures on every render (each stream frame); re-running the effect would
// pull focus back. Capture phase, and marked handled: what is behind the
// dialog (the board, a side panel) must not take the same Escape as its own.
function useDialogKeys(focus: RefObject<HTMLElement | null>, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    focus.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [focus]);
}

export function AddAgentDialog({
  models,
  projectLink,
  nextAgentNumber = 1,
  onClose,
  onAdd,
}: {
  models: ModelOption[];
  projectLink?: ProjectLink;
  nextAgentNumber?: number;
  onClose: () => void;
  onAdd: (
    name: string,
    model: string,
    avatar: string,
    color: string,
    account?: string,
    effort?: string,
  ) => void;
}) {
  const [selection, setModel] = useState("");
  const model = models.some((m) => m.id === selection && m.backend !== "claude")
    ? selection
    : defaultModelId(models);
  const selected = models.find((m) => m.id === model);
  const [modelOpen, setModelOpen] = useState(false);
  // "" for the model's default; kept across models that have the level.
  const [effort, setEffort] = useState("");
  const chooseModel = (next: string) => {
    setModel(next);
    if (!effortOf(models, next).levels.includes(effort)) setEffort("");
  };
  const [customName, setCustomName] = useState("");
  const level = selected?.effortLevels?.includes(effort) ? effort : "";
  const automatic = selected ? defaultAgentName(model, nextAgentNumber) : "";
  const prefix = rolePrefix(
    projectLink,
    customName.trim() && nextAgentNumber > 1 ? nextAgentNumber : undefined,
  );
  const nameRef = useRef<HTMLInputElement>(null);
  useDialogKeys(nameRef, () => (modelOpen ? setModelOpen(false) : onClose()));
  const overlay = useOverlayDismiss(onClose, modelOpen);

  return (
    <div className="dialog-overlay" {...overlay}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-title">Add Agent</div>

        <div className="dialog-field">
          <label htmlFor="new-agent-name">Name (optional)</label>
          <input
            ref={nameRef}
            id="new-agent-name"
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder={automatic}
            aria-describedby={prefix && selected ? "agent-name-preview" : undefined}
          />
          {prefix && selected && (
            <span id="agent-name-preview" className="agent-name-preview">
              {prefix} {withoutRole(customName.trim() || automatic)}
            </span>
          )}
        </div>

        <div className="dialog-field">
          <span>Model</span>
          <ModelPicker
            models={models}
            value={model}
            open={modelOpen}
            onOpenChange={setModelOpen}
            onChange={chooseModel}
          />
        </div>

        {effortOf(models, model).levels.length > 0 && (
          <label className="dialog-field">
            <span>Effort</span>
            <EffortSelect
              {...effortOf(models, model)}
              value={level}
              onChange={setEffort}
              label="Reasoning effort"
              fresh
            />
          </label>
        )}

        <div className="dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!selected}
            onClick={() => {
              if (!selected) return;
              const { name, avatar, color } = agentIdentity(selected.backend, customName);
              onAdd(
                name,
                model,
                displayAvatar(name || automatic, avatar),
                color,
                undefined,
                level || undefined,
              );
              onClose();
            }}
          >
            Add
          </button>
        </div>
      </div>
    </div>
  );
}

// A workspace is just a name plus a directory, a session of that folder's
// project (the server brings the project and its lead the first time). The
// path field completes directories live against the server (shell-style
// tab completion).
export function CreateWorkspaceDialog({
  hosts,
  onClose,
  onCreate,
  onListDirs,
  dirSuggestions,
  initialPath,
  projects = [],
  initialProjectId,
}: {
  hosts: HostInfo[];
  onClose: () => void;
  onCreate: (name: string, path: string, hostId?: string, projectId?: string) => void;
  onListDirs: (prefix: string) => void;
  dirSuggestions: { prefix: string; dirs: string[] };
  initialPath?: string;
  projects?: { id: string; name: string; root: string; archivedAt?: number | null }[];
  initialProjectId?: string;
}) {
  const [name, setName] = useState("");
  const [projectId, setProjectId] = useState(initialProjectId ?? "");
  const project = projects.find((p) => p.id === projectId);
  const [dirPath, setDirPath] = useState(initialPath ?? "~/");
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [index, setSuggestIdx] = useState(0);
  const [hostId, setHostId] = useState(hosts[0]?.id ?? "local");
  const nameRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    nameRef.current?.focus();
    return () => {
      clearTimeout(debounceRef.current);
      clearTimeout(blurTimerRef.current);
    };
  }, []);

  const requestDirs = (value: string) => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => onListDirs(value), 120);
  };

  // The server echoes the prefix, so stale replies for older input are ignored.
  const suggestions = dirSuggestions.prefix === dirPath ? dirSuggestions.dirs : [];

  const suggestIdx = Math.min(index, Math.max(0, suggestions.length - 1));
  const handlePathChange = (value: string) => {
    setDirPath(value);
    setSuggestOpen(true);
    setSuggestIdx(0);
    requestDirs(value);
  };

  const pickSuggestion = (dir: string) => {
    setDirPath(dir);
    setSuggestIdx(0);
    requestDirs(dir);
  };

  const handlePathKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (!suggestOpen || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSuggestIdx((suggestIdx + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSuggestIdx((suggestIdx - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Tab" || e.key === "Enter") {
      e.preventDefault();
      const dir = suggestions[suggestIdx];
      if (dir) pickSuggestion(dir);
    } else if (e.key === "Escape") {
      setSuggestOpen(false);
    }
  };

  // Escape folds the suggestions first, then closes.
  useDialogKeys(nameRef, () =>
    suggestOpen && suggestions.length > 0 ? setSuggestOpen(false) : onClose(),
  );
  const overlay = useOverlayDismiss(onClose);

  const canSubmit = dirPath.trim().length > 0 && (!projectId || !!project);
  const defaultName = dirPath.trim().replace(/\/+$/, "").split("/").pop() ?? "";

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const finalName = (name.trim() || defaultName || "workspace").trim();
    onCreate(finalName, dirPath.trim(), hostId || undefined, projectId || undefined);
    onClose();
  };

  return (
    <div className="dialog-overlay" {...overlay}>
      <form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="dialog-title">{projectId ? "New Session" : "New Project"}</div>
        {projects.length > 0 && (
          <label className="dialog-field">
            <span>Project</span>
            <select
              value={projectId}
              onChange={(e) => {
                const id = e.target.value;
                setProjectId(id);
                const target = projects.find((p) => p.id === id);
                if (target) setDirPath(target.root);
                setSuggestOpen(false);
              }}
            >
              <option value="">Create a new project</option>
              {projectId && !project && (
                <option disabled value={projectId}>
                  Project unavailable
                </option>
              )}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.archivedAt ? " (archived)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="dialog-field">
          <span>{projectId ? "Session name" : "Project name"}</span>
          <input
            ref={nameRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={defaultName || (projectId ? "Session name..." : "Project name...")}
          />
        </label>
        <label className="dialog-field path-field">
          <span>Path</span>
          <input
            value={dirPath}
            onChange={(e) => handlePathChange(e.target.value)}
            onKeyDown={handlePathKeyDown}
            onFocus={() => {
              clearTimeout(blurTimerRef.current);
              setSuggestOpen(true);
              requestDirs(dirPath);
            }}
            onBlur={() => {
              // Tapping/clicking anywhere else closes the list — the only way
              // to dismiss on mobile, where there is no Esc. Delayed so a
              // click that lands past the list (e.g. on Create after the
              // list shrinks) completes before the layout shifts. Picking a
              // suggestion never blurs: items preventDefault on mousedown.
              blurTimerRef.current = setTimeout(() => setSuggestOpen(false), 150);
            }}
            placeholder="~/workspace/..."
            autoComplete="off"
            spellCheck={false}
          />
          {suggestOpen && suggestions.length > 0 && (
            <div className="dir-suggest">
              {suggestions.map((dir, i) => (
                <div
                  key={dir}
                  className={`dir-suggest-item ${i === suggestIdx ? "active" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickSuggestion(dir);
                  }}
                >
                  {dir}
                </div>
              ))}
            </div>
          )}
        </label>
        <div className="dialog-body">
          {projectId
            ? project?.archivedAt
              ? "Creating a session will restore this archived project."
              : "This session uses the selected project’s lead and board."
            : "Creates a separate lead and board. Projects can share a folder."}
        </div>
        {projectId && hosts.length > 1 && (
          <label className="dialog-field">
            <span>Host</span>
            <select value={hostId} onChange={(e) => setHostId(e.target.value)}>
              {hosts.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={!canSubmit}>
            Create
          </button>
        </div>
      </form>
    </div>
  );
}
