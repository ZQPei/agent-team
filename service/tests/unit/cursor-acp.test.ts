import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { DatabaseSync } from "node:sqlite";
import { CursorAcp, nextSelection } from "../../src/session/cursor-acp";
import { acpDirectory, prepareCursorSession } from "../../src/session/cursor-store";
import type { RpcMessage, Transport } from "../../src/session/codex-rpc";
import type { StreamEvent } from "../../src/session/claude";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "at-acp-test-"));
  vi.stubEnv("CURSOR_CONFIG_DIR", dir);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(dir, { recursive: true, force: true });
});

function seed() {
  const dbPath = path.join(
    dir,
    "chats",
    createHash("md5").update(dir).digest("hex"),
    "old",
    "store.db",
  );
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(
    "PRAGMA journal_mode=WAL; CREATE TABLE meta(value TEXT); INSERT INTO meta VALUES('first'); CREATE TABLE blobs(value BLOB); INSERT INTO blobs VALUES(x'0199');",
  );
  return db;
}

it("imports the committed WAL exactly once, keeps the CLI original and refuses missing ACP history", async () => {
  const db = seed();
  try {
    await prepareCursorSession(dir, "old", false);
    const dest = path.join(acpDirectory(), "old");
    expect(JSON.parse(fs.readFileSync(path.join(dest, "meta.json"), "utf8"))).toEqual({
      schemaVersion: 1,
      cwd: dir,
    });
    const copy = new DatabaseSync(path.join(dest, "store.db"));
    expect(copy.prepare("SELECT hex(value) AS x FROM blobs").get()?.x).toBe("0199");
    copy.exec("UPDATE meta SET value='second'");
    await prepareCursorSession(dir, "old", false);
    expect(copy.prepare("SELECT value FROM meta").get()?.value).toBe("second");
    expect(db.prepare("SELECT value FROM meta").get()?.value).toBe("first");
    copy.close();
    await expect(prepareCursorSession("/different", "old", true)).rejects.toThrow(/mismatch/);
    fs.rmSync(dest, { recursive: true });
    await expect(prepareCursorSession(dir, "old", true)).rejects.toThrow(/missing/);
    await expect(prepareCursorSession(dir, "../old", false)).rejects.toThrow(/Invalid/);
  } finally {
    db.close();
  }
});

it("selects ACP parameter values without silently falling back", () => {
  const config = (id: string, currentValue: string, ...values: string[]) => ({
    id,
    currentValue,
    options: values.map((value) => ({ value })),
  });
  expect(nextSelection([config("model", "old", "auto-smart")], "cursor/auto")).toEqual({
    configId: "model",
    value: "auto-smart",
  });
  const model = config("model", "grok-4.6");
  const fast = config("fast", "false", "true");
  expect(nextSelection([model, fast], "cursor/cursor-grok-4.6-fast")).toEqual({
    configId: "fast",
    value: "true",
  });
  expect(
    nextSelection(
      [model, config("reasoning", "high", "extra-high")],
      "cursor/cursor-grok-4.6",
      "xhigh",
    ),
  ).toEqual({ configId: "reasoning", value: "extra-high" });
  expect(() => nextSelection([model], "cursor/cursor-grok-4.6", "max")).toThrow(/effort/);
  expect(() => nextSelection([model], "cursor/unknown")).toThrow(/unknown/);
});

