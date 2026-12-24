import { afterEach, expect, it, vi } from "vitest";
import { configureMojoShell } from "../src/shell/mojo";

const originalDecode = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "decode");
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalDecode) Object.defineProperty(HTMLImageElement.prototype, "decode", originalDecode);
  else Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
});

function shell() {
  const doc = document.implementation.createHTMLDocument();
  doc.head.innerHTML = '<link rel="apple-touch-icon" href="/local.png">';
  doc.body.innerHTML =
    '<main class="app-stage"><iframe id="appFrame"></iframe></main><aside class="runtime-dock" id="runtimeDock"></aside>';
  vi.spyOn(window, "frameElement", "get").mockReturnValue(doc.querySelector("iframe"));
  vi.stubGlobal("location", { hostname: "test.mojo-app.bytedance.net" });
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone CriOS");
  return doc;
}

it("matches the iOS shell backdrop to the header without duplicating metadata", () => {
  const doc = shell();
  doc.head.insertAdjacentHTML("beforeend", '<meta name="theme-color" content="white">');
  configureMojoShell();
  configureMojoShell();
  const contents = (name: string) =>
    Array.from(doc.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`), (tag) => tag.content);
  expect(contents("theme-color")).toEqual(["#21252b"]);
  expect(contents("color-scheme")).toEqual(["dark"]);
  expect(contents("apple-mobile-web-app-status-bar-style")).toEqual([]);
  expect(doc.documentElement.style.colorScheme).toBe("dark");
  expect(doc.querySelector("iframe")?.style.backgroundColor).toBe("rgb(33, 37, 43)");
  expect(doc.getElementById("team-status-edge")).toBeNull();
  expect(doc.documentElement.style.backgroundColor).toBe("rgb(33, 37, 43)");
  expect(doc.body.style.backgroundColor).toBe("rgb(33, 37, 43)");
});

it("reserves one opaque fixed top edge above the installed iOS app", () => {
  const doc = shell();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(display-mode: standalone)",
  }));
  configureMojoShell();
  configureMojoShell();
  const stage = doc.querySelector("main")!;
  const edge = doc.getElementById("team-status-edge")!;
  expect(doc.querySelectorAll("#team-status-edge")).toHaveLength(1);
  expect(edge.style.position).toBe("fixed");
  expect(edge.style.backgroundColor).toBe("rgb(33, 37, 43)");
  expect(edge.style.pointerEvents).toBe("none");
  expect(stage.style.getPropertyValue("--team-status-height")).toContain("safe-area-inset-top");
  expect(edge.style.height).toBe("var(--team-status-height)");
  expect(stage.style.paddingTop).toBe(edge.style.height);
  expect(stage.style.boxSizing).toBe("border-box");
});

it("keeps the desktop shell theme unchanged", () => {
  const doc = shell();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Desktop");
  configureMojoShell();
  expect(doc.querySelector('meta[name="theme-color"]')).toBeNull();
  expect(doc.documentElement.style.backgroundColor).toBe("");
  expect(doc.body.style.backgroundColor).toBe("");
});

it("keeps the local icon if neither public copy is available", async () => {
  const doc = shell();
  const decode = vi.fn().mockRejectedValue(new Error("offline"));
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    value: decode,
    configurable: true,
  });
  configureMojoShell();
  await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
  expect(doc.querySelector("link")?.getAttribute("href")).toBe("/local.png");
});

it("uses a loaded public icon without sending the private page URL", async () => {
  const doc = shell();
  const decode = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    value: decode,
    configurable: true,
  });
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(180);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(180);
  configureMojoShell();
  await vi.waitFor(() => expect(doc.querySelectorAll("link")).toHaveLength(3));
  for (const link of doc.querySelectorAll("link")) {
    expect(link.href).toMatch(/^https:\/\/raw\.githubusercontent\.com\//);
    expect(link.referrerPolicy).toBe("no-referrer");
  }
});

it("leaves unrelated embedding pages alone", () => {
  const doc = shell();
  vi.stubGlobal("location", { hostname: "example.org" });
  configureMojoShell();
  expect(doc.querySelector("style")).toBeNull();
});
