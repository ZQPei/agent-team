import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, act } from "@testing-library/react";
import { SubAgentItem, StepGroup, MessageItem, CreateWorkspaceDialog } from "../src/App";
import { AgentAvatar } from "../src/workspace/avatar";
import { HostInfo } from "../src/state/useServer";
import { StreamEvent, Message, AgentInfo } from "../src/state/useServer";

const sa = (over: Partial<NonNullable<StreamEvent["subagent"]>> = {}): StreamEvent => ({
  kind: "subagent_start",
  content: "",
  subagent: { taskId: "task-1", description: "explore the repo", agentType: "Explore", ...over },
});

describe("SubAgentItem", () => {
  it("shows a cancel button while running and reports the taskId", () => {
    const onCancel = vi.fn();
    const { container, getByTitle } = render(
      <SubAgentItem ev={sa({ status: "running" })} onCancel={onCancel} />,
    );

    fireEvent.click(getByTitle("Cancel this subagent"));
    expect(onCancel).toHaveBeenCalledWith("task-1");
    // Clicking cancel must not toggle the details open.
    expect(container.querySelector(".subagent-details")).toBeNull();
  });

  it("hides the cancel button once the subagent is done", () => {
    const { container } = render(
      <SubAgentItem ev={sa({ status: "completed" })} onCancel={() => {}} />,
    );
    expect(container.querySelector(".btn-cancel-subagent")).toBeNull();
    expect(container.querySelector(".subagent-item")!.className).toContain("subagent-completed");
  });

  it("renders a stopped subagent with its own status style", () => {
    const { container } = render(<SubAgentItem ev={sa({ status: "stopped" })} />);
    expect(container.querySelector(".subagent-item")!.className).toContain("subagent-stopped");
  });

  it("renders nested subagents as nested SubAgentItems with merged lifecycle", () => {
    const nestedEvents: StreamEvent[] = [
      { kind: "tool_use", content: "Read /a", toolUseId: "t1" },
      {
        kind: "subagent_start",
        content: "",
        subagent: { taskId: "nested-1", description: "inner search", agentType: "Explore" },
      },
      {
        kind: "subagent_done",
        content: "",
        subagent: { taskId: "nested-1", description: "", status: "completed" },
      },
    ];
    const { container, getByText } = render(
      <SubAgentItem ev={sa({ status: "running", events: nestedEvents })} />,
    );
    fireEvent.click(container.querySelector(".subagent-header")!);

    const items = container.querySelectorAll(".subagent-item");
    expect(items).toHaveLength(2); // parent + one nested (start/done folded)
    expect(items[1].className).toContain("subagent-completed");
    expect(getByText("inner search")).toBeTruthy();
    // The nested lifecycle events must not leak into the regular event list.
    expect(container.querySelectorAll(".event-subagent_start")).toHaveLength(0);
  });
});

describe("StepGroup", () => {
  it("renders subagents as sibling blocks, not inside the step box", () => {
    const events: StreamEvent[] = [
      { kind: "tool_use", content: "Bash ls", toolUseId: "t1" },
      sa({ status: "running" }),
    ];
    const { container } = render(<StepGroup group={{ step: 0, events }} />);

    const item = container.querySelector(".subagent-item")!;
    expect(item).toBeTruthy();
    expect(item.closest(".step-group")).toBeNull();
    expect(container.querySelector(".step-group")).toBeTruthy();
  });

  it("omits the step box entirely when a segment only contains a subagent", () => {
    const { container } = render(<StepGroup group={{ step: 0, events: [sa()] }} />);
    expect(container.querySelector(".step-group")).toBeNull();
    expect(container.querySelector(".subagent-item")).toBeTruthy();
  });
});

