import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type MouseEvent,
  type Ref,
} from "react";
import type { Workspace, Project, SystemStatus, SearchHit } from "../state/useServer";
import { isDemoWorkspace } from "../dev/demoWorkspace";
import { groupWorkspaces, isGroupExpanded, type WorkspaceGroup } from "./groups";
import { isAgentActive } from "../workspace/agents";
import { Icon } from "../panels/Icon";
import { formatRelative } from "../format";
import { SystemStatusPanel, footerDensityFor } from "./SystemStatusPanel";
import { useRowReorder } from "./useRowReorder";
import { useSidebarOrder } from "./useSidebarOrder";
import { useArchives } from "./useArchives";
import { RoleTag } from "../workspace/RoleTag";
import { useActionMenu, copyAction, sessionLink } from "../shell/ActionMenu";
import { NameInput } from "../project/NameInput";
import type { SidebarChange, SidebarOrder } from "../../../shared/sidebar";

export interface SidebarFilesPaneConfig {
  workspacesExpanded: boolean;
  filesExpanded: boolean;
  filesRatio: number;
  onToggleWorkspaces: () => void;
  onFilesRatioChange: (ratio: number) => void;
  onResetFilesRatio: () => void;
  filesPane: ReactNode;
}

export interface SidebarProps {
  sidebarOrder?: SidebarOrder | null;
  onSidebarChange?: (change: SidebarChange) => void;
  workspaces: Workspace[];
  projects?: Project[];
  activeWsId: string | null;
  connected: boolean;
  groupOverrides: Record<string, boolean>;
  finishedStatus: Record<string, "done" | "failed">;
  searchQuery: string;
  searchHits: SearchHit[] | null;
  systemStatus: SystemStatus | null;
  accounts: string[];
  defaultAccount: string | null;
  sidebarWidth?: number;
  statusOpen?: boolean;
  statusButtonRef?: Ref<HTMLButtonElement>;
  onOpenStatus?: () => void;
  previewCount?: number;
  previewActive?: boolean;
  previewPending?: boolean;
  previewsOpen?: boolean;
  previewButtonRef?: Ref<HTMLButtonElement>;
  onOpenPreviews?: () => void;
  workspacePreviews?: Map<string, { id: string; label: string; branch: string; active: boolean }>;
  onOpenWorkspacePreview?: (previewId: string, wsId: string) => void;
  now?: number;
  onSelect: (wsId: string) => void;
  onRenameSession?: (id: string, name: string) => void;
  onArchiveSession?: (id: string) => void;
  onRestoreSession?: (id: string) => void;
  onAddAgent?: (id: string) => void;
  onOpenBoard?: (projectId: string) => void;
  onDelete: (wsId: string) => void;
  // Deleting a project's lead deletes the project (after confirming).
  onDeleteProject?: (projectId: string) => void;
  onToggleGroup: (key: string, expanded: boolean) => void;
  onSearchChange: (q: string) => void;
  onJump: (wsId: string, msgId: string) => void;
  onCreate: () => void;
  // Create a workspace in a group's folder (the "+" on the group header).
  onCreateIn: (cwd: string, projectId?: string) => void;
  onReplayDemo: () => void;
  // Save a layout snapshot on the server (see debugSnapshot.ts).
  onDebugSnapshot: () => void;
  // One project's archived sessions, or (null) those in no project.
  onPurgeArchived: (projectId: string | null) => void;
  onArchiveProject?: (projectId: string) => void;
  onRenameProject?: (projectId: string, name: string) => void;
  onRestoreProject?: (projectId: string) => void;
  onSetDefaultAccount: (account: string | null) => void;
  // Optional bottom collapsible Files pane with draggable horizontal sash.
  panes?: SidebarFilesPaneConfig;
}

