export type Harness = "cursor" | "codex" | "agy" | "claude";

export const harnessNames = {
  cursor: "Cursor",
  codex: "Codex",
  agy: "Antigravity",
  claude: "Claude",
};

const colors = { cursor: "#729de0", codex: "#51b79b", agy: "#ae91df", claude: "#ce9271" };

export function numberName(number: number) {
  return String(number).padStart(2, "0");
}

// Use the same stable model ID for the dialog preview, allocation and restore.
// Ignore version, context window, speed and reasoning suffixes.
export function modelCode(model: string) {
  const parts = model
    .toLowerCase()
    .split("/")
    .pop()!
    .replace(/\[.*?\]/g, "")
    .split(/[-_.:]/);
  return (
    parts
      .filter(
        (part) =>
          /^[a-z][a-z0-9]*$/.test(part) &&
          !/^(?:none|minimal|low|medium|high|xhigh|max|ultra|persistent|fast|thinking|preview|latest|v\d+)$/.test(
            part,
          ),
      )
      .pop() ?? "agent"
  );
}

export function defaultAgentName(model: string, number: number) {
  const code = modelCode(model);
  const label = /^(?:gpt|glm)$/.test(code)
    ? code.toUpperCase()
    : code[0].toUpperCase() + code.slice(1);
  return `${label}-${numberName(number)}`;
}

// A blank name delegates allocation to the session, including concurrent adds.
export function agentIdentity(backend: Harness, customName = "") {
  const name = customName.trim();
  const avatar = Array.from(name || harnessNames[backend])[0].toUpperCase();
  return { name, avatar, color: colors[backend] };
}

export function rolePrefix(
  link?: { role: "lead" | "worker"; workerIndex?: number },
  agentNumber?: number,
) {
  if (!link) return "";
  const role =
    link.role === "lead"
      ? "[Lead]"
      : link.workerIndex == null
        ? "[Worker]"
        : `[Worker-${link.workerIndex}]`;
  return agentNumber ? `${role} #${agentNumber}` : role;
}

const rolePattern = /^(\[(?:Lead|Worker(?:-\d+)?)\])\s+(?:(#\d+)\s+)?/i;
// Chat renders the role separately but keeps the agent number beside its name.
export function splitAgentRole(name: string) {
  const prefix = rolePattern.exec(name)?.[1];
  return prefix
    ? { role: prefix.slice(1, -1), name: name.slice(prefix.length).trimStart() }
    : { role: null, name };
}

export function withoutRole(name: string) {
  return name.replace(rolePattern, "");
}

export function agentTag(name: string) {
  return rolePattern.exec(name)?.[2];
}

// Names may contain spaces. Match the longest known name at a word boundary,
// including unprefixed mentions from before a workspace changed roles.
export function agentMention<
  T extends {
    id: string;
    name: string;
    agentNumber?: number;
    autoNamed?: boolean;
    previousName?: string;
  },
>(text: string, agents: T[]) {
  const match = /(?:^|\s)@(\S+)/.exec(text);
  if (!match) return;
  const start = match.index + match[0].indexOf("@");
  const rest = text.slice(start + 1);
  let token = "";
  let agent: T | undefined;
  let ambiguous = false;
  for (const a of agents) {
    const role = rolePattern.exec(a.name);
    const bare = withoutRole(a.name);
    const labels = [a.id, a.name, bare];
    if (a.agentNumber) {
      labels.push("#" + a.agentNumber);
      if (a.autoNamed) labels.push(numberName(a.agentNumber));
    }
    if (a.previousName) {
      labels.push(a.previousName);
      if (role) {
        labels.push(`${role[1]} ${a.previousName}`);
        if (a.agentNumber) labels.push(`${role[1]} #${a.agentNumber} ${a.previousName}`);
      }
    }
    // Keep addresses from before the second agent joined usable.
    if (role?.[2]) labels.push(role[2], `${role[1]} ${bare}`);
    for (const label of labels) {
      if (!label || label.length < token.length || !rest.startsWith(label)) continue;
      if (rest.length > label.length && !/\s/.test(rest[label.length])) continue;
      if (label === token) {
        if (agent !== a) ambiguous = true;
        continue;
      }
      token = label;
      agent = a;
      ambiguous = false;
    }
  }
  token ||= match[1];
  return {
    start,
    end: start + 1 + token.length,
    token,
    agent: ambiguous ? undefined : agent,
    ambiguous,
  };
}
