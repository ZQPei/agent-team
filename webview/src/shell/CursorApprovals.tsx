import { useState } from "react";
import type { Project, Workspace } from "../state/useServer";

export function CursorApprovals({
  workspaces,
  projects,
  connected,
  answer,
}: {
  workspaces: Workspace[];
  projects: Project[];
  connected: boolean;
  answer: (workspaceId: string, agentId: string, requestId: string, allow: boolean) => boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const pending = workspaces
    .flatMap((w) =>
      w.agents.flatMap((agent) =>
        (agent.cursorApprovals ?? []).map((request) => ({ w, agent, request })),
      ),
    )
    .sort((a, b) => a.request.expiresAt - b.request.expiresAt);
  if (!pending.length) return null;
  const { w, agent, request } = pending[0];
  const project = projects.find((p) => p.id === w.projectLink?.projectId)?.name ?? w.project;
  const respond = (allow: boolean) => answer(w.id, agent.id, request.id, allow);
  return (
    <aside className="cursor-approval" aria-label="Cursor approval">
      <button
        type="button"
        className="cursor-approval-heading"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}
      >
        <strong aria-live="polite">Cursor approval · {pending.length} pending</strong>
        <span>{collapsed ? "Review" : "Minimize"}</span>
      </button>
      {!collapsed && (
        <section key={request.id}>
          <strong>
            {project} / {w.name} · {agent.name}
          </strong>
          <div>
            {w.cwd} · {request.mode}
          </div>
          <pre dir="ltr">
            {request.title}
            {request.detail && "\n\n" + request.detail}
          </pre>
          <footer>
            <span>
              {connected
                ? `Expires ${new Date(request.expiresAt).toLocaleTimeString()}`
                : "Reconnecting…"}
            </span>
            <button
              type="button"
              disabled={!connected}
              className="btn-secondary"
              onClick={() => respond(false)}
            >
              Reject
            </button>
            <button
              type="button"
              disabled={!connected}
              className="btn-primary"
              onClick={() => respond(true)}
            >
              Allow once
            </button>
          </footer>
        </section>
      )}
    </aside>
  );
}
