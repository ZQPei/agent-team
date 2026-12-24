import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { MODEL_OPTIONS, type ModelOption } from "./presets";

const codexCache = z.object({
  models: z.array(
    z.object({
      slug: z.string(),
      display_name: z.string(),
      visibility: z.string(),
      default_reasoning_level: z.string().nullish(),
      supported_reasoning_levels: z.array(z.object({ effort: z.string() })),
      context_window: z.number().nullish(),
      max_context_window: z.number().nullish(),
      service_tiers: z.array(z.object({ id: z.string() })).nullish(),
    }),
  ),
});

export function codexModels(cache: unknown): ModelOption[] {
  return codexCache.parse(cache).models.flatMap((m) => {
    if (m.visibility !== "list") return [];
    const entry: ModelOption = {
      backend: "codex",
      id: m.slug,
      label: m.display_name.replace(/-(Astra|Sol|Terra|Luna)$/, " $1"),
      effortLevels: m.supported_reasoning_levels.map((r) => r.effort),
      defaultEffort: m.default_reasoning_level ?? undefined,
      contextWindow: m.context_window ?? undefined,
      fastTier: m.service_tiers?.find((t) => t.id === "priority")?.id,
    };
    const max = m.max_context_window;
    return max && max >= 800_000 && max > (m.context_window ?? 0)
      ? [entry, { ...entry, id: m.slug + "[1m]", label: entry.label + " (1M)", contextWindow: max }]
      : [entry];
  });
}

const levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
export function cursorModels(output: string): ModelOption[] {
  const groups = new Map<string, ModelOption>();
  for (const line of output.replace(/\u200b/g, "").split(/\r?\n/)) {
    const row = /^([\w./-]+) - (.+)$/.exec(line.trim());
    if (!row) continue;
    const [, raw, title] = row;
    const suffix =
      /-(extra-high|minimal|none|low|medium|high|xhigh|max|ultra|persistent)(-fast)?$/.exec(raw);
    const base = suffix ? raw.slice(0, suffix.index) + (suffix[2] ?? "") : raw;
    const level = suffix?.[1].replace("extra-high", "xhigh") ?? "";
    const label = title
      .replace(/ \(default\)$/i, "")
      .replace(
        / (Extra High|Minimal|None|Low|Medium|High|Xhigh|Max|Ultra|Persistent)(?= Fast$|$)/i,
        "",
      );
    let entry = groups.get(base);
    if (!entry) {
      entry = { id: "cursor/" + base, backend: "cursor", label, effortLevels: [], cursorCli: {} };
      groups.set(base, entry);
    }
    entry.cursorCli![level] = raw;
  }
  for (const entry of groups.values()) {
    const variants = entry.cursorCli!;
    if (variants[""] && Object.keys(variants).length > 1 && !variants.medium) {
      variants.medium = variants[""];
      delete variants[""];
    }
    const available = levels.filter((l) => variants[l]);
    entry.effortLevels = available;
    entry.defaultEffort = available.includes("medium")
      ? "medium"
      : available.includes("high")
        ? "high"
        : available[0];
  }
  return [...groups.values()];
}

function replace(backend: "codex" | "cursor", entries: ModelOption[]) {
  if (!entries.length) return;
  const old = MODEL_OPTIONS.filter((m) => m.backend !== backend);
  MODEL_OPTIONS.splice(0, MODEL_OPTIONS.length, ...old, ...entries);
}

export function pickerModels(disabled: string[] = []) {
  return ["cursor", "codex", "agy"].flatMap((backend) =>
    disabled.includes(backend)
      ? []
      : MODEL_OPTIONS.filter((m) => m.backend === backend).map((m) => ({
          id: m.id,
          label: m.label,
          backend: m.backend,
          effort: m.effort,
          defaultEffort: m.defaultEffort,
          effortLevels: m.effortLevels,
        })),
  );
}

export function watchCatalog(baseDir: string, changed: () => void) {
  const cli = process.env.AGENT_TEAM_CURSOR_EXECUTABLE;
  const cache = path.join(baseDir, ".agent-team", "cache", "cursor-models.txt");
  const codex = path.join(
    process.env.CODEX_HOME || path.join(os.homedir(), ".codex"),
    "models_cache.json",
  );
  if (cli && fs.existsSync(cache)) {
    try {
      replace("cursor", cursorModels(fs.readFileSync(cache, "utf8")));
    } catch {
      console.warn("Cursor model cache unreadable");
    }
  }
  const refresh = async () => {
    const before = JSON.stringify(pickerModels());
    if (fs.existsSync(codex)) {
      try {
        replace("codex", codexModels(JSON.parse(fs.readFileSync(codex, "utf8"))));
      } catch {
        console.warn("Codex model cache unreadable, keeping last catalog");
      }
    }
    if (cli) {
      try {
        const { stdout } = await promisify(execFile)(cli, ["--list-models"], {
          timeout: 30000,
          killSignal: "SIGKILL",
          env: { ...process.env, NO_COLOR: "1" },
        });
        const entries = cursorModels(stdout);
        if (!entries.length) throw new Error("empty");
        replace("cursor", entries);
        fs.mkdirSync(path.dirname(cache), { recursive: true });
        fs.writeFileSync(cache, stdout, { mode: 0o600 });
      } catch {
        console.warn("Cursor catalog refresh failed, keeping last catalog");
      }
    }
    if (before !== JSON.stringify(pickerModels())) queueMicrotask(changed);
  };
  void refresh();
  setInterval(() => void refresh(), 30 * 60_000).unref();
}
