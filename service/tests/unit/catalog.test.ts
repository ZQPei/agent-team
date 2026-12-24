import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runCursorCli } from "../../src/session/cursor-cli";
import { MODEL_OPTIONS } from "../../src/config/presets";

import { describe, it, expect } from "vitest";
import { cursorModels, codexModels, pickerModels } from "../../src/config/catalog";
describe("account model catalogs", () => {
  it("preserves Cursor variant ids across effort, fast and bare aliases", () => {
    const models = cursorModels(`Available models
auto - Auto (default)
gpt-5.3-codex-low - Codex 5.3 Low
gpt-5.3-codex - Codex 5.3
gpt-5.3-codex-high - Codex 5.3 High
gpt-5.5-extra-high - GPT-5.5 1M Extra High
grok-4.7-high-fast - Grok 4.7 High Fast\u200b
grok-4.7-low-fast - Grok 4.7 Low Fast
Tip: use --model`);
    expect(models.map((m) => m.label)).toEqual([
      "Auto",
      "Codex 5.3",
      "GPT-5.5 1M",
      "Grok 4.7 Fast",
    ]);
    expect(models[0].effortLevels).toEqual([]);
    expect(models[1].cursorCli?.medium).toBe("gpt-5.3-codex");
    expect(models[2].cursorCli?.xhigh).toBe("gpt-5.5-extra-high");
    expect(models[3].effortLevels).toEqual(["low", "high"]);
    expect(models[3].cursorCli?.low).toBe("grok-4.7-low-fast");
  });
  it("reads visible Codex efforts and context overrides without inventing unsupported levels", () => {
    const m = {
      slug: "gpt-example",
      display_name: "GPT Example",
      visibility: "list",
      default_reasoning_level: "low",
      supported_reasoning_levels: [{ effort: "low" }, { effort: "persistent" }],
      context_window: 272000,
      max_context_window: 872000,
    };
    const result = codexModels({
      models: [
        m,
        { ...m, slug: "hidden", visibility: "hide" },
        { ...m, slug: "small", max_context_window: 272000 },
      ],
    });
    expect(result.map((x) => x.id)).toEqual(["gpt-example", "gpt-example[1m]", "small"]);
    expect(result[1]).toMatchObject({
      effortLevels: ["low", "persistent"],
      defaultEffort: "low",
      contextWindow: 872000,
    });
  });
  it("keeps Claude out of the picker and respects disabled backends", () => {
    expect([...new Set(pickerModels(["agy"]).map((m) => m.backend))]).toEqual(["cursor", "codex"]);
  });
});

it("passes the exact CLI variant on resume and consumes streaming deltas only once", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "cursor-test-"));
  const executable = path.join(cwd, "fixture");
  const [model] = cursorModels("test-low-fast - Test Low Fast\ntest-high-fast - Test High Fast");
  MODEL_OPTIONS.push(model);
  try {
    fs.writeFileSync(
      executable,
      `#!/usr/bin/env node
const args=process.argv.slice(2);
if(args[args.indexOf("--model")+1]!=="test-low-fast" || args[args.indexOf("--resume")+1]!=="thread") process.exit(2);
const prompt=require("fs").readFileSync(0,"utf8");
if(!prompt.endsWith("hello")||!prompt.includes("ping"))process.exit(3);
const panel=process.env.AGENT_TEAM_PANEL;
require("fs").writeFileSync("panel-path",panel);
const run=(...args)=>require("child_process").execFileSync(process.execPath,[panel,...args],{encoding:"utf8"}).trim();
if(!run("list").includes("ping")||run("ping","{}")!=="pong")process.exit(4);
const message={content:[{type:"text",text:"PONG"}]};
for(const frame of [{type:"system",session_id:"thread"},{type:"assistant",message,timestamp_ms:1},{type:"assistant",message},{type:"result",result:"PONG",usage:{inputTokens:3,outputTokens:1}}])console.log(JSON.stringify(frame));`,
      { mode: 0o700 },
    );
    const chunks: string[] = [];
    const usage = {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
      turns: 0,
      duration_ms: 0,
    };
    const result = await runCursorCli({
      cwd,
      executable,
      model: model.id,
      effort: "low",
      sessionId: "thread",
      onSession: (id) => chunks.push(id),
      tools: {
        instructions: "",
        tools: [
          { name: "ping", description: "ping", shape: {}, handler: () => Promise.resolve("pong") },
        ],
      },
      message: "hello",
      signal: new AbortController().signal,
      emit: (e) => chunks.push(e.content),
      usage,
    });
    expect(chunks).toEqual(["thread", "PONG"]);
    expect(result).toEqual({ kind: "result", content: "PONG", effort: "low" });
    expect(usage.input_tokens).toBe(3);
    expect(fs.existsSync(fs.readFileSync(path.join(cwd, "panel-path"), "utf8"))).toBe(false);
  } finally {
    MODEL_OPTIONS.pop();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

it("keeps Cursor deltas once across tool calls, cumulative summaries and genuine repeated tokens", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "at-stream-"));
  try {
    const executable = path.join(cwd, "fixture");
    fs.writeFileSync(
      executable,
      `#!/usr/bin/env node
const send=v=>console.log(JSON.stringify(v));
const text=(text,model_call_id,timestamp_ms=1)=>send({type:'assistant',model_call_id,timestamp_ms,message:{content:[{type:'text',text}]}});
text('开始');text('检查。');text('开始检查。','m1');
send({type:'tool_call',subtype:'started',call_id:'test',tool_call:{readToolCall:{args:{}}}});
text('再试');text('再试');
send({type:'interaction_query'});
text('ha');text('ha');text('haha','m2');
send({type:'usage'});
text('OK');text('OK!',undefined,null);
send({type:'result',result:'OK!'});
`,
      { mode: 0o700 },
    );
    const events: string[] = [];
    await runCursorCli({
      cwd,
      executable,
      model: "cursor/auto",
      sessionId: null,
      onSession: () => {},
      message: "hello",
      signal: new AbortController().signal,
      tools: null,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
        turns: 0,
        duration_ms: 0,
      },
      emit: (e) => events.push(e.kind === "text_delta" ? e.content : e.kind),
    });
    expect(events).toEqual(["开始", "检查。", "tool_use", "再试", "ha", "ha", "OK", "!"]);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