function fixture(mode: "development" | "restricted" | "trusted" = "development", replay = true) {
  const events: StreamEvent[] = [];
  const sent: RpcMessage[] = [];
  const changed = vi.fn();
  let receive: (msg: RpcMessage) => void;
  let end: (reason: string) => void;
  const update = (text: string) =>
    receive({
      method: "session/update",
      params: {
        sessionId: "old",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
      },
    });
  const init = { protocolVersion: 1, agentCapabilities: { loadSession: true } };
  const loaded = {
    sessionId: "old",
    configOptions: [
      { id: "model", currentValue: "gemini-4-neon" },
      { id: "reasoning_effort", currentValue: "high" },
    ],
  };
  const transport: Transport = {
    onMessage: (cb) => {
      receive = cb;
    },
    onClose: (cb) => {
      end = cb;
    },
    close: () => end("closed"),
    write: (msg) => {
      sent.push(msg);
      if (replay && msg.method === "session/load") update("old message");
      if (msg.method && ["initialize", "session/new", "session/load"].includes(msg.method))
        receive({ id: msg.id, result: msg.method === "initialize" ? init : loaded });
    },
  };
  const spawn = vi.fn(() => transport);
  const acp = new CursorAcp(changed, spawn);
  const controller = new AbortController();
  const run = (sessionId: string | null = null) =>
    acp.run({
      cwd: dir,
      executable: "cursor",
      sessionId,
      signal: controller.signal,
      onSession: () => {},
      emit: (e) => events.push(e),
      usage: {
        turns: 0,
        duration_ms: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
      },
      model: "cursor/gemini-4-neon",
      effort: "high",
      migrated: false,
      tools: { cursorPermission: mode, instructions: "", tools: [] },
      message: "hi",
    });
  const request = (id: number, sessionId = "old") =>
    receive({
      id,
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall: { title: "uname -s" },
        options: [
          { kind: "allow_always", optionId: "unsafe" },
          { kind: "allow_once", optionId: "yes" },
          { kind: "reject_once", optionId: "no" },
        ],
      },
    });
  const finish = () =>
    receive({
      id: sent.filter((m) => m.method === "session/prompt").at(-1)!.id,
      result: { stopReason: "end_turn" },
    });
  return { acp, controller, events, run, sent, request, update, finish, spawn };
}

it("ignores replay, handles simultaneous one-shot approvals, and rejects stale answers", async () => {
  seed().close();
  const { acp, events, run, sent, request, update, finish } = fixture();
  try {
    const turn = run("old");
    await vi.waitFor(() => expect(sent.at(-1)?.method).toBe("session/prompt"));
    expect(sent.map((x) => x.method)).toEqual(["initialize", "session/load", "session/prompt"]);
    update("hi");
    request(100);
    request(101);
    request(102, "another");
    const [a, b] = acp.approvals.list;
    expect(acp.approvals.list).toHaveLength(2);
    expect(acp.approvals.answer(b.id, false)).toBe(true);
    expect(acp.approvals.answer(a.id, true)).toBe(true);
    expect(acp.approvals.answer(a.id, true)).toBe(false);
    await vi.waitFor(() => expect(sent.filter((m) => m.result)).toHaveLength(3));
    finish();
    await turn;
    expect(events).toEqual([{ kind: "text_delta", content: "hi" }]);
    expect(sent).toEqual(
      expect.arrayContaining([
        { id: 102, result: { outcome: { outcome: "cancelled" } } },
        { id: 100, result: { outcome: { outcome: "selected", optionId: "yes" } } },
        { id: 101, result: { outcome: { outcome: "selected", optionId: "no" } } },
      ]),
    );
  } finally {
    acp.close();
  }
});

it.each(["restricted", "development", "trusted"] as const)(
  "uses %s permissions and cancels pending requests on timeout or interruption",
  async (mode) => {
    const { acp, controller, run, sent, request, finish, spawn } = fixture(mode);
    try {
      const turn = run();
      await vi.waitFor(() => expect(sent.at(-1)?.method).toBe("session/prompt"));
      expect(spawn.mock.calls[0]).toMatchObject([
        { args: mode === "trusted" ? ["--trust", "--force", "acp"] : ["--trust", "acp"] },
      ]);
      vi.useFakeTimers();
      request(99);
      await vi.advanceTimersByTimeAsync(600001);
      expect(acp.approvals.list).toEqual([]);
      expect(sent).toContainEqual({ id: 99, result: { outcome: { outcome: "cancelled" } } });
      request(100);
      controller.abort();
      expect(acp.approvals.list).toEqual([]);
      expect(sent.at(-1)?.method).toBe("session/cancel");
      finish();
      await turn;
    } finally {
      acp.close();
    }
  },
);

it("stops before prompting when the first ACP load returns no CLI history", async () => {
  seed().close();
  const { run, sent, acp } = fixture("restricted", false);
  try {
    await expect(run("old")).rejects.toThrow(/did not replay/);
    expect(sent.map((m) => m.method)).toEqual(["initialize", "session/load"]);
  } finally {
    acp.close();
  }
});
