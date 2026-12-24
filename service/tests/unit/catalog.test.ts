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