describe("MessageItem", () => {
  const agents: AgentInfo[] = [
    {
      id: "a1",
      name: "Alice",
      model: "claude-fable-5",
      avatar: "🤖",
      color: "#888",
      isDefault: true,
    },
  ];
  const msg = (over: Partial<Message>): Message => ({
    id: "m1",
    kind: "agent",
    agentId: "a1",
    content: "",
    timestamp: 0,
    status: "done",
    ...over,
  });

  it("renders subagents outside the collapsed events box", () => {
    const events: StreamEvent[] = [
      { kind: "thinking", content: "hmm" },
      sa({ status: "completed" }),
    ];
    const { container } = render(<MessageItem msg={msg({ events })} agents={agents} />);

    const item = container.querySelector(".subagent-item")!;
    expect(item).toBeTruthy();
    expect(item.closest(".step-group")).toBeNull();
    expect(container.querySelector(".step-group")).toBeTruthy();
  });

  it("collapses only an old Cursor progress echo before a tool, preserving the final answer", () => {
    const progress = "I will inspect this project and then run the relevant tests.";
    const content = progress + progress + "Complete. Complete.";
    const events: StreamEvent[] = [
      { kind: "tool_use", toolName: "readToolCall", content: "Read", contentOffset: 0 },
      {
        kind: "tool_use",
        toolName: "grepToolCall",
        content: "Search",
        contentOffset: progress.length * 2,
      },
    ];
    const item = (model: string) => (
      <MessageItem msg={msg({ model, content, events })} agents={agents} />
    );
    const { container, rerender } = render(item("cursor/gpt-6.3-astra"));
    expect(container.textContent?.split(progress)).toHaveLength(2);
    expect(container.textContent).toContain("Complete. Complete.");
    rerender(item("gpt-6.3-astra"));
    expect(container.textContent).toContain(progress + progress);
  });

  it("interleaves text segments and event groups by contentOffset", () => {
    const part1 = "Let me read the file first.";
    const part2 = "Done — the bug is in the parser.";
    const events: StreamEvent[] = [
      {
        kind: "tool_use",
        content: "Read /a",
        toolUseId: "t1",
        contentOffset: part1.length,
      },
      { ...sa({ status: "completed" }), contentOffset: part1.length },
    ];
    const { container, getByText } = render(
      <MessageItem msg={msg({ content: part1 + part2, events })} agents={agents} />,
    );

    // Both text segments render, split around the event group.
    expect(getByText(part1)).toBeTruthy();
    expect(getByText(part2)).toBeTruthy();
    // The subagent renders as a standalone block outside the step box.
    const item = container.querySelector(".subagent-item")!;
    expect(item).toBeTruthy();
    expect(item.closest(".step-group")).toBeNull();
    expect(container.querySelector(".step-group")).toBeTruthy();
  });

  it("keeps an opened step box open when the first text of the reply arrives", () => {
    const events: StreamEvent[] = [
      { kind: "thinking", content: "plan", contentOffset: 0 },
      { kind: "tool_use", toolName: "Read", content: "**Read** `a.ts`", contentOffset: 0 },
    ];
    const live = msg({ events, status: "streaming" });
    const { container, rerender } = render(<MessageItem msg={live} agents={agents} />);
    fireEvent.click(container.querySelector(".step-header")!);
    expect(container.querySelector(".step-group.open")).not.toBeNull();
    rerender(<MessageItem msg={{ ...live, content: "Found it" }} agents={agents} />);
    expect(container.querySelector(".step-group.open")).not.toBeNull();
    expect(container.textContent).toContain("Found it");
  });

  it("shows a forwarded message's agent avatar as an image", () => {
    const { container } = render(
      <MessageItem
        msg={msg({
          kind: "user",
          agentId: null,
          content: "look at this",
          forwardRef: {
            messageId: "x",
            fromAgent: "Alice",
            fromAvatar: "avatars/Alice.jpg",
            preview: "the answer",
          },
        })}
        agents={agents}
      />,
    );
    const who = container.querySelector(".forward-ref-agent")!;
    expect(who.textContent).toBe("Alice");
    expect(who.querySelector("img")!.getAttribute("src")).toBe("avatars/Alice.jpg");
  });

  it.each([
    ["[Worker-2] Neon-01", "C", "N"],
    ["[Lead] Astra-02", "C", "A"],
    ["[Lead] Carbon-03", "A", "C"],
    ["[Lead] Neon-01", "🔍", "🔍"],
    ["[Worker-0] #2 Jarvis", "J", "J"],
    ["[Worker-0] #3 Review", "🔍", "🔍"],
  ])("shows the avatar of %s in replies and quotes", (name, avatar, expected) => {
    const a = { ...agents[0], name, avatar };
    const { container } = render(
      <MessageItem
        msg={msg({
          agentId: a.id,
          forwardRef: { messageId: "x", fromAgent: name, fromAvatar: avatar, preview: "prior" },
        })}
        agents={[a]}
      />,
    );
    expect(container.querySelector(".message-avatar .agent-avatar")?.textContent).toBe(expected);
    expect(container.querySelector(".forward-ref-agent .agent-avatar")?.textContent).toBe(expected);
  });

  it("shares avatar colors by model code across harnesses, names and settings", () => {
    const first = {
      ...agents[0],
      name: "[Lead] Neon-01",
      model: "cursor/gemini-4-neon",
      avatar: "N",
    };
    const { container, rerender } = render(<AgentAvatar agent={first} />);
    const background = () =>
      container.querySelector<HTMLElement>(".agent-avatar")!.style.backgroundColor;
    const neon = background();
    const change = (model: string, name: string, color: string) => {
      rerender(<AgentAvatar agent={{ ...first, model, name, color }} />);
      return background();
    };
    const astra = change("gpt-6.3-astra[1m]", "Astra-02", "#51b79b");
    expect(change("cursor/gpt-6.3-astra-high-fast", "[Worker-2] #3 Jarvis", "#729de0")).toBe(astra);
    const carbon = change("cursor/gemini-4-carbon", "Carbon-04", "#729de0");
    expect(new Set([neon, astra, carbon]).size).toBe(3);
    expect(change("agy/gemini-4-neon", "Neon-09", "#ae91df")).toBe(neon);
    const other = change("cursor/gpt-6.2-sol", "Sol-01", "#729de0");
    expect(other).toBeTruthy();
    expect(change("gpt-6.2-sol", "Sol-05", "#51b79b")).toBe(other);
  });

  it("keeps model colors in forwarded names after the original agent leaves", () => {
    const agent = { ...agents[0], model: "gpt-6.3-astra", name: "Reviewer", avatar: "R" };
    const { container } = render(
      <MessageItem
        msg={msg({
          agentId: agent.id,
          forwardRef: {
            messageId: "x",
            fromAgent: "[Worker-2] Astra-07",
            fromAvatar: "C",
            preview: "prior",
          },
        })}
        agents={[agent]}
      />,
    );
    const colors = [...container.querySelectorAll<HTMLElement>(".agent-avatar")].map(
      (el) => el.style.backgroundColor,
    );
    expect(colors).toHaveLength(2);
    expect(colors[1]).toBe(colors[0]);
  });

  it("uses the user image in quotes of user messages", () => {
    const { container } = render(
      <MessageItem
        msg={msg({
          forwardRef: { messageId: "x", fromAgent: "User", fromAvatar: "👤", preview: "hello" },
        })}
        agents={agents}
      />,
    );
    expect(container.querySelector(".forward-ref-agent img")?.getAttribute("src")).toBe(
      "avatars/user.webp",
    );
  });

  it("wires cancel through to the owning agent", () => {
    const onCancelSubagent = vi.fn();
    const events: StreamEvent[] = [sa({ status: "running" })];
    const { getByTitle } = render(
      <MessageItem
        msg={msg({ events, status: "streaming" })}
        agents={agents}
        onCancelSubagent={onCancelSubagent}
      />,
    );
    fireEvent.click(getByTitle("Cancel this subagent"));
    expect(onCancelSubagent).toHaveBeenCalledWith("a1", "task-1");
  });
});

