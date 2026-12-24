import { z } from "zod";
import type { SidebarOrder, SidebarChange } from "../../../shared/sidebar";

const key = z.string().min(1).max(4096);
const list = z.array(key).max(10000);
const changeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pin"), id: key, pinned: z.boolean() }),
  z.object({ kind: z.literal("reorder"), scope: key, ids: list }),
  z.object({
    kind: z.literal("import"),
    order: z.object({
      pinned: list,
      projects: list,
      sessions: z.record(key, list),
    }),
  }),
]);

// Only accept actual workspace IDs in their own groups. Archived workspaces
// still exist and keep their pins until explicitly unpinned or deleted.
export function updateSidebarOrder(
  current: SidebarOrder | null,
  input: unknown,
  groups: Map<string, string>,
): SidebarOrder | null {
  const change: SidebarChange = changeSchema.parse(input);
  if (change.kind === "import" && current) return current;
  const keys = new Set(groups.values());
  const clean = (ids: string[], valid: (id: string) => boolean) => [...new Set(ids.filter(valid))];
  const normalize = (order: SidebarOrder): SidebarOrder => ({
    pinned: clean(order.pinned, (id) => groups.has(id)),
    projects: clean(order.projects, (id) => keys.has(id)),
    sessions: Object.fromEntries(
      Object.entries(order.sessions)
        .filter(([group]) => keys.has(group))
        .map(([group, ids]) => [group, clean(ids, (id) => groups.get(id) === group)]),
    ),
  });
  if (change.kind === "import") {
    const next = normalize(change.order);
    return next.pinned.length ||
      next.projects.length ||
      Object.values(next.sessions).some((ids) => ids.length)
      ? next
      : null;
  }
  const next = current
    ? normalize(current)
    : ({ pinned: [], projects: [], sessions: {} } as SidebarOrder);
  if (change.kind === "pin") {
    if (!groups.has(change.id)) throw Error("Unknown session");
    if (!change.pinned) next.pinned = next.pinned.filter((id) => id !== change.id);
    else if (!next.pinned.includes(change.id)) next.pinned.unshift(change.id);
  } else if (change.scope === "pinned") {
    // A concurrent pin or unpin takes precedence over a drag from an older view.
    const pins = new Set(next.pinned);
    const moved = clean(change.ids, (id) => pins.has(id));
    const included = new Set(moved);
    let i = 0;
    next.pinned = next.pinned.map((id) => (included.has(id) ? moved[i++] : id));
  } else if (change.scope === "projects") {
    next.projects = clean(change.ids, (id) => keys.has(id));
  } else {
    if (!keys.has(change.scope)) throw Error("Unknown session group");
    next.sessions[change.scope] = clean(change.ids, (id) => groups.get(id) === change.scope);
  }
  return next;
}
