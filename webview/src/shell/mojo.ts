import { isStandalone } from "../viewport/viewport";

// iOS can fetch home-screen icons without the Mojo session. These public copies
// are pinned to the upstream revision matching public/icons/apple-touch-icon.png.
const revision = "3e91b91d3d7702a0d1778e39aa4dcd6887217612";
const path = "webview/public/icons/apple-touch-icon.png";
const sources = [
  `https://cdn.jsdelivr.net/gh/16bit-ykiko/agent-team@${revision}/${path}`,
  `https://raw.githubusercontent.com/16bit-ykiko/agent-team/${revision}/${path}`,
];

async function setTouchIcon(doc: Document) {
  for (const url of sources) {
    const image = doc.createElement("img");
    image.referrerPolicy = "no-referrer";
    image.src = url;
    try {
      await image.decode();
    } catch {
      continue;
    }
    if (image.naturalWidth !== 180 || image.naturalHeight !== 180) continue;
    for (const rel of ["icon", "apple-touch-icon", "apple-touch-icon-precomposed"]) {
      const old = doc.querySelectorAll(`link[rel="${rel}"]`);
      const link = doc.createElement("link");
      link.rel = rel;
      link.type = "image/png";
      link.setAttribute("sizes", "180x180");
      link.referrerPolicy = "no-referrer";
      link.href = url;
      doc.head.append(link);
      old.forEach((node) => node.remove());
    }
    return;
  }
}

// iOS samples the top-level page, not the app inside the iframe, for the
// status bar backdrop. Keep the relay's viewport and safe-area layout intact.
function styleStatusBar(frame: HTMLIFrameElement) {
  const doc = frame.ownerDocument;
  const color =
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content || "#21252b";
  for (const [name, content] of [
    ["theme-color", color],
    ["color-scheme", "dark"],
  ]) {
    const tags = doc.head.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`);
    if (tags.length) {
      for (const tag of tags) tag.content = content;
    } else {
      const tag = doc.createElement("meta");
      tag.name = name;
      tag.content = content;
      doc.head.append(tag);
    }
  }
  // Leave the status bar in its default mode. Translucent mode lets the
  // system blur the first row of controls when installed on iOS.
  doc.head.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.remove();
  doc.documentElement.style.colorScheme = "dark";
  doc.documentElement.style.backgroundColor = color;
  doc.body.style.backgroundColor = color;
  const stage = frame.closest<HTMLElement>(".app-stage");
  if (!stage) return;
  stage.style.backgroundColor = color;
  frame.style.backgroundColor = color;
  if (!isStandalone() || doc.getElementById("team-status-edge")) return;

  // Give WebKit a full-width, opaque fixed edge to sample outside the iframe.
  // Reserve the same space in the stage so no header control is covered.
  stage.style.setProperty("--team-status-height", "max(12px, env(safe-area-inset-top, 0px))");
  const height = "var(--team-status-height)";
  stage.style.boxSizing = "border-box";
  stage.style.paddingTop = height;
  const edge = doc.createElement("div");
  edge.id = "team-status-edge";
  edge.setAttribute("aria-hidden", "true");
  Object.assign(edge.style, {
    position: "fixed",
    inset: "0 0 auto",
    height,
    backgroundColor: color,
    pointerEvents: "none",
  });
  stage.prepend(edge);
}

export function configureMojoShell() {
  const frame = window.frameElement;
  if (!location.hostname.endsWith(".mojo-app.bytedance.net") || !frame?.matches("iframe#appFrame"))
    return;
  const doc = frame.ownerDocument;
  if (!doc.querySelector("#runtimeDock.runtime-dock")) return;

  if (!doc.getElementById("team-dock-style")) {
    const style = doc.createElement("style");
    style.id = "team-dock-style";
    // Keep the offline and reconnecting controls available, including on state changes.
    style.textContent =
      "#runtimeDock:has(#dockHandle #dockStatusDot.running) { display: none !important; }";
    doc.head.append(style);
  }
  if (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  ) {
    styleStatusBar(frame as HTMLIFrameElement);
    void setTouchIcon(doc);
  }
}