describe("CreateWorkspaceDialog", () => {
  const hosts: HostInfo[] = [{ id: "local", label: "Local", type: "local", connected: true }];

  function setup(dirSuggestions = { prefix: "", dirs: [] as string[] }) {
    const onCreate = vi.fn();
    const onListDirs = vi.fn();
    const utils = render(
      <CreateWorkspaceDialog
        hosts={hosts}
        onClose={() => {}}
        onCreate={onCreate}
        onListDirs={onListDirs}
        dirSuggestions={dirSuggestions}
      />,
    );
    const pathInput = utils.getByPlaceholderText("~/workspace/...") as HTMLInputElement;
    return { ...utils, onCreate, onListDirs, pathInput };
  }

  it("requests directory completion while typing (debounced)", () => {
    vi.useFakeTimers();
    try {
      const { onListDirs, pathInput } = setup();
      fireEvent.change(pathInput, { target: { value: "/home/y" } });
      fireEvent.change(pathInput, { target: { value: "/home/yk" } });
      expect(onListDirs).not.toHaveBeenCalled();
      vi.advanceTimersByTime(150);
      // Only the final value survives the debounce.
      expect(onListDirs).toHaveBeenCalledTimes(1);
      expect(onListDirs).toHaveBeenCalledWith("/home/yk");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows suggestions matching the current input and completes on click", () => {
    const { pathInput, getByText, rerender, onCreate, onListDirs } = setup();
    fireEvent.change(pathInput, { target: { value: "/home/yk" } });
    rerender(
      <CreateWorkspaceDialog
        hosts={hosts}
        onClose={() => {}}
        onCreate={onCreate}
        onListDirs={onListDirs}
        dirSuggestions={{ prefix: "/home/yk", dirs: ["/home/ykiko/"] }}
      />,
    );
    fireEvent.mouseDown(getByText("/home/ykiko/"));
    expect(pathInput.value).toBe("/home/ykiko/");
  });

  it("ignores stale suggestions for older input", () => {
    const { pathInput, container, onCreate, onListDirs, rerender } = setup();
    fireEvent.change(pathInput, { target: { value: "/tmp/x" } });
    rerender(
      <CreateWorkspaceDialog
        hosts={hosts}
        onClose={() => {}}
        onCreate={onCreate}
        onListDirs={onListDirs}
        dirSuggestions={{ prefix: "/home/yk", dirs: ["/home/ykiko/"] }}
      />,
    );
    expect(container.querySelector(".dir-suggest")).toBeNull();
  });

  it("submits name + path, defaulting the name to the folder basename", () => {
    const { pathInput, onCreate, getByText } = setup();
    fireEvent.change(pathInput, { target: { value: "/home/ykiko/clice" } });
    fireEvent.click(getByText("Create"));
    expect(onCreate).toHaveBeenCalledWith("clice", "/home/ykiko/clice", "local", undefined);
  });

  it("can create a new project or target either project sharing its folder", () => {
    const onCreate = vi.fn();
    const { getByLabelText, getByText } = render(
      <CreateWorkspaceDialog
        hosts={hosts}
        onClose={() => {}}
        onCreate={onCreate}
        onListDirs={() => {}}
        dirSuggestions={{ prefix: "", dirs: [] }}
        projects={[
          { id: "p1", name: "A", root: "/shared" },
          { id: "p2", name: "B", root: "/shared" },
        ]}
      />,
    );
    fireEvent.change(getByLabelText("Path"), { target: { value: "/shared" } });
    fireEvent.change(getByLabelText("Project name"), { target: { value: " C " } });
    fireEvent.click(getByText("Create"));
    expect(onCreate).toHaveBeenCalledWith("C", "/shared", "local", undefined);
    fireEvent.change(getByLabelText("Project"), { target: { value: "p2" } });
    fireEvent.change(getByLabelText("Session name"), { target: { value: "Worker" } });
    fireEvent.click(getByText("Create"));
    expect(onCreate).toHaveBeenLastCalledWith("Worker", "/shared", "local", "p2");
  });

  it("closes the suggestion list when the path input loses focus (mobile has no Esc)", () => {
    vi.useFakeTimers();
    try {
      const { pathInput, container, onCreate, onListDirs, rerender } = setup();
      fireEvent.change(pathInput, { target: { value: "/home/yk" } });
      rerender(
        <CreateWorkspaceDialog
          hosts={hosts}
          onClose={() => {}}
          onCreate={onCreate}
          onListDirs={onListDirs}
          dirSuggestions={{ prefix: "/home/yk", dirs: ["/home/ykiko/"] }}
        />,
      );
      expect(container.querySelector(".dir-suggest")).not.toBeNull();

      fireEvent.blur(pathInput);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(container.querySelector(".dir-suggest")).toBeNull();

      // Refocusing brings it back before the user types anything.
      fireEvent.focus(pathInput);
      expect(container.querySelector(".dir-suggest")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the list open across a quick blur/focus (tapping a suggestion)", () => {
    vi.useFakeTimers();
    try {
      const { pathInput, container, onCreate, onListDirs, rerender } = setup();
      fireEvent.change(pathInput, { target: { value: "/home/yk" } });
      rerender(
        <CreateWorkspaceDialog
          hosts={hosts}
          onClose={() => {}}
          onCreate={onCreate}
          onListDirs={onListDirs}
          dirSuggestions={{ prefix: "/home/yk", dirs: ["/home/ykiko/"] }}
        />,
      );
      fireEvent.blur(pathInput);
      fireEvent.focus(pathInput); // cancels the pending close
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(container.querySelector(".dir-suggest")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("MessageItem queued state", () => {
  const agents: AgentInfo[] = [
    { id: "a1", name: "Alice", model: "m", avatar: "A", color: "#888", isDefault: true },
  ];
  const queuedMsg: Message = {
    id: "mq",
    kind: "user",
    agentId: null,
    content: "do this next",
    timestamp: 0,
    status: "queued",
    queuedFor: "a1",
  };

  it("renders a queued badge, dims the message, and cancels via the badge", () => {
    const onCancelQueued = vi.fn();
    const { container, getByTitle, getByText } = render(
      <MessageItem msg={queuedMsg} agents={agents} onCancelQueued={onCancelQueued} />,
    );
    expect(getByText("queued")).toBeTruthy();
    expect(container.querySelector(".message")!.className).toContain("message-queued");
    fireEvent.click(getByTitle("Remove from queue"));
    expect(onCancelQueued).toHaveBeenCalledWith("mq");
  });

  it("offers no cancel for a message handed to the running turn", () => {
    const { container, queryByTitle } = render(
      <MessageItem
        msg={{ ...queuedMsg, steering: true }}
        agents={agents}
        onCancelQueued={vi.fn()}
      />,
    );
    expect(container.querySelector(".queued-badge")!.textContent).toBe("queued");
    expect(queryByTitle("Remove from queue")).toBeNull();
  });

  it("renders normally once the message leaves the queue", () => {
    const { container } = render(
      <MessageItem msg={{ ...queuedMsg, status: "done", queuedFor: undefined }} agents={agents} />,
    );
    expect(container.querySelector(".queued-badge")).toBeNull();
    expect(container.querySelector(".message")!.className).not.toContain("message-queued");
  });
});

describe("MessageItem events without contentOffset", () => {
  it("renders them after the text instead of dropping them", () => {
    const agents: AgentInfo[] = [
      { id: "a1", name: "A", model: "m", avatar: "x", color: "#fff", isDefault: true },
    ];
    const events: StreamEvent[] = [
      { kind: "tool_use", content: "**Read** `a`", contentOffset: 0 },
      { kind: "notice", level: "warning", content: "late banner" },
      { kind: "error", content: "boom" },
    ];
    const msg: Message = {
      id: "m",
      kind: "agent",
      agentId: "a1",
      content: "Some text.",
      timestamp: 0,
      status: "done",
      events,
    };
    const { container } = render(<MessageItem msg={msg} agents={agents} />);
    expect(container.querySelector(".banner")!.textContent).toContain("late banner");
    // The tool call is the only boxed event; notice and error are banners.
    const stepGroups = container.querySelectorAll(".step-group");
    expect(stepGroups).toHaveLength(1);
    // The text sits between the leading tool call and the trailing events.
    const body = container.querySelector(".message-content")!;
    const order = [...body.querySelectorAll(".step-group, p, .banner")]
      .filter((el) => el.tagName !== "P" || !el.closest(".banner"))
      .map((el) =>
        el.className.includes("banner") ? "banner" : el.tagName === "P" ? "text" : "step",
      );
    // Offset-less events sit with the event before them (the tool call at
    // offset 0), in their own order, and the text follows.
    expect(order).toEqual(["step", "banner", "banner", "text"]);
  });
});

describe("MessageItem subagent lifecycle placement", () => {
  it("keeps progress/done events with their start even without an offset", () => {
    const agents: AgentInfo[] = [
      { id: "a1", name: "A", model: "m", avatar: "x", color: "#fff", isDefault: true },
    ];
    const events: StreamEvent[] = [
      {
        kind: "subagent_start",
        content: "",
        contentOffset: 0,
        subagent: { taskId: "t", description: "search", agentType: "Explore", status: "running" },
      },
      {
        kind: "subagent_done",
        content: "",
        subagent: { taskId: "t", description: "", status: "completed" },
      },
    ];
    const msg: Message = {
      id: "m",
      kind: "agent",
      agentId: "a1",
      content: "Delegating.",
      timestamp: 0,
      status: "done",
      events,
    };
    const { container } = render(<MessageItem msg={msg} agents={agents} />);
    const items = container.querySelectorAll(".subagent-item");
    expect(items).toHaveLength(1);
    expect(items[0].className).toContain("subagent-completed");
    expect(items[0].querySelector(".subagent-label")!.textContent).toBe("Explore");
  });
});

describe("legacy messages without any contentOffset", () => {
  it("renders the work before the answer, as it happened", () => {
    const agents: AgentInfo[] = [
      { id: "a1", name: "A", model: "m", avatar: "x", color: "#fff", isDefault: true },
    ];
    const msg: Message = {
      id: "m",
      kind: "agent",
      agentId: "a1",
      content: "The answer.",
      timestamp: 0,
      status: "done",
      events: [
        { kind: "thinking", content: "hmm" },
        { kind: "tool_use", content: "**Read** `a`" },
      ],
    };
    const { container } = render(<MessageItem msg={msg} agents={agents} />);
    const body = container.querySelector(".message-content")!;
    const order = [...body.querySelectorAll(".step-group, p")].map((el) =>
      el.classList.contains("step-group") ? "step" : "text",
    );
    expect(order).toEqual(["step", "text"]);
  });
});

describe("system messages", () => {
  const system = (content: string): Message => ({
    id: "s",
    kind: "system",
    agentId: null,
    content,
    timestamp: 1,
    status: "done",
  });

  it("show an image avatar as the image, not its path", () => {
    const { container } = render(
      <MessageItem msg={system("avatars/Alice.jpg **Alice** joined the team")} agents={[]} />,
    );
    expect(container.querySelector(".system-avatar")!.getAttribute("src")).toBe(
      "avatars/Alice.jpg",
    );
    expect(container.textContent).toBe("Alice joined the team");
  });

  it("updates a saved harness initial in an agent notice", () => {
    const { container } = render(
      <MessageItem msg={system("C **[Lead] Neon-01** joined the team")} agents={[]} />,
    );
    expect(container.textContent).toBe("N [Lead] Neon-01 joined the team");
  });

  it("leave an emoji avatar, and other text, as written", () => {
    const { container } = render(
      <MessageItem msg={system("🤖 **Bot** context cleared")} agents={[]} />,
    );
    expect(container.querySelector(".system-avatar")).toBeNull();
    expect(container.textContent).toBe("🤖 Bot context cleared");
  });
});

describe("the model in a reply's header", () => {
  it.each([
    ["[Worker-2] Astra-02", "Worker-2", "Astra-02"],
    ["[Lead] Reviewer", "Lead", "Reviewer"],
    ["[Worker-1] #3 Cursor + QA", "Worker-1", "#3 Cursor + QA"],
    ["[Worker] #3 Helper", "Worker", "#3 Helper"],
    ["[QA] Reviewer", undefined, "[QA] Reviewer"],
  ])(
    "separates the role from %s while preserving its number and custom name",
    (name, role, author) => {
      const agent = {
        id: "a",
        name,
        model: "cursor/gpt-6.3-astra",
        color: "#fff",
        avatar: "C",
        isDefault: true,
      };
      const msg: Message = {
        id: "reply",
        kind: "agent",
        agentId: "a",
        content: "Hello",
        timestamp: 1,
        status: "done",
      };
      const { container } = render(<MessageItem msg={msg} agents={[agent]} />);
      expect(container.querySelector(".message-role")?.textContent).toBe(role);
      expect(container.querySelector(".message-author")?.textContent).toBe(author);
      expect(container.querySelector(".message-model")?.textContent).toBe("gpt 6.3 astra");
      expect(container.querySelector(".message-model + .message-main")?.textContent).toBe("main");
    },
  );

  it("separates the current Codex identity from the historical model and effort", () => {
    const agent: AgentInfo = {
      id: "a",
      name: "[Lead] Astra-01",
      model: "gpt-6.3-astra",
      effort: "high",
      isDefault: true,
      avatar: "C",
      color: "#fff",
    };
    const msg: Message = {
      id: "r",
      kind: "agent",
      agentId: "a",
      content: "OK",
      timestamp: 1,
      status: "done",
      model: "gpt-6.2-sol",
      effort: "low",
    };
    const { container, rerender } = render(<MessageItem msg={msg} agents={[agent]} />);
    expect(container.querySelector(".message-author")?.textContent).toBe("Astra-01");
    expect(container.querySelector(".message-author + .harness-codex")?.textContent).toBe("Codex");
    expect(
      [...container.querySelectorAll(".message-badges > span")].map((el) => el.textContent),
    ).toEqual(["gpt 6.2 sol", "low", "main"]);
    expect(container.querySelector(".message-status")).toBeNull();
    rerender(
      <MessageItem msg={{ ...msg, effort: undefined }} agents={[{ ...agent, isDefault: false }]} />,
    );
    expect(container.querySelector(".message-effort")).toBeNull();
    expect(container.querySelector(".message-main")).toBeNull();
  });

  it("uses the catalog harness for a model with a nonstandard ID", () => {
    const option = { id: "auto", label: "Auto Select", backend: "cursor" as const };
    const agent: AgentInfo = {
      id: "a",
      name: "[Worker-0] Auto-04",
      model: option.id,
      color: "#fff",
      avatar: "C",
      isDefault: false,
    };
    const msg: Message = {
      id: "r",
      kind: "agent",
      agentId: "a",
      content: "OK",
      timestamp: 1,
      status: "done",
    };
    const { container } = render(
      <MessageItem msg={msg} agents={[agent]} models={new Map([[option.id, option]])} />,
    );
    expect(container.querySelector(".message-author")?.textContent).toBe("Auto-04");
    expect(container.querySelector(".harness-cursor")?.textContent).toBe("Cursor");
  });

  it("is the one the turn ran on, not the agent's model now", () => {
    const agents: AgentInfo[] = [
      {
        id: "a",
        name: "A",
        model: "claude-fable-5-1",
        avatar: "A",
        color: "#fff",
        isDefault: true,
      },
    ];
    const reply = (model?: string): Message => ({
      id: "r",
      kind: "agent",
      agentId: "a",
      content: "done",
      timestamp: 1,
      status: "done",
      ...(model && { model }),
    });
    const before = render(<MessageItem msg={reply("claude-opus-5-5")} agents={agents} />);
    expect(before.container.querySelector(".message-model")!.textContent).toBe("opus 5.5");
    expect(before.container.querySelector(".message-model")!.className).toContain("mb-claude");
    before.unmount();
    const old = render(<MessageItem msg={reply()} agents={agents} />);
    expect(old.container.querySelector(".message-model")!.textContent).toBe("fable 5.1");
    expect(old.container.querySelector(".message-model")!.className).toContain("mb-claude");
    old.unmount();
  });

  it("colors the reply's model badge by backend", () => {
    const agents: AgentInfo[] = [
      {
        id: "a",
        name: "A",
        model: "claude-opus-5-5",
        avatar: "A",
        color: "#fff",
        isDefault: true,
      },
    ];
    for (const [model, cls] of [
      ["agy/gemini-4-neon", "mb-agy"],
      ["gpt-6-astra", "mb-codex"],
      ["claude-opus-5-5", "mb-claude"],
      ["cursor/composer-2.5", "mb-cursor"],
    ] as const) {
      const { container, unmount } = render(
        <MessageItem
          msg={{
            id: model,
            kind: "agent",
            agentId: "a",
            model,
            content: "ok",
            timestamp: 1,
            status: "done",
          }}
          agents={agents}
        />,
      );
      expect(container.querySelector(".message-model")!.className).toContain(cls);
      unmount();
    }
  });
});
