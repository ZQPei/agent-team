import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { CursorApproval, CursorPermission } from "../../../shared/cursor-permission";
import {
  spawnAcp,
  type ConfigOption,
  type PromptResponse,
  type SessionResponse,
  type SessionUpdate,
  type ToolCall,
} from "./acp";
import { AppServerClient } from "./codex-rpc";
import type { CursorRunOptions } from "./cursor-cli";
import { isolatedConfig } from "./cursor-permissions";
import { acpDirectory, prepareCursorSession } from "./cursor-store";
import { PanelMcpSocket } from "./panel-mcp";
import type { ContextUsage, StreamEvent } from "./claude";

type Run = CursorRunOptions & { migrated: boolean; providerEnv?: Record<string, string> };
type Selection = { configId: string; value: string };
export function nextSelection(
  options: ConfigOption[],
  model: string,
  effort?: string,
): Selection | undefined {
  const fast = model.endsWith("-fast");
  const base = model
    .replace(/^cursor\//, "")
    .replace(/^cursor-/, "")
    .replace(/-fast$/, "");
  const select = (id: string, value: string) => {
    const opt = options.find((x) => x.id === id);
    if (opt?.currentValue === value) return;
    if (!opt?.options?.some((x) => x.value === value))
      throw new Error(`Cursor ACP does not offer ${id}=${value} for ${model}`);
    return { configId: id, value };
  };
  const change = select("model", base === "auto" ? "auto-smart" : base);
  if (change) return change;
  // Ergo exposes a single fixed medium variant in the CLI and no ACP effort control.
  if (effort && !(base === "aws-bedrock-ergo-1-0" && effort === "medium")) {
    const level = options.find((x) =>
      ["reasoning", "reasoning_effort", "effort", "thought_level"].includes(x.id),
    );
    if (!level) throw new Error(`Cursor ACP does not offer effort for ${model}`);
    const value =
      effort === "xhigh" && level.options?.some((x) => x.value === "extra-high")
        ? "extra-high"
        : effort;
    const set = select(level.id, value);
    if (set) return set;
  }
  if (fast || options.some((x) => x.id === "fast")) return select("fast", String(fast));
}

const cancelled = { outcome: { outcome: "cancelled" } };
type Choice = { optionId: string; kind: string };
type Pending = { info: CursorApproval; finish(allow?: boolean): void };
class Approvals {
  private pending = new Map<string, Pending>();
  constructor(private changed: () => void) {}
  get list() {
    return Array.from(this.pending.values(), (p) => p.info);
  }
  answer(id: string, allow: boolean) {
    const p = this.pending.get(id);
    if (!p) return false;
    p.finish(allow);
    return true;
  }
  clear() {
    for (const p of this.pending.values()) p.finish();
  }
  async ask(params: Record<string, unknown>, mode: CursorPermission) {
    const tool = params.toolCall as ToolCall | undefined;
    const choices = params.options as Choice[] | undefined;
    if (!tool?.title || !Array.isArray(choices)) return cancelled;
    const allowOnce = choices.find((c) => c.kind === "allow_once")?.optionId;
    const rejectOnce = choices.find((c) => c.kind === "reject_once")?.optionId;
    if (!allowOnce) return cancelled;
    const detail = [
      tool.rawInput === undefined ? "" : JSON.stringify(tool.rawInput, null, 2),
      ...(tool.content ?? []).map((c) =>
        c.type === "diff"
          ? `${c.path}\nBefore:\n${c.oldText ?? ""}\nAfter:\n${c.newText ?? ""}`
          : (c.content?.text ?? JSON.stringify(c)),
      ),
    ]
      .filter(Boolean)
      .join("\n");
    const id = randomUUID();
    const timeout = 10 * 60_000;
    const info = { id, title: tool.title, detail, mode, expiresAt: Date.now() + timeout };
    return new Promise((resolve) => {
      const finish = (allow?: boolean) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        const optionId =
          allow === undefined || Date.now() >= info.expiresAt
            ? undefined
            : allow
              ? allowOnce
              : rejectOnce;
        resolve(optionId ? { outcome: { outcome: "selected", optionId } } : cancelled);
        this.changed();
      };
      const timer = setTimeout(finish, timeout);
      this.pending.set(id, { info, finish });
      this.changed();
    });
  }
}

