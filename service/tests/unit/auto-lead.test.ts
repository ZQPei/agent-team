import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LEAD_DELAY } from "../../src/project/auto-lead";
import { ProjectManager, SETTLE_MS, START_SPACING_MS } from "../../src/project/manager";
import { ProjectStore } from "../../src/project/store";
import { setupProjects, withTask } from "./projectHarness";

const id = "core/modules";
const task = {
  objective_id: id,
  task_id: "t1",
  title: "Build",
  task: "Implement modules and run tests",
  cwd: ".",
};
const accept = { objective_id: id, item_id: "t1", state: "done" };
const advance = (ms = LEAD_DELAY) => vi.advanceTimersByTimeAsync(ms);

describe("per-project Auto Lead", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  it("is opt-in, persists independently in the same folder and resumes once after restart", async () => {
    const { manager, base, root, host, create, session, call } = setupProjects();
    const { project, lead } = create("one");
    const two = manager.create("two", root);
    await withTask(call, lead);
    await advance();
    expect(session(lead).sent).toHaveLength(0);
    manager.setAutoLead(project.id, true);
    expect(new ProjectStore(base).get(project.id)?.autoLead).toBe(true);
    expect(manager.get(two.id)?.autoLead).toBeUndefined();
    expect(session(lead).panelTools!.instructions).not.toContain("only when the user asks");
    manager.close();
    const back = new ProjectManager(base, host);
    try {
      back.recheckWorkers();
      back.recheckWorkers();
      await advance();
      expect(session(lead).sent).toHaveLength(1);
      expect(session(lead).sent[0]).toContain(id);
    } finally {
      back.close();
    }
  });
  it("plans, assigns, reviews, sends back defects, verifies and retains a completed goal", async () => {
    const { manager, create, session, call, endTurn, workers, objectives } = setupProjects();
    const { project, lead } = create("auto");
    manager.setAutoLead(project.id, true);
    await call(lead, "write_objective", { id, title: "Build", goal: "Modules" });
    await advance();
    expect(session(lead).sent[0]).toContain("add_items");
    await call(lead, "add_items", { objective_id: id, tasks: ["implement"] });
    await call(lead, "start_session", task);
    const w = workers()[0];
    expect(w.projectLink?.isolated).toBe(true);
    expect(objectives()[0].tasks[0]).toMatchObject({ session: w.id, state: "doing" });
    await expect(call(lead, "start_session", task)).rejects.toThrow(/assigned/);
    await expect(call(lead, "update_item", accept)).rejects.toThrow(/review/);
    await expect(call(lead, "write_objective", { id, status: "done" })).rejects.toThrow(/Accept/);
    await expect(call(lead, "delete_objective", { id })).rejects.toThrow(/retain/);
    endTurn(lead);
    await advance(START_SPACING_MS);
    expect(session(lead).sent).toHaveLength(1);
    await call(w, "finish_task", { summary: "Missing tests" });
    endTurn(w);
    expect(objectives()[0].tasks[0].state).toBe("review");
    expect(session(lead).sent.at(-1)).toContain("Missing tests");
    await call(lead, "message_session", { session_id: w.id, message: "Add tests" });
    expect(objectives()[0].tasks[0].state).toBe("doing");
    endTurn(lead);
    await call(w, "finish_task", { summary: "Tests pass" });
    endTurn(w);
    await call(lead, "update_item", accept);
    await expect(call(lead, "write_objective", { id, status: "done" })).rejects.toThrow(/evidence/);
    await call(lead, "write_objective", { id, status: "done", context: "Verified tests passed" });
    endTurn(lead);
    expect(objectives()[0]).toMatchObject({ status: "done", context: "Verified tests passed" });
    await advance(60000);
    expect(session(lead).sent).toHaveLength(3);
  });
  it("skips later, blocked and undecided goals and bounds no-progress wakeups", async () => {
    const { manager, create, session, call, endTurn } = setupProjects();
    const { project, lead } = create("auto");
    manager.setAutoLead(project.id, true);
    await call(lead, "write_objective", {
      id: "core/base",
      title: "Base",
      goal: "prepare",
      status: "later",
    });
    await withTask(call, lead);
    await call(lead, "write_objective", { id, depends_on: ["core/base"] });
    await advance();
    expect(session(lead).sent).toHaveLength(0);
    await expect(call(lead, "start_session", task)).rejects.toThrow(/dependencies/);
    await call(lead, "write_objective", { id, depends_on: [] });
    await call(lead, "add_items", { objective_id: id, decisions: ["Target?"] });
    await advance();
    expect(session(lead).sent).toHaveLength(0);
    await call(lead, "update_item", { objective_id: id, item_id: "d1", outcome: "Linux" });
    await advance();
    endTurn(lead);
    await advance();
    endTurn(lead);
    await advance(60000);
    expect(session(lead).sent).toHaveLength(2);
  });
  it("disables pending wakeups, rejects stale dispatch and preserves manual control", async () => {
    const { manager, create, session, call, workers } = setupProjects();
    const { project, lead } = create("auto");
    await withTask(call, lead);
    manager.setAutoLead(project.id, true);
    const stale = session(lead).panelTools!.tools.find((t) => t.name === "start_session")!;
    manager.setAutoLead(project.id, false);
    await expect(stale.handler(task)).rejects.toThrow(/mode changed/);
    await advance();
    expect(session(lead).sent).toEqual([]);
    await call(lead, "start_session", { title: "manual", task: "check", cwd: "." });
    expect(workers()).toHaveLength(1);
  });
  it("reviews an idle worker's relayed reply after restart, never skipping acceptance", async () => {
    const { manager, create, call, workers, session, endTurn, restart, objectives } =
      setupProjects();
    const { project, lead } = create("auto");
    manager.setAutoLead(project.id, true);
    await withTask(call, lead);
    await call(lead, "start_session", task);
    const w = workers()[0];
    const submit = () => call(lead, "update_item", { ...accept, state: "review" });
    await expect(submit()).rejects.toThrow(/settled/);
    session(w).emit("event", {
      kind: "text_delta",
      content: "Verified output, finish_task unavailable.",
    });
    endTurn(w);
    await expect(submit()).rejects.toThrow(/settled/);
    await advance(SETTLE_MS);
    expect(session(lead).sent.at(-1)).toContain("update_item state review");
    restart(w);
    await expect(call(lead, "update_item", accept)).rejects.toThrow(/review/);
    await call(lead, "add_items", { objective_id: id, decisions: ["Accept fallback?"] });
    await expect(submit()).rejects.toThrow(/decisions/);
    await call(lead, "update_item", { objective_id: id, item_id: "d1", outcome: "Yes" });
    await submit();
    expect(objectives()[0].tasks[0].state).toBe("review");
    await call(lead, "update_item", accept);
    await call(lead, "write_objective", {
      id,
      status: "done",
      context: "Independently verified output",
    });
    expect(objectives()[0].status).toBe("done");
  });
  it.each(["stopped", "empty", "failed", "taken over"])(
    "rejects fallback submission for a worker whose turn was %s",
    async (reason) => {
      const { manager, create, call, workers, session, endTurn } = setupProjects();
      const { project, lead } = create("auto");
      manager.setAutoLead(project.id, true);
      await withTask(call, lead);
      await call(lead, "start_session", task);
      const w = workers()[0];
      if (reason !== "empty")
        session(w).emit("event", { kind: "text_delta", content: "partial output" });
      if (reason === "stopped") w.abortAll();
      if (reason === "failed")
        session(w).emit("event", { kind: "error", content: "connection failed" });
      endTurn(w);
      await advance(SETTLE_MS);
      if (reason === "taken over") {
        await w.sendMessage("user intervenes");
        endTurn(w);
      }
      await expect(call(lead, "update_item", { ...accept, state: "review" })).rejects.toThrow(
        /settled/,
      );
    },
  );
  it("caps concurrency and reports a worker that went silent without finishing", async () => {
    const { manager, create, session, call, workers, endTurn } = setupProjects();
    const { project, lead } = create("auto");
    manager.setAutoLead(project.id, true);
    await withTask(call, lead);
    await call(lead, "add_items", { objective_id: id, tasks: ["two", "three", "four"] });
    for (const task_id of ["t1", "t2", "t3"])
      await call(lead, "start_session", { ...task, task_id });
    await expect(call(lead, "start_session", { ...task, task_id: "t4" })).rejects.toThrow(/limit/);
    endTurn(workers()[0]);
    await advance(SETTLE_MS);
    expect(session(lead).sent.at(-1)).toContain("No report");
  });
  it("stops dispatching mid-turn without interrupting an assigned worker", async () => {
    const { manager, create, session, call, workers, endTurn } = setupProjects();
    const { project, lead } = create("auto");
    manager.setAutoLead(project.id, true);
    await withTask(call, lead);
    await advance();
    await call(lead, "start_session", task);
    manager.setAutoLead(project.id, false);
    await expect(call(lead, "start_session", task)).rejects.toThrow(/mode changed/);
    expect(workers()).toHaveLength(1);
    expect(session(workers()[0]).isRunning).toBe(true);
    endTurn(lead);
    await advance();
    expect(session(lead).sent).toHaveLength(1);
  });

  it("limits worker rework attempts and prevents repeated dispatch after archive", async () => {
    const { manager, create, call, workers, endTurn, session, objectives } = setupProjects();
    const { project, lead } = create("auto");
    manager.setAutoLead(project.id, true);
    await withTask(call, lead);
    await call(lead, "start_session", task);
    const w = workers()[0];
    const retry = () =>
      call(lead, "message_session", { session_id: w.id, message: "Fix failures" });
    for (let n = 0; n < 3; n++) {
      await call(w, "finish_task", { summary: "Test failure" });
      endTurn(w);
      if (n < 2) {
        await retry();
        endTurn(lead);
        await advance(START_SPACING_MS);
      }
    }
    await expect(retry()).rejects.toThrow(/Retry limit/);
    expect(objectives()[0].tasks[0].state).toBe("review");
    endTurn(lead);
    manager.setArchived(project.id, true);
    expect(manager.get(project.id)?.autoLead).toBe(false);
    expect(() => manager.setAutoLead(project.id, true)).toThrow(/Restore/);
    manager.setArchived(project.id, false);
    await advance(60000);
    expect(session(lead).sent).toHaveLength(3);
  });
});
