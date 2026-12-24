import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const panelCommand = "agent-team-panel";

// Cursor matches a command followed by arguments. Avoid broad grants for
// interpreters, package managers or Git. npm scripts still execute project code.
const commands = [
  "pwd",
  "ls",
  "cd",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "rg",
  "which",
  "git status",
  "git diff",
  "git log",
  "git show",
  "git ls-files",
  "git rev-parse",
  "npm test",
  "npm run test",
  "npm run typecheck",
  "npm run check",
  "npm run lint",
  "npm run build",
  "npm run build:ui",
  "npm run preview:ui",
];

function rules(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((rule) => typeof rule === "string"))
    throw new Error("Invalid Cursor CLI permission list");
  return value;
}

// The CLI reads permissions AND resume data under CURSOR_CONFIG_DIR. Keep
// session storage, hooks and managed policies available while isolating each
// turn's config, even for concurrent projects sharing the same working tree.
export function cursorConfigRoot(): string {
  return path.resolve(
    process.env.CURSOR_CONFIG_DIR?.trim() ||
      (process.env.XDG_CONFIG_HOME?.trim()
        ? path.join(process.env.XDG_CONFIG_HOME, "cursor")
        : path.join(os.homedir(), ".cursor")),
  );
}
export function developmentConfig(turnDir: string): string {
  return isolatedConfig(turnDir, true);
}
export function isolatedConfig(
  turnDir: string,
  development: boolean,
  acpStore?: string,
  panelTools: string[] = [],
): string {
  const source = cursorConfigRoot();
  const dir = path.join(turnDir, "config");
  fs.mkdirSync(dir, { mode: 0o700 });
  const file = path.join(source, "cli-config.json");
  let config: Record<string, unknown> = {};
  try {
    config = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const permissions = config.permissions as Record<string, unknown> | undefined;
  if (
    permissions !== undefined &&
    (!permissions || typeof permissions !== "object" || Array.isArray(permissions))
  )
    throw new Error("Invalid Cursor CLI permissions");
  if (development) {
    const allow = rules(permissions?.allow).filter((rule) => !/^\s*(Shell|Bash)\s*\(/.test(rule));
    const panel = path.join(turnDir, panelCommand);
    if (!acpStore && !/^[/a-z0-9_.-]+$/i.test(panel))
      throw new Error("Cursor development mode needs a plain temporary directory path");
    config.permissions = {
      ...permissions,
      allow: [
        ...allow,
        ...panelTools
          .filter((name) => /^[a-z0-9_-]+$/i.test(name))
          .map((name) => `Mcp(panel:${name})`),
        ...(acpStore ? commands : [...commands, panel]).map((cmd) => `Shell(${cmd})`),
      ],
      deny: rules(permissions?.deny),
    };
    config.approvalMode = "allowlist";
  }
  if (acpStore) fs.symlinkSync(acpStore, path.join(dir, "acp-sessions"), "dir");
  fs.writeFileSync(path.join(dir, "cli-config.json"), JSON.stringify(config), { mode: 0o600 });
  fs.mkdirSync(path.join(source, "chats"), { recursive: true, mode: 0o700 });
  for (const name of [
    "chats",
    "managed",
    "hooks.json",
    "hooks",
    "rules",
    "skills",
    "skills-cursor",
    "plugins",
    "mcp.json",
    "mcp-approvals.json",
    "sandbox.json",
    "sandbox-policies",
    "blocklist",
  ]) {
    const original = path.join(source, name);
    if (fs.existsSync(original)) fs.symlinkSync(original, path.join(dir, name));
  }
  return dir;
}
