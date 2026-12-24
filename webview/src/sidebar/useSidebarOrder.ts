import { useEffect, useState } from "react";
import type { SidebarChange, SidebarOrder } from "../../../shared/sidebar";
import type { WorkspaceGroup } from "./groups";
import { isDemoWorkspace } from "../dev/demoWorkspace";

const storageKey = "sidebar:order:v1";
type Order = SidebarOrder & { collapsed: boolean };
function ids(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === "string"))]
    : [];
}

function loadOrder(): Order {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? "{}") as Partial<Order>;
    return {
      collapsed: raw.collapsed === true,
      pinned: ids(raw.pinned),
      projects: ids(raw.projects),
      sessions: Object.fromEntries(
        Object.entries(raw.sessions ?? {}).map(([key, list]) => [key, ids(list)]),
      ),
    };
  } catch {
    return { collapsed: false, pinned: [], projects: [], sessions: {} };
  }
}

// Until a list is manually sorted, keep the server's activity order. Afterwards
// new rows appear first without disturbing the relative order of existing rows.
function ordered<T>(rows: T[], order: string[] | undefined, key: (row: T) => string): T[] {
  if (!order?.length) return rows;
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...rows].sort((a, b) => (rank.get(key(a)) ?? -1) - (rank.get(key(b)) ?? -1));
}

export function useSidebarOrder(
  groups: WorkspaceGroup[],
  remote: SidebarOrder | null | undefined,
  send: ((change: SidebarChange) => void) | undefined,
  connected: boolean,
) {
  const [local, setLocal] = useState(loadOrder);
  const order = remote ?? local;
  const sync = remote === undefined ? undefined : send;
  useEffect(() => {
    if (!connected || remote !== null || !sync) return;
    const { pinned, projects, sessions } = local;
    if (pinned.length || projects.length || Object.keys(sessions).length)
      sync({ kind: "import", order: { pinned, projects, sessions } });
  }, [local, remote, sync, connected]);

  const live = ordered(
    groups.filter((g) => !g.project?.archivedAt),
    order.projects,
    (g) => g.key,
  );
  const available = new Map(
    live.flatMap((g) => g.workspaces.map((ws) => [ws.id, { ws, group: g }] as const)),
  );
  const pinned = order.pinned.flatMap((id) => {
    const entry = available.get(id);
    return entry && !isDemoWorkspace(id) ? [entry] : [];
  });
  const save = (next: Order) => {
    setLocal(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Retain changes in memory when browser storage is unavailable.
    }
  };
  function togglePin(id: string) {
    const remove = order.pinned.includes(id);
    if (sync) {
      if (!remove && local.collapsed) save({ ...local, collapsed: false });
      sync({ kind: "pin", id, pinned: !remove });
      return;
    }
    save({
      ...local,
      collapsed: remove && local.collapsed,
      pinned: remove ? order.pinned.filter((x) => x !== id) : [id, ...order.pinned],
    });
  }
  function reorder(scope: string, list: string[]) {
    if (sync) return sync({ kind: "reorder", scope, ids: list });
    if (scope === "pinned") {
      // Archived pins are hidden. Keep them for a later restore.
      save({ ...local, pinned: [...list, ...order.pinned.filter((id) => !available.has(id))] });
    } else if (scope === "projects") {
      save({ ...local, projects: list });
    } else {
      save({ ...local, sessions: { ...order.sessions, [scope]: list } });
    }
  }
  return {
    live,
    pinned,
    collapsed: local.collapsed,
    setCollapsed: (collapsed: boolean) => save({ ...local, collapsed }),
    togglePin,
    reorder,
    isPinned: (id: string) => order.pinned.includes(id),
    sessions: (group: WorkspaceGroup) =>
      ordered(group.workspaces, order.sessions[group.key], (w) => w.id),
  };
}
