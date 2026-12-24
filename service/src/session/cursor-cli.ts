import { developmentConfig, panelCommand } from "./cursor-permissions";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline";
import type { PanelToolset } from "../project/tools";
import { PanelMcpSocket } from "./panel-mcp";
import type { StreamEvent, UsageStats } from "./claude";
import { findModelOption } from "../config/presets";

export function cliModel(id: string, effort?: string) {
  const option = findModelOption(id);
  const variants = option?.cursorCli;
  if (!variants) return id.replace(/^cursor\//, "");
  const raw = variants[effort || option?.defaultEffort || ""];
  if (!raw) throw new Error(`No Cursor variant for ${id} at ${effort}`);
  return raw;
}

interface Frame {
  type: string;
  subtype?: string;
  timestamp_ms?: number;
  model_call_id?: string;
  session_id?: string;
  call_id?: string;
  tool_call?: Record<string, { args?: unknown; result?: unknown }>;
  message?: { content?: { type: string; text?: string }[] };
  result?: string;
  is_error?: boolean;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
  };
}

export interface CursorRunOptions {
  executable: string;
  cwd: string;
  model: string;
  effort?: string;
  sessionId: string | null;
  onSession: (id: string) => void;
  tools: PanelToolset | null;
  message: string;
  signal: AbortSignal;
  emit: (event: StreamEvent) => void;
  usage: UsageStats;
}
export async function runCursorCli(opts: CursorRunOptions): Promise<StreamEvent> {
  const { signal, tools, usage } = opts;
  const args = [
    "--trust",
    "--print",
    "--output-format",
    "stream-json",
    "--stream-partial-output",
    "--model",
    cliModel(opts.model, opts.effort),
  ];
  const mode = tools?.cursorPermission;
  if (mode === "trusted") args.push("--force");
  const env = { ...process.env };
  if (opts.sessionId) args.push("--resume", opts.sessionId);
  let dir: string | undefined;
  let socket: PanelMcpSocket | undefined;
  try {
    if (tools) {
      socket = new PanelMcpSocket(() => tools, undefined, undefined, false);
      await socket.listen();
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-team-cursor-"));
      const panel = path.join(dir, panelCommand);
      env.AGENT_TEAM_PANEL = panel;
      if (mode === "development") {
        env.CURSOR_CONFIG_DIR = developmentConfig(dir);
      }
      fs.writeFileSync(
        panel,
        `#!/usr/bin/env node
const [name, args] = process.argv.slice(2);
const socket = require("node:net").connect(${JSON.stringify(socket.path)});
const request = name && name !== "list"
  ? {method:"tools/call",params:{name,arguments:JSON.parse(args||"{}")}}
  : {method:"tools/list"};
socket.write(JSON.stringify({jsonrpc:"2.0",id:1,...request})+"\\n");
require("node:readline").createInterface({input:socket}).once("line", line=>{
  const {result,error}=JSON.parse(line);
  socket.end();
  if(error || result?.isError)process.exitCode=1;
  if(result?.content)console.log(result.content.map(c=>c.text).join("\\n"));
  else console.log(JSON.stringify(error??result));
});
`,
        { mode: 0o700 },
      );
    }
    signal.throwIfAborted();
    const proc = spawn(opts.executable, args, {
      cwd: opts.cwd,
      stdio: "pipe",
      env,
    });
    const stop = () => {
      proc.kill("SIGTERM");
      setTimeout(() => {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
      }, 5000).unref();
    };
    signal.addEventListener("abort", stop, { once: true });
    let stderr = "";
    let result: StreamEvent | undefined;
    const closed = new Promise<number | null>((resolve, reject) => {
      proc.once("error", reject);
      proc.once("close", resolve);
    });
    proc.stderr.on("data", (data: Buffer) => {
      stderr = (stderr + data.toString()).slice(-1500);
    });
    proc.stdin.on("error", () => {});
    // --stream-partial-output delivers both text deltas and the accumulated
    // text again before a tool or model boundary. Both can have timestamps.
    let segment = "";
    let possibleReplay = "";
    let hasText = false;
    const append = (content: string) => {
      if (!content) return;
      segment += content;
      hasText = true;
      opts.emit({ kind: "text_delta", content });
    };
    const lines = readline.createInterface({ input: proc.stdout });
    lines.on("line", (line) => {
      let frame: Frame;
      try {
        frame = JSON.parse(line) as Frame;
      } catch {
        return;
      }
      if (!frame || signal.aborted) return;
      if (frame.type === "system" && frame.session_id) opts.onSession(frame.session_id);
      if (frame.type === "assistant" && Array.isArray(frame.message?.content)) {
        const text = frame.message.content
          .map((block) => (block.type === "text" ? block.text : ""))
          .join("");
        if (!text) return;
        // A repeated delta can be intentional ("ha" + "ha"). Hold just an
        // ambiguous untagged echo until the next frame tells us which it is.
        if (possibleReplay) {
          if (text !== segment || (!frame.model_call_id && frame.timestamp_ms != null))
            append(possibleReplay);
          possibleReplay = "";
        }
        if (frame.model_call_id || frame.timestamp_ms == null) {
          append(text.startsWith(segment) ? text.slice(segment.length) : text);
          segment = "";
        } else if (text === segment) {
          possibleReplay = text;
        } else {
          append(text);
        }
        return;
      }
      if (["tool_call", "interaction_query", "usage", "result", "retry"].includes(frame.type)) {
        possibleReplay = "";
        segment = "";
      }
      if (frame.type === "tool_call" && frame.tool_call) {
        const [name, info] = Object.entries(frame.tool_call)[0] ?? [];
        if (name && info) {
          const done = frame.subtype === "completed";
          opts.emit({
            kind: done ? "tool_result" : "tool_use",
            toolName: name,
            toolUseId: frame.call_id,
            content: JSON.stringify(done ? info.result : info.args) ?? name,
          });
        }
      }
      if (frame.type === "result") {
        const stats = frame.usage;
        usage.input_tokens += stats?.inputTokens ?? 0;
        usage.output_tokens += stats?.outputTokens ?? 0;
        usage.cache_read_tokens += stats?.cacheReadTokens ?? 0;
        usage.cache_creation_tokens += stats?.cacheWriteTokens ?? 0;
        result = frame.is_error
          ? { kind: "error", content: frame.result || "Cursor failed" }
          : { kind: "result", content: frame.result ?? "", effort: opts.effort };
      }
    });
    const panelCli = mode === "development" ? env.AGENT_TEAM_PANEL : 'node "$AGENT_TEAM_PANEL"';
    const guide = tools
      ? `<panel_tools>Use the shell command ${panelCli} list to read tool schemas. Call a tool with ${panelCli} TOOL_NAME 'JSON_OBJECT'. These commands only work in this turn. Available tools: ${tools.tools.map((t) => t.name).join(", ")}.</panel_tools>\n`
      : "";
    proc.stdin.end(guide + opts.message);
    const code = await closed.finally(() => signal.removeEventListener("abort", stop));
    if (signal.aborted) return { kind: "result", content: "", interrupted: true };
    if (!result) throw new Error(stderr.trim() || `Cursor exited without a result (code ${code})`);
    if (!hasText && result.kind === "result") append(result.content);
    return result;
  } finally {
    socket?.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}
