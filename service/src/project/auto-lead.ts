import { INTERRUPTED } from "./session-format";
import { dependencies, PRIORITIES, type Objective } from "./objectives";
import type { ProjectStore } from "./store";
import type { BoardRegistry } from "./board-registry";
import type { ProjectSessions } from "./project-sessions";
import { NO_OUTPUT, type Workspace } from "../workspace/workspace";

export const MAX_DOING = 3;
export const LEAD_DELAY = 5_000;

export function readyObjectives(board: Objective[]): Objective[] {
  const deps = dependencies(board);
  return board
    .filter((o) => {
      const dep = deps.get(o.id)!;
      return (
        !o.archived &&
        o.status === "active" &&
        !dep.blockedBy.length &&
        !dep.missing.length &&
        o.decisions.every((d) => d.outcome?.trim())
      );
    })
    .sort(
      (a, b) =>
        PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.id.localeCompare(b.id),
    );
}

export function doingCount(board: Objective[]): number {
  return board.reduce(
    (n, o) => n + (o.archived ? 0 : o.tasks.filter((t) => t.state === "doing").length),
    0,
  );
}

// The board is the durable queue. Reports already reach the lead through
// WorkerReports. Wake only for outstanding planning, dispatch or review.
export class AutoLead {
  private timers = new Map<string, NodeJS.Timeout>();
  private attempts = new Map<string, { key: string; count: number }>();
  private closed = false;

  constructor(
    private store: ProjectStore,
    private registry: BoardRegistry,
    private sessions: ProjectSessions,
  ) {}

  close(): void {
    this.closed = true;
    for (const id of this.timers.keys()) this.reset(id);
    this.attempts.clear();
  }

  reset(id: string): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.attempts.delete(id);
  }

  schedule(id: string, delay = LEAD_DELAY): void {
    const p = this.store.get(id);
    if (this.closed || !p?.autoLead || p.archivedAt || this.timers.has(id)) return;
    const timer = setTimeout(() => {
      this.timers.delete(id);
      try {
        this.check(id);
      } catch (e) {
        console.error(`[auto-lead] ${id}`, e);
      }
    }, delay);
    this.timers.set(id, timer);
    timer.unref();
  }

  private check(id: string): void {
    const p = this.store.get(id);
    const lead = this.sessions.leadOf(id);
    if (!p?.autoLead || p.archivedAt || !lead || lead.isArchived || !lead.agents.size) return;
    const board = this.registry.objectives(id);
    const ready = readyObjectives(board);
    if (!ready.length) {
      this.attempts.delete(id);
      return;
    }
    if (!lead.isQuiet) return this.schedule(id, 15_000);
    const slots = Math.max(0, MAX_DOING - doingCount(board));
    // A worker may already have stopped before automation was enabled,
    // or its report may have arrived just before a server restart.
    const quiet = new Set(
      this.sessions
        .workers(id)
        .filter(
          (w) =>
            !w.isArchived &&
            !w.projectLink?.unreported &&
            w.isQuiet &&
            !userTookOver(w) &&
            w.lastDelivered().some((d) => d.answered),
        )
        .map((w) => w.id),
    );
    const work = ready.filter(
      (o) =>
        o.tasks.some(
          (t) =>
            t.state === "review" || (t.state === "doing" && (!t.session || quiet.has(t.session))),
        ) ||
        !o.tasks.some((t) => t.state === "doing" || t.state === "todo") ||
        (slots && o.tasks.some((t) => t.state === "todo")),
    );
    if (!work.length) {
      this.attempts.delete(id);
      return;
    }
    // Ignore timestamps, context edits and filesystem watcher echoes. A
    // stalled lead gets one reminder, then waits for actual board progress.
    const key = JSON.stringify([
      slots,
      [...quiet].sort(),
      work.map((o) => [o.id, o.goal, o.priority, o.tasks, o.decisions, o.dependsOn]),
    ]);
    const prev = this.attempts.get(id);
    const count = prev?.key === key ? prev.count : 0;
    if (count >= 2) return;
    const ids = work.map((o) => o.id).join(", ");
    const text =
      `自动推进项目目标 · ${ids}` + (count ? "（上轮未推进，请处理或说明阻塞原因）" : "");
    this.attempts.set(id, { key, count: count + 1 });
    this.sessions.deliver(
      lead,
      text,
      { role: "panel", workspaceId: lead.id, name: "Auto Lead" },
      `[Auto Lead enabled by the user for this project. Ready in priority order: ${ids}. Free worker slots: ${slots}.] Read project_status and read_objective. Plan with add_items, dispatch ready tasks with start_session, review reported results and advance the board now. If blocked, record an open decision and ask the user. Do not poll or repeat work.`,
    );
  }
}

// A text reply may reach the lead through the panel even if the CLI
// cannot call finish_task. It can be submitted for review, never accepted
// directly. Require the current assignment and a settled, relayed answer.
export function hasRelayedAnswer(w: Workspace, leadId: string): boolean {
  if (w.isArchived || !w.isQuiet || !w.messagesLoaded || userTookOver(w)) return false;
  return w.lastDelivered().some(({ input, replies, stopped, answered }) => {
    const last = replies.at(-1);
    return (
      answered &&
      !stopped &&
      input.from?.role === "lead" &&
      input.from.workspaceId === leadId &&
      last?.status === "done" &&
      !!last.content.trim() &&
      last.content !== NO_OUTPUT &&
      !last.content.trimEnd().endsWith(INTERRUPTED)
    );
  });
}

export function userTookOver(w: Workspace): boolean {
  return w.lastDelivered().some((d) => d.since || d.stopped === "user");
}