it("isolates concurrent Cursor CLI modes without changing settings or losing resumed chats", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "at-perms-"));
  const old = process.env.CURSOR_CONFIG_DIR;
  try {
    const source = path.join(cwd, "source");
    process.env.CURSOR_CONFIG_DIR = source;
    fs.mkdirSync(path.join(source, "chats"), { recursive: true });
    const file = path.join(source, "cli-config.json");
    const original = JSON.stringify({
      approvalMode: "allowlist",
      sandbox: { mode: "enabled" },
      permissions: { allow: ["Shell(ls)", "Read(foo)"], deny: ["Shell(git log)"] },
    });
    fs.writeFileSync(file, original);
    const executable = path.join(cwd, "fixture");
    fs.writeFileSync(
      executable,
      `#!/usr/bin/env node
const fs=require("fs"),path=require("path"),cp=require("child_process");
const dir=process.env.CURSOR_CONFIG_DIR;
const input=fs.readFileSync(0,"utf8");
const mode=process.argv[process.argv.indexOf("--resume")+1];
const force=process.argv.includes("--force");
const config=JSON.parse(fs.readFileSync(path.join(dir,"cli-config.json")));
const chats=fs.realpathSync(path.join(dir,"chats"));
if(mode==="development"){
  if(!input.includes(process.env.AGENT_TEAM_PANEL+" list"))process.exit(2);
  if(cp.execFileSync(process.env.AGENT_TEAM_PANEL,["ping","{}"],{encoding:"utf8"}).trim()!=="pong")process.exit(3);
}
fs.writeFileSync(mode,JSON.stringify({dir,force,config,chats}));
console.log(JSON.stringify({type:"result",result:"done"}));
`,
      { mode: 0o700 },
    );
    await Promise.all(
      (["development", "restricted", "trusted"] as const).map((mode) =>
        runCursorCli({
          cwd,
          executable,
          model: "cursor/auto",
          sessionId: mode,
          onSession: () => {},
          message: "hello",
          signal: new AbortController().signal,
          tools: {
            cursorPermission: mode,
            instructions: "",
            tools: [
              {
                name: "ping",
                description: "ping",
                shape: {},
                handler: () => Promise.resolve("pong"),
              },
            ],
          },
          usage: {
            input_tokens: 0,
            output_tokens: 0,
            cache_read_tokens: 0,
            cache_creation_tokens: 0,
            turns: 0,
            duration_ms: 0,
          },
          emit: () => {},
        }),
      ),
    );
    const snapshot = (mode: string) =>
      JSON.parse(fs.readFileSync(path.join(cwd, mode), "utf8")) as {
        dir: string;
        force: boolean;
        chats: string;
        config: { permissions: { allow: string[] } };
      };
    const dev = snapshot("development");
    expect(dev).toMatchObject({
      force: false,
      chats: path.join(source, "chats"),
      config: {
        approvalMode: "allowlist",
        sandbox: { mode: "enabled" },
        permissions: { deny: ["Shell(git log)"] },
      },
    });
    expect(dev.config.permissions.allow).toEqual(
      expect.arrayContaining([
        "Shell(git status)",
        "Shell(npm run test)",
        "Shell(npm run build:ui)",
        expect.stringMatching(/^Shell\(\/.*\/agent-team-panel\)$/),
        "Read(foo)",
      ]),
    );
    for (const name of ["*", "bash", "node", "git", "npm", "sudo", "rm"])
      expect(dev.config.permissions.allow).not.toContain("Shell(" + name + ")");
    expect(fs.existsSync(dev.dir)).toBe(false);
    expect(snapshot("restricted")).toMatchObject({ dir: source, force: false });
    expect(snapshot("trusted")).toMatchObject({ dir: source, force: true });
    expect(fs.readFileSync(file, "utf8")).toBe(original);
  } finally {
    if (old === undefined) delete process.env.CURSOR_CONFIG_DIR;
    else process.env.CURSOR_CONFIG_DIR = old;
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