class Turn {
  private thought = "";
  private calls = new Map<string, string>();
  private context?: ContextUsage;
  constructor(readonly run: Run) {}
  private flush() {
    if (this.thought) this.run.emit({ kind: "thinking", content: this.thought });
    this.thought = "";
  }
  update(u: SessionUpdate) {
    const { emit } = this.run;
    switch (u.sessionUpdate) {
      case "agent_thought_chunk":
      case "agent_message_chunk": {
        const content = u.content.text;
        if (!content) return;
        if (u.sessionUpdate === "agent_thought_chunk") {
          this.thought += content;
          emit({ kind: "thinking_delta", content });
        } else {
          this.flush();
          emit({ kind: "text_delta", content });
        }
        break;
      }
      case "tool_call":
      case "tool_call_update": {
        this.flush();
        const toolUseId = u.toolCallId;
        const toolName = this.calls.get(toolUseId) ?? u.title ?? u.kind ?? "Cursor";
        if (!this.calls.has(toolUseId)) {
          this.calls.set(toolUseId, toolName);
          emit({
            kind: "tool_use",
            toolUseId,
            toolName,
            content: JSON.stringify(u.rawInput) ?? toolName,
          });
        }
        if (u.status === "completed" || u.status === "failed") {
          const content =
            u.content?.map((c) => c.content?.text ?? JSON.stringify(c)).join("\n") ||
            JSON.stringify(u.rawOutput) ||
            u.status;
          emit({ kind: "tool_result", toolUseId, toolName, content });
          this.calls.delete(toolUseId);
        }
        break;
      }
      case "usage_update":
        if (u.used != null && u.size) this.context = { tokens: u.used, window: u.size };
    }
  }
  result(r: PromptResponse): StreamEvent {
    this.flush();
    const { usage, effort } = this.run;
    usage.input_tokens += r.usage?.inputTokens ?? 0;
    usage.output_tokens += r.usage?.outputTokens ?? 0;
    usage.cache_read_tokens += r.usage?.cachedReadTokens ?? 0;
    usage.cache_creation_tokens += r.usage?.cachedWriteTokens ?? 0;
    if (r.stopReason === "cancelled") return { kind: "result", content: "", interrupted: true };
    if (r.stopReason !== "end_turn")
      return { kind: "error", content: `Cursor stopped: ${r.stopReason}` };
    return { kind: "result", content: "", effort, context: this.context };
  }
}

interface Connection {
  rpc: AppServerClient;
  dir: string;
  socket?: PanelMcpSocket;
  sessionId?: string;
  key: string;
  options: ConfigOption[];
  turn?: Turn;
  idle?: NodeJS.Timeout;
}

