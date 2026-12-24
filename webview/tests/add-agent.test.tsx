import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { recipientFor } from "../src/chat/multiSelect";
import { AddAgentDialog } from "../src/workspace/dialogs";
import type { ModelOption } from "../src/state/useServer";

const models: ModelOption[] = [
  {
    id: "claude-opus-5-5",
    label: "Opus 5.5",
    backend: "claude",
    effortLevels: ["low", "medium", "high", "xhigh", "max"],
  },
  {
    id: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
    backend: "codex",
    effortLevels: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
    defaultEffort: "medium",
  },
  {
    id: "cursor/gemini-4-argon",
    label: "Gemini 4 Argon",
    backend: "cursor",
    effortLevels: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  { id: "cursor/composer-2.5", label: "Composer", backend: "cursor", effortLevels: [] },
  {
    id: "agy/gemini-4-carbon",
    label: "Gemini 4 Carbon",
    backend: "agy",
    effortLevels: ["low", "medium", "high"],
    effort: "high",
    defaultEffort: "medium",
  },
  {
    id: "agy/gemini-4-neon",
    label: "Gemini 4 Neon",
    backend: "agy",
    effortLevels: ["low", "medium", "high", "xhigh"],
    defaultEffort: "high",
  },
];

const dialog = (list = models) => {
  const onAdd = vi.fn();
  const onClose = vi.fn();
  const utils = render(<AddAgentDialog models={list} onClose={onClose} onAdd={onAdd} />);
  const trigger = () => utils.getByRole("button", { name: "Model" });
  const openMenu = () => {
    if (trigger().getAttribute("aria-expanded") !== "true") fireEvent.click(trigger());
  };
  const toggleGroup = (backend: ModelOption["backend"]) => {
    openMenu();
    const head = utils.container.querySelector(
      `.model-picker-group[data-backend="${backend}"] .model-picker-group-head`,
    )!;
    fireEvent.click(head);
  };
  const pickModel = (id: string) => {
    openMenu();
    const opt = () =>
      utils.container.querySelector<HTMLButtonElement>(`.model-picker-option[data-model="${id}"]`);
    if (!opt()) {
      const backend = list.find((m) => m.id === id)!.backend;
      toggleGroup(backend);
    }
    fireEvent.click(opt()!);
  };
  const effort = () => utils.queryByLabelText("Reasoning effort") as HTMLSelectElement | null;
  const levels = () => [...effort()!.options].map((o) => o.textContent);
  return { ...utils, onAdd, onClose, trigger, openMenu, toggleGroup, pickModel, effort, levels };
};

describe("adding an agent", () => {
  it("routes full role names and existing custom mentions to the same agent", () => {
    const agents = ["[Lead] Review", "[Lead] Review bot"].map((name, i) => ({
      id: "a" + i,
      name,
      model: "m",
      isDefault: i === 0,
      color: "#fff",
      avatar: "R",
    }));
    for (const address of ["@[Lead] Review bot", "@Review bot", "@a1"]) {
      expect(recipientFor(agents, address + " check this").agent?.id).toBe("a1");
    }
  });

  it("previews the workspace role for automatic and custom names", () => {
    const d = render(
      <AddAgentDialog
        models={models}
        projectLink={{ projectId: "p", role: "worker", workerIndex: 0 }}
        onAdd={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(d.getByText("[Worker-0] Argon-01")).toBeTruthy();
    fireEvent.change(d.getByLabelText("Name (optional)"), { target: { value: "Reviewer" } });
    expect(d.getByText("[Worker-0] Reviewer")).toBeTruthy();
  });
  it("previews stable numbers and targets twins by tag or full label", () => {
    const d = render(
      <AddAgentDialog
        models={models}
        projectLink={{ projectId: "p", role: "worker", workerIndex: 0 }}
        nextAgentNumber={3}
        onAdd={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(d.getByText("[Worker-0] Argon-03")).toBeTruthy();
    const agents = [1, 3].map((n) => ({
      id: "a" + n,
      name: `[Worker-0] #${n} Twin`,
      model: "m",
      avatar: "T",
      color: "#fff",
      isDefault: n === 1,
    }));
    expect(recipientFor(agents, "@#3 go").agent?.id).toBe("a3");
    expect(recipientFor(agents, "@[Worker-0] #1 Twin go").agent?.id).toBe("a1");
    expect(recipientFor(agents, "@Twin go").agent).toBeUndefined();
  });

  it("pins four Gemini models ahead of Auto without changing the selected default", () => {
    const ids = [
      "auto",
      "composer-2.5",
      "gemini-helium",
      "gemini-4-hydrogen",
      "gemini-4-neon",
      "gemini-4-argon",
      "gemini-4-carbon",
    ];
    const list = ids.map((id) => ({
      id: "cursor/" + id,
      label: id,
      backend: "cursor" as const,
      effortLevels: [],
    }));
    const d = dialog(list);
    expect(d.trigger().textContent).toContain("auto");
    d.openMenu();
    const visible = () =>
      [...d.container.querySelectorAll<HTMLElement>(".model-picker-option")].map(
        (el) => el.dataset.model,
      );
    expect(visible()).toEqual([
      "cursor/gemini-4-neon",
      "cursor/gemini-4-carbon",
      "cursor/gemini-helium",
      "cursor/gemini-4-hydrogen",
      "cursor/auto",
      "cursor/composer-2.5",
      "cursor/gemini-4-argon",
    ]);
    fireEvent.change(d.getByLabelText("Search models"), { target: { value: "gemini" } });
    expect(visible()).toEqual([
      "cursor/gemini-4-neon",
      "cursor/gemini-4-carbon",
      "cursor/gemini-helium",
      "cursor/gemini-4-hydrogen",
      "cursor/gemini-4-argon",
    ]);
    expect(list[0].id).toBe("cursor/auto");
  });
  it("puts Cursor and Codex first, with no Claude or character presets", () => {
    const d = dialog();
    expect(d.trigger().textContent).toContain("Gemini 4 Argon");
    expect(d.container.querySelector(".preset-grid, img")).toBeNull();
    expect(d.queryByText("Kisara")).toBeNull();
    d.openMenu();
    expect(
      [...d.container.querySelectorAll(".model-picker-group")].map((g) =>
        g.getAttribute("data-backend"),
      ),
    ).toEqual(["cursor", "codex", "agy"]);
    expect(d.queryByText("Claude")).toBeNull();
    expect(d.container.querySelectorAll(".model-picker-option")).toHaveLength(5);
    d.toggleGroup("agy");
    expect(d.container.querySelector('[data-model="agy/gemini-4-carbon"]')).toBeNull();
  });
  it("previews the effective default, keeps custom names across changes and trims whitespace", () => {
    const d = dialog();
    const field = d.getByLabelText("Name (optional)") as HTMLInputElement;
    expect(field.placeholder).toBe("Argon-01");
    fireEvent.change(field, { target: { value: "  小助手  " } });
    d.pickModel("gpt-6.3-astra");
    fireEvent.change(d.effort()!, { target: { value: "persistent" } });
    expect(field.placeholder).toBe("Astra-01");
    fireEvent.click(d.getByText("Add"));
    expect(d.onAdd).toHaveBeenCalledWith(
      "小助手",
      "gpt-6.3-astra",
      "小",
      expect.any(String),
      undefined,
      "persistent",
    );
  });
  it("searches the full list and leaves automatic name allocation to the session", () => {
    const d = dialog();
    fireEvent.change(d.getByLabelText("Name (optional)"), { target: { value: "   " } });
    d.openMenu();
    const search = d.getByLabelText("Search models");
    fireEvent.change(search, { target: { value: "COMPOSER" } });
    expect(d.container.querySelectorAll(".model-picker-option")).toHaveLength(1);
    fireEvent.keyDown(search, { key: "Enter" });
    fireEvent.click(d.getByText("Add"));
    expect(d.onAdd.mock.calls[0][0]).toBe("");
  });
  it("jumps straight to the Codex group and clears filters on close", () => {
    const d = dialog();
    d.openMenu();
    fireEvent.click(d.getByRole("button", { name: "Codex" }));
    expect(d.container.querySelectorAll(".model-picker-option")).toHaveLength(1);
    d.pickModel("gpt-6.3-astra");
    d.openMenu();
    expect(d.container.querySelectorAll(".model-picker-option")).toHaveLength(5);
  });
  it("cannot add a hidden model when no choices remain", () => {
    const d = dialog([models[0]]);
    fireEvent.click(d.getByText("Add"));
    expect(d.onAdd).not.toHaveBeenCalled();
  });

  it("offers the effort levels of the model chosen, its default first", () => {
    const d = dialog();
    d.pickModel("agy/gemini-4-carbon");
    expect(d.levels()).toEqual(["default (high)", "low", "medium", "high"]);
    d.pickModel("gpt-6.3-astra");
    expect(d.levels()).toEqual([
      "default (medium)",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "ultra",
      "persistent",
    ]);
    d.pickModel("cursor/gemini-4-argon");
    expect(d.levels()).toEqual(["default (medium)", "low", "medium", "high"]);
    d.pickModel("cursor/composer-2.5");
    expect(d.effort()).toBeNull();
  });

  it("adds it at the effort chosen, kept across models that have it", () => {
    const d = dialog();
    fireEvent.change(d.effort()!, { target: { value: "high" } });
    d.pickModel("cursor/gemini-4-argon");
    expect(d.effort()!.value).toBe("high");
    d.pickModel("gpt-6.3-astra");
    expect(d.levels()).toEqual([
      "default (medium)",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "ultra",
      "persistent",
    ]);
    fireEvent.change(d.effort()!, { target: { value: "max" } });
    // Gemini has no max: back to its default.
    d.pickModel("cursor/gemini-4-argon");
    expect(d.effort()!.value).toBe("");
    fireEvent.change(d.effort()!, { target: { value: "low" } });
    fireEvent.click(d.getByText("Add"));
    expect(d.onAdd).toHaveBeenCalledWith(
      "",
      "cursor/gemini-4-argon",
      "A",
      expect.any(String),
      undefined,
      "low",
    );
  });

  it("closes the model menu before closing the dialog on Escape", () => {
    const d = dialog();
    d.openMenu();
    expect(d.container.querySelector(".model-picker-menu")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(d.container.querySelector(".model-picker-menu")).toBeNull();
    expect(d.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(d.onClose).toHaveBeenCalledTimes(1);
  });

  it("closes only the model menu when clicking another field or the backdrop while open", () => {
    const d = dialog();
    d.openMenu();
    fireEvent.mouseDown(d.getByLabelText("Name (optional)"));
    expect(d.container.querySelector(".model-picker-menu")).toBeNull();
    // Even if a click bubbles to the overlay after a mousedown inside the dialog,
    // the dialog stays open.
    const overlay = d.container.querySelector(".dialog-overlay")!;
    fireEvent.click(overlay);
    expect(d.onClose).not.toHaveBeenCalled();

    // Clicking the backdrop while the model menu is open closes the menu first.
    d.openMenu();
    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);
    expect(d.container.querySelector(".model-picker-menu")).toBeNull();
    expect(d.onClose).not.toHaveBeenCalled();

    // A second backdrop click dismisses the dialog.
    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);
    expect(d.onClose).toHaveBeenCalledTimes(1);
  });

  it("restores focus to the trigger after option selection or Escape from inside the menu", () => {
    const d = dialog();
    d.openMenu();
    const opt = d.container.querySelector<HTMLButtonElement>(
      '.model-picker-option[data-model="agy/gemini-4-neon"]',
    )!;
    opt.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.activeElement).toBe(d.trigger());

    d.openMenu();
    const opt2 = d.container.querySelector<HTMLButtonElement>(
      '.model-picker-option[data-model="agy/gemini-4-neon"]',
    )!;
    opt2.focus();
    fireEvent.click(opt2);
    expect(document.activeElement).toBe(d.trigger());
  });

  it("repositions and scrolls the selected option into view on arrow changes, capped to viewport space", () => {
    const origInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 200 });
    const scrollIntoView = vi.fn();
    const origScrollDesc = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      writable: true,
      value: scrollIntoView,
    });
    try {
      const d = dialog();
      let top = 100;
      vi.spyOn(d.trigger(), "getBoundingClientRect").mockImplementation(() => ({
        left: 20,
        top,
        bottom: top + 36,
        right: 320,
        width: 300,
        height: 36,
        x: 20,
        y: top,
        toJSON: () => {},
      }));
      d.openMenu();
      const menu = () => d.container.querySelector<HTMLElement>(".model-picker-menu")!;
      // Short viewport: 88px above - 4px gap = 84px max, never forced up to 140px.
      expect(parseInt(menu().style.maxHeight, 10)).toBeLessThanOrEqual(84);

      // Simulate dialog recentering after ArrowDown changes model (e.g. Effort hides/shows).
      top = 120;
      scrollIntoView.mockClear();
      fireEvent.keyDown(d.trigger(), { key: "ArrowDown" });
      expect(menu().style.bottom).toBe(`${200 - 120 + 4}px`);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origInnerHeight });
      if (origScrollDesc) {
        Object.defineProperty(Element.prototype, "scrollIntoView", origScrollDesc);
      } else {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    }
  });

  it("leaves the effort to the model when none is chosen", () => {
    const d = dialog();
    fireEvent.click(d.getByText("Add"));
    expect(d.onAdd.mock.calls[0][0]).toBe("");
    expect(d.onAdd.mock.calls[0][1]).toBe("cursor/gemini-4-argon");
    expect(d.onAdd.mock.calls[0][5]).toBeUndefined();
  });
});