export const Sidebar = memo(function Sidebar(p: SidebarProps) {
  const now = p.now ?? Date.now();
  const known = new Set((p.projects ?? []).map((pr) => pr.id));
  const panesRef = useRef<HTMLDivElement>(null);
  const wsPaneRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const menu = useActionMenu();
  const [editingSession, setEditingSession] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const showSearch = searchOpen || p.searchQuery.length > 0;

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [searchOpen]);

  // Close open overflow menus on outside click or Escape.
  useEffect(() => {
    if (!headerMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest(".sidebar-menu-anchor")) return;
      setHeaderMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHeaderMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [headerMenuOpen]);

  const onSashPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (!p.panes) return;
      e.preventDefault();
      const container = panesRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      // Exclude the 1px sash height so pointer drag tracks the flex split 1:1.
      const wsRect = wsPaneRef.current?.getBoundingClientRect();
      const avail = Math.max(120, rect.bottom - (wsRect?.top ?? rect.top) - 1);
      const startY = e.clientY;
      const startWsPx = wsRect?.height || (1 - p.panes.filesRatio) * avail;
      const onRatio = p.panes.onFilesRatioChange;
      const onMove = (ev: PointerEvent) => {
        onRatio(1 - (startWsPx + ev.clientY - startY) / avail);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };
      document.body.style.cursor = "row-resize";
      document.body.style.userSelect = "none";
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [p.panes],
  );

  const demo = p.workspaces.find((ws) => isDemoWorkspace(ws.id));
  const sessionInput = (ws: Workspace) => (
    <NameInput
      name={ws.name}
      className="ws-group-rename"
      label="Session name"
      onDone={(name) => {
        setEditingSession(null);
        if (name && p.connected) p.onRenameSession?.(ws.id, name);
      }}
    />
  );

  const groups = groupWorkspaces(p.workspaces, p.projects);
  const order = useSidebarOrder(groups, p.sidebarOrder, p.onSidebarChange, p.connected);
  const sortable = useRowReorder(order.reorder);
  const projectKeys = order.live.map((g) => g.key);
  const pinIds = order.pinned.map(({ ws }) => ws.id);
  const pinAction = (ws: Workspace, lead = false) => ({
    label: (order.isPinned(ws.id) ? "Unpin" : "Pin") + (lead ? " lead session" : " session"),
    disabled: !p.connected,
    run: () => order.togglePin(ws.id),
  });

  const sessionRow = (
    ws: Workspace,
    folder: string | null = null,
    list?: { scope: string; ids: string[] },
  ) => {
    const pinnedRow = list?.scope === "pinned";
    const rowKey = pinnedRow ? "pin:" + ws.id : ws.id;
    const active = ws.id === p.activeWsId;
    const running = ws.agents.some(isAgentActive);
    const archived = ws.archivedAt != null;
    const sample = isDemoWorkspace(ws.id);
    const pinned = order.isPinned(ws.id);
    const lead = ws.projectLink?.role === "lead";
    const archiveDisabled =
      !p.connected ||
      running ||
      lead ||
      ws.messages.some((m) => m.status === "queued" || m.status === "streaming");
    const editing = !pinnedRow && editingSession === ws.id;
    const unread = ws.unread ?? 0;
    const wp = p.workspacePreviews?.get(ws.id);
    const statusKind = running ? "running" : (p.finishedStatus[ws.id] ?? "idle");
    const key = pinnedRow ? `Pinned actions for ${ws.name}` : `Session actions for ${ws.name}`;
    const show = (e: MouseEvent<HTMLElement>) => {
      if (e.target instanceof HTMLInputElement) return;
      setHeaderMenuOpen(false);
      menu.open(
        e,
        key,
        pinnedRow
          ? [
              !active && { label: "Open session", run: () => p.onSelect(ws.id) },
              pinAction(ws),
              copyAction("Copy session link", sessionLink(ws.id)),
            ]
          : sample
            ? [{ label: "Close demo", run: () => p.onDelete(ws.id) }]
            : [
                !active && { label: "Open session", run: () => p.onSelect(ws.id) },
                list && pinAction(ws),
                p.onRenameSession && {
                  label: "Rename session",
                  disabled: !p.connected,
                  run: () => setEditingSession(ws.id),
                },
                !archived &&
                  p.onAddAgent && {
                    label: "Add agent",
                    disabled: !p.connected,
                    run: () => p.onAddAgent?.(ws.id),
                  },
                copyAction("Copy session link", sessionLink(ws.id)),
                copyAction("Copy working directory", ws.cwd),
                archived
                  ? p.onRestoreSession && {
                      label: "Restore session",
                      disabled: !p.connected,
                      run: () => p.onRestoreSession?.(ws.id),
                    }
                  : p.onArchiveSession && {
                      label: "Archive session",
                      disabled: archiveDisabled,
                      run: () => p.onArchiveSession?.(ws.id),
                    },
                {
                  label: "Delete session…",
                  danger: true,
                  divider: true,
                  disabled: !p.connected,
                  run: () => {
                    if (window.confirm(`Permanently delete “${ws.name}” and its message history?`))
                      p.onDelete(ws.id);
                  },
                },
              ],
        rowKey,
      );
    };
    return (
      <div
        key={ws.id}
        {...(list && !editing ? sortable(list.scope, ws.id, list.ids) : {})}
        className={`task-item${archived ? " task-item-archived" : ""}${active ? " active" : ""}${running ? " task-item-active" : ""}${wp ? " has-preview" : ""}`}
        onClick={() => p.onSelect(ws.id)}
        onContextMenu={show}
        title={archived ? (folder ? `${ws.name} · ${ws.cwd}` : ws.name) : undefined}
      >
        <span className="task-status-slot">
          <span className={`task-status ${statusKind}`} aria-hidden="true">
            <Icon name="sessions" className="task-icon" />
            {running && <span className="task-running-pip" />}
          </span>
        </span>
        {editing ? (
          sessionInput(ws)
        ) : (
          <>
            <div className="task-info">
              <div className="task-name">
                <span className="task-name-text">
                  {!archived && <RoleTag link={ws.projectLink} />}
                  <span className="clip" title={folder ? `${ws.name} (${folder})` : ws.name}>
                    {ws.name}
                  </span>
                  {unread > 0 && !active && <span className="unread-badge">{unread}</span>}
                </span>
                {pinnedRow ? (
                  <span className="pinned-project clip" title={folder ?? undefined}>
                    {folder}
                  </span>
                ) : (
                  <span className="task-age">
                    {formatRelative(ws.lastMessageAt ?? ws.createdAt, now)}
                  </span>
                )}
              </div>
            </div>
            {list && !sample && (
              <span className="session-shortcuts" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="session-pin"
                  aria-pressed={pinned}
                  title={pinned ? "Unpin session" : "Pin session"}
                  aria-label={`${pinned ? "Unpin" : "Pin"} session ${ws.name}`}
                  disabled={!p.connected}
                  onClick={() => order.togglePin(ws.id)}
                >
                  <Icon name="pushpin" />
                </button>
                <button
                  type="button"
                  className="session-archive"
                  aria-label={`Archive session ${ws.name}`}
                  title={
                    lead
                      ? "Archive the project to archive its lead"
                      : archiveDisabled
                        ? "Session is busy or offline"
                        : "Archive session"
                  }
                  disabled={archiveDisabled || !p.onArchiveSession}
                  onClick={() => p.onArchiveSession?.(ws.id)}
                >
                  <Icon name="archive" />
                </button>
              </span>
            )}
            {archived && !sample && p.onRestoreSession && (
              <button
                type="button"
                className="session-restore"
                title="Restore session"
                aria-label={`Restore session ${ws.name}`}
                disabled={!p.connected}
                onClick={(e) => {
                  e.stopPropagation();
                  p.onRestoreSession?.(ws.id);
                }}
              >
                <Icon name="undo" />
              </button>
            )}
            <button
              type="button"
              className="task-more"
              aria-label={key}
              title={key}
              aria-expanded={menu.key === rowKey}
              aria-haspopup="menu"
              onClick={show}
            >
              <Icon name="more" />
            </button>
          </>
        )}
        {list && list.ids.length > 1 && !editing && (
          <span className="row-grip" aria-hidden="true" />
        )}
        {wp && p.onOpenWorkspacePreview && (
          <button
            type="button"
            className={`task-preview-btn${wp.active ? " is-active" : ""}`}
            title={`Open preview · ${wp.branch || wp.label}`}
            aria-label={`Open preview for ${ws.name}`}
            onClick={(e) => {
              e.stopPropagation();
              p.onOpenWorkspacePreview!(wp.id, ws.id);
            }}
          >
            <Icon name="preview" />
          </button>
        )}
      </div>
    );
  };

  const live = order.live;
  const { archiveList, renderArchives, hasArchived } = useArchives(p, groups, sessionRow);

  const renderGroup = (g: WorkspaceGroup, shelf = false) => {
    const expanded = isGroupExpanded(
      g,
      p.groupOverrides,
      now,
      [...g.workspaces, ...g.archived].some((w) => w.id === p.activeWsId),
    );
    const toggle = () => p.onToggleGroup(g.key, !expanded);
    const lead = g.project
      ? [...g.workspaces, ...g.archived].find((w) => w.projectLink?.role === "lead")
      : undefined;
    const items = (shelf ? g.workspaces : order.sessions(g)).filter((w) => w !== lead);
    const list = shelf ? undefined : { scope: g.key, ids: items.map((w) => w.id) };
    const past = g.archived.filter((w) => w !== lead);
    const leadUnread = lead?.unread ?? 0;
    const hasContent = items.length > 0 || past.length > 0;
    const current = [...g.workspaces, ...g.archived].some((w) => w.id === p.activeWsId);
    const leadActive = !!lead && lead.id === p.activeWsId;
    const leadPreview = lead ? p.workspacePreviews?.get(lead.id) : undefined;
    const leadProject =
      lead?.projectLink?.role === "lead" && known.has(lead.projectLink.projectId)
        ? lead.projectLink.projectId
        : null;
    const key = `${g.label} actions`;
    const menuOpen = menu.key === g.key;
    const project = g.project;
    const createIn = () => (project ? p.onCreateIn(project.root, project.id) : p.onCreateIn(g.key));
    const show = (e: MouseEvent<HTMLElement>) => {
      if (e.target instanceof HTMLInputElement) return;
      setHeaderMenuOpen(false);
      menu.open(
        e,
        key,
        [
          !shelf && { label: "New session", run: createIn },
          !shelf && lead && !lead.archivedAt && pinAction(lead, true),
          project &&
            p.onOpenBoard && { label: "Open board", run: () => p.onOpenBoard?.(project.id) },
          lead &&
            leadPreview &&
            p.onOpenWorkspacePreview && {
              label: leadPreview.active ? "Open active preview" : "Open preview",
              run: () => p.onOpenWorkspacePreview?.(leadPreview.id, lead.id),
            },
          project &&
            p.onRenameProject && { label: "Rename project", run: () => setRenaming(project.id) },
          lead &&
            p.onRenameSession && {
              label: "Rename lead session",
              disabled: !p.connected,
              run: () => setEditingSession(lead.id),
            },
          lead && copyAction("Copy lead session link", sessionLink(lead.id)),
          copyAction("Copy working directory", project?.root ?? g.key),
          !shelf &&
            project &&
            p.onArchiveProject && {
              label: "Archive project",
              title: `Archive ${g.label} with its sessions`,
              run: () => p.onArchiveProject?.(project.id),
            },
          shelf &&
            project &&
            p.onRestoreProject && {
              label: "Restore project",
              title: `Bring ${g.label} back among the projects`,
              run: () => p.onRestoreProject?.(project.id),
            },
          lead && {
            label: leadProject ? "Delete project…" : "Delete",
            title: leadProject ? "Delete project" : "Delete",
            divider: true,
            danger: true,
            run: () => {
              if (leadProject && p.onDeleteProject) p.onDeleteProject(leadProject);
              else p.onDelete(lead.id);
            },
          },
        ],
        g.key,
      );
    };

    return (
      <div key={g.key} className="ws-group">
        <div
          {...(!shelf ? sortable("projects", g.key, projectKeys) : {})}
          className={`ws-group-header${g.project ? " ws-group-project" : ""}${leadActive ? " active" : ""}${current ? " current" : ""}${menuOpen ? " menu-open" : ""}`}
          title={lead ? `Open the lead of ${g.label}` : (g.project?.root ?? g.key)}
          onContextMenu={show}
          onClick={() => (lead ? p.onSelect(lead.id) : toggle())}
        >
          {lead && !hasContent ? (
            <span className="explorer-caret-spacer" aria-hidden="true" />
          ) : lead ? (
            <button
              type="button"
              className="ws-group-toggle"
              aria-label={expanded ? `Fold ${g.label}` : `Unfold ${g.label}`}
              aria-expanded={expanded}
              onClick={(e) => {
                e.stopPropagation();
                toggle();
              }}
            >
              <span className={`explorer-caret${expanded ? " open" : ""}`} aria-hidden="true">
                ▸
              </span>
            </button>
          ) : (
            <span className={`explorer-caret${expanded ? " open" : ""}`} aria-hidden="true">
              ▸
            </span>
          )}

          {lead && editingSession === lead.id ? (
            sessionInput(lead)
          ) : g.project && renaming === g.project.id ? (
            <NameInput
              name={g.label}
              label="Project name"
              className="ws-group-rename"
              onDone={(name) => {
                setRenaming(null);
                if (name) p.onRenameProject?.(g.project!.id, name);
              }}
            />
          ) : (
            <span className="ws-group-label">{g.label}</span>
          )}

          {leadUnread > 0 && lead!.id !== p.activeWsId && (
            <span className="unread-badge">{leadUnread}</span>
          )}

          {!expanded && items.length > 0 && (
            <span className="ws-group-meta">
              <span className="ws-group-count">{items.length}</span>
            </span>
          )}

          <span className="ws-group-actions" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="ws-group-add"
              title={g.project ? `New session in ${g.project.name}` : `New workspace in ${g.key}`}
              aria-label={
                g.project ? `New session in ${g.project.name}` : `New workspace in ${g.key}`
              }
              onClick={createIn}
            >
              <Icon name="plus" />
            </button>
            <button
              type="button"
              className="ws-group-more"
              title={`Actions for ${g.label}`}
              aria-label={`Actions for ${g.label}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={show}
            >
              <Icon name="more" />
            </button>
          </span>

          {lead && leadPreview?.active && p.onOpenWorkspacePreview && (
            <button
              type="button"
              className="task-preview-btn ws-group-preview is-active"
              title={`Open preview · ${leadPreview.branch || leadPreview.label}`}
              aria-label={`Open preview for ${g.label}`}
              onClick={(e) => {
                e.stopPropagation();
                p.onOpenWorkspacePreview!(leadPreview.id, lead.id);
              }}
            >
              <Icon name="preview" />
            </button>
          )}

          <span
            className={`ws-group-dot-slot${!shelf && projectKeys.length > 1 ? " row-grip" : ""}`}
            aria-hidden="true"
          >
            {g.running && <span className="streaming-dot" />}
          </span>
        </div>

        {expanded && hasContent && (
          <div className="ws-group-items">
            {items.map((ws) => sessionRow(ws, null, list))}
            {past.length > 0 && archiveList(g, past)}
          </div>
        )}
      </div>
    );
  };

  const hasFilesPane = !!p.panes;
  const workspacesExpanded = p.panes ? p.panes.workspacesExpanded : true;
  const filesExpanded = p.panes ? p.panes.filesExpanded : false;
  const bothExpanded = hasFilesPane && workspacesExpanded && filesExpanded;
  const workspacesStyle: CSSProperties = {
    flex: !workspacesExpanded
      ? "0 0 auto"
      : bothExpanded
        ? `${Math.round((1 - p.panes!.filesRatio) * 1000)} 1 0px`
        : "1 1 0px",
  };

  return (
    <>
      {menu.popup}
      <div className="sidebar-panes" ref={panesRef}>
        <section className="sidebar-pane sidebar-pinned-pane" aria-label="Pinned">
          <div className="sidebar-pane-header">
            <button
              type="button"
              className="sidebar-pane-toggle"
              aria-expanded={!order.collapsed}
              onClick={() => order.setCollapsed(!order.collapsed)}
            >
              <span
                className={`explorer-caret${!order.collapsed ? " open" : ""}`}
                aria-hidden="true"
              >
                ▸
              </span>
              <span className="sidebar-pane-title">Pinned</span>
              {pinIds.length > 0 && <span className="ws-group-count">{pinIds.length}</span>}
            </button>
          </div>
          {!order.collapsed && pinIds.length > 0 && (
            <div className="sidebar-pane-body">
              {order.pinned.map(({ ws, group }) =>
                sessionRow(ws, group.label, { scope: "pinned", ids: pinIds }),
              )}
            </div>
          )}
        </section>
        <section
          ref={wsPaneRef}
          className={`sidebar-pane sidebar-workspaces-pane${workspacesExpanded ? " is-expanded" : " is-collapsed"}`}
          aria-label="Projects"
          style={workspacesStyle}
        >
          <div className="sidebar-pane-header sidebar-header">
            {hasFilesPane ? (
              <button
                type="button"
                className="sidebar-pane-toggle"
                aria-expanded={workspacesExpanded}
                onClick={p.panes!.onToggleWorkspaces}
              >
                <span
                  className={`explorer-caret${workspacesExpanded ? " open" : ""}`}
                  aria-hidden="true"
                >
                  ▸
                </span>
                <span className="sidebar-pane-title sidebar-title">
                  Projects {!p.connected && <span className="disconnected">offline</span>}
                </span>
              </button>
            ) : (
              <span className="sidebar-pane-title sidebar-title">
                Projects {!p.connected && <span className="disconnected">offline</span>}
              </span>
            )}
            <span className="sidebar-pane-actions sidebar-actions">
              <button
                type="button"
                className={`sidebar-pane-icon-btn${showSearch ? " is-active" : ""}`}
                aria-label="Search messages"
                aria-pressed={showSearch}
                title="Search messages"
                onClick={() => {
                  if (showSearch) {
                    p.onSearchChange("");
                    setSearchOpen(false);
                  } else {
                    if (hasFilesPane && !workspacesExpanded) p.panes!.onToggleWorkspaces();
                    setSearchOpen(true);
                  }
                }}
              >
                <Icon name="search" />
              </button>
              <button
                type="button"
                className="sidebar-pane-icon-btn"
                title="New project or session"
                aria-label="New project or session"
                onClick={p.onCreate}
              >
                <Icon name="plus" />
              </button>
              <div className="sidebar-menu-anchor">
                <button
                  type="button"
                  className="sidebar-pane-icon-btn"
                  aria-label="More workspace actions"
                  aria-haspopup="menu"
                  aria-expanded={headerMenuOpen}
                  title="More actions"
                  onClick={() => {
                    menu.close();
                    setHeaderMenuOpen((o) => !o);
                  }}
                >
                  <Icon name="more" />
                </button>
                {headerMenuOpen && (
                  <div className="sidebar-popover-menu" role="menu" aria-label="Workspace actions">
                    <button
                      type="button"
                      role="menuitem"
                      title={
                        demo
                          ? "Close the demo and its sample archive"
                          : "Replay rendering demo (synthetic events for visual review)"
                      }
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        if (demo) p.onDelete(demo.id);
                        else p.onReplayDemo();
                      }}
                    >
                      <span className="sidebar-menu-label">
                        {demo ? "Close demo" : "Replay rendering demo"}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="sidebar-debug"
                      title="Save a layout debug snapshot (viewport, geometry, DOM) on the server"
                      onClick={() => {
                        setHeaderMenuOpen(false);
                        p.onDebugSnapshot();
                      }}
                    >
                      <span className="sidebar-menu-label">Save debug snapshot</span>
                    </button>
                  </div>
                )}
              </div>
            </span>
          </div>

          {workspacesExpanded && showSearch && (
            <div className="search-bar">
              <input
                ref={searchInputRef}
                type="text"
                value={p.searchQuery}
                onChange={(e) => p.onSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    p.onSearchChange("");
                    setSearchOpen(false);
                  }
                }}
                placeholder="Search messages…"
                autoComplete="off"
              />
              <button
                type="button"
                className="search-clear"
                aria-label="Close message search"
                onClick={() => {
                  p.onSearchChange("");
                  setSearchOpen(false);
                }}
              >
                ×
              </button>
            </div>
          )}

          {workspacesExpanded && (
            <div className="sidebar-pane-body">
              {p.searchQuery.trim() ? (
                <div className="search-results">
                  {p.searchHits === null ? (
                    <div className="search-empty">Searching…</div>
                  ) : p.searchHits.length === 0 ? (
                    <div className="search-empty">No results</div>
                  ) : (
                    p.searchHits.map((r, i) => (
                      <div
                        key={i}
                        className="search-result-item"
                        onClick={() => p.onJump(r.workspaceId, r.messageId)}
                      >
                        <div className="search-result-ws">{r.workspaceName}</div>
                        <div className="search-result-snippet">{r.snippet}</div>
                        <div className="search-result-time">
                          {new Date(r.timestamp).toLocaleString([], {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="task-list">
                  {groups.length === 0 && !hasArchived && (
                    <div className="sidebar-empty">No projects yet</div>
                  )}
                  {live.map((g) => renderGroup(g))}
                  {renderArchives(renderGroup)}
                </div>
              )}
            </div>
          )}
        </section>

        {bothExpanded && (
          <div
            className="sidebar-pane-sash"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize projects and files"
            aria-valuemin={20}
            aria-valuemax={75}
            aria-valuenow={Math.round(p.panes!.filesRatio * 100)}
            tabIndex={0}
            onPointerDown={onSashPointerDown}
            onDoubleClick={p.panes!.onResetFilesRatio}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                p.panes!.onFilesRatioChange(
                  p.panes!.filesRatio + (e.key === "ArrowUp" ? 0.05 : -0.05),
                );
              } else if (e.key === "Home") {
                e.preventDefault();
                p.panes!.onResetFilesRatio();
              }
            }}
          />
        )}

        {hasFilesPane && p.panes!.filesPane}
      </div>

      <SystemStatusPanel
        status={p.systemStatus}
        connected={p.connected}
        accounts={p.accounts}
        defaultAccount={p.defaultAccount}
        now={p.now}
        density={footerDensityFor(p.sidebarWidth ?? 260)}
        statusOpen={p.statusOpen}
        statusButtonRef={p.statusButtonRef}
        onOpenStatus={p.onOpenStatus}
        previewCount={p.previewCount}
        previewActive={p.previewActive}
        previewPending={p.previewPending}
        previewsOpen={p.previewsOpen}
        previewButtonRef={p.previewButtonRef}
        onOpenPreviews={p.onOpenPreviews}
      />
    </>
  );
});