// One process per active agent. The database outlives the process. Only
// prompt-time events are forwarded, never the replay emitted by session/load.
export class CursorAcp {
  private current?: Connection;
  readonly approvals: Approvals;
  constructor(
    changed: () => void,
    private spawn = spawnAcp,
  ) {
    this.approvals = new Approvals(changed);
  }
  close() {
    const c = this.current;
    if (!c) return;
    this.current = undefined;
    clearTimeout(c.idle);
    this.approvals.clear();
    c.socket?.close();
    if (!c.rpc.closed) c.rpc.close();
    fs.rmSync(c.dir, { recursive: true, force: true });
  }
  private async open(run: Run, mode: CursorPermission, key: string) {
    const { cwd, executable, sessionId, signal } = run;
    if (sessionId) await prepareCursorSession(cwd, sessionId, run.migrated);
    signal.throwIfAborted();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-team-cursor-acp-"));
    let c: Connection;
    let replayed = false;
    try {
      const env = {
        ...process.env,
        ...run.providerEnv,
        CURSOR_CONFIG_DIR: isolatedConfig(
          dir,
          mode === "development",
          acpDirectory(),
          run.tools?.tools.map((t) => t.name),
        ),
      };
      const args = mode === "trusted" ? ["--trust", "--force", "acp"] : ["--trust", "acp"];
      const rpc = new AppServerClient(this.spawn({ executable, cwd, args, env }), {
        notification: (method, p) => {
          if (this.current !== c || method !== "session/update" || !p.update) return;
          const update = p.update as SessionUpdate;
          if (
            !c.sessionId &&
            sessionId &&
            p.sessionId === sessionId &&
            (update.sessionUpdate === "user_message_chunk" ||
              update.sessionUpdate === "agent_message_chunk")
          )
            replayed = true;
          if (p.sessionId === c.sessionId) c.turn?.update(update);
        },
        request: async (method, p) => {
          if (
            this.current !== c ||
            !c.turn ||
            c.turn.run.signal.aborted ||
            method !== "session/request_permission" ||
            p.sessionId !== c.sessionId
          )
            return cancelled;
          return this.approvals.ask(p, mode);
        },
        close: () => {
          if (this.current === c) this.close();
        },
      });
      c = { rpc, dir, key, options: [] };
      this.current = c;
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw e;
    }
    const init = await c.rpc.request<{
      protocolVersion: number;
      agentCapabilities?: { loadSession?: boolean };
    }>("initialize", {
      protocolVersion: 1,
      clientCapabilities: { _meta: { parameterizedModelPicker: true } },
      clientInfo: { name: "agent-team", version: "1" },
    });
    if (init.protocolVersion !== 1 || (sessionId && !init.agentCapabilities?.loadSession))
      throw new Error("Cursor ACP v1 with session/load is required");
    if (run.tools?.tools.length) {
      c.socket = new PanelMcpSocket(
        () => c.turn?.run.tools ?? run.tools,
        undefined,
        undefined,
        false,
      );
      await c.socket.listen();
    }
    const loaded = await c.rpc.request<SessionResponse>(
      sessionId ? "session/load" : "session/new",
      {
        cwd,
        mcpServers: c.socket ? [c.socket.command("panel")] : [],
        ...(sessionId && { sessionId }),
      },
    );
    signal.throwIfAborted();
    if (sessionId && loaded.sessionId && sessionId !== loaded.sessionId)
      throw new Error("Cursor ACP loaded another session");
    if (sessionId && !run.migrated && !replayed)
      throw new Error(
        "Cursor ACP did not replay the CLI history. Stopped before sending your message.",
      );
    c.sessionId = sessionId ?? loaded.sessionId;
    if (!c.sessionId) throw new Error("Cursor ACP did not return a session ID");
    run.onSession(c.sessionId);
    c.options = loaded.configOptions ?? [];
    return c;
  }
  async run(run: Run): Promise<StreamEvent> {
    const { signal } = run;
    const mode = run.tools?.cursorPermission ?? "restricted";
    const key = JSON.stringify([
      run.executable,
      run.cwd,
      mode,
      run.tools?.tools.map((t) => t.name),
    ]);
    if (this.current && (this.current.key !== key || this.current.sessionId !== run.sessionId))
      this.close();
    clearTimeout(this.current?.idle);
    const cancel = () => {
      const c = this.current;
      this.approvals.clear();
      if (c?.turn) {
        c.rpc.notify("session/cancel", { sessionId: c.sessionId });
        c.idle = setTimeout(() => {
          if (this.current === c) this.close();
        }, 3000);
      } else this.close();
    };
    signal.addEventListener("abort", cancel, { once: true });
    const timeout = setTimeout(() => this.close(), 180_000);
    try {
      signal.throwIfAborted();
      const c = this.current ?? (await this.open(run, mode, key));
      const sessionId = c.sessionId;
      for (let step = 0; ; step++) {
        signal.throwIfAborted();
        const update = nextSelection(c.options, run.model, run.effort);
        if (!update) break;
        if (step >= 5) throw new Error("Cursor ACP could not apply the selected model and effort");
        const result = await c.rpc.request<SessionResponse>("session/set_config_option", {
          sessionId,
          ...update,
        });
        c.options = result.configOptions ?? [];
      }
      clearTimeout(timeout);
      const turn = new Turn(run);
      c.turn = turn;
      const result = await c.rpc.request<PromptResponse>("session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: run.message }],
      });
      c.turn = undefined;
      clearTimeout(c.idle);
      c.idle = setTimeout(() => {
        if (this.current === c) this.close();
      }, 300_000);
      c.idle.unref();
      return turn.result(result);
    } catch (e) {
      this.close();
      throw e;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      this.approvals.clear();
    }
  }
}
