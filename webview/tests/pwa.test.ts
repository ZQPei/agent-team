// @vitest-environment node
/// <reference types="vite/client" />
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import html from "../index.html?raw";
import manifestRaw from "../public/manifest.webmanifest?raw";

// The install-to-home-screen path is all static metadata; keep it from
// silently regressing.
const icons = import.meta.glob("../public/icons/*.png");

describe("PWA metadata", () => {
  it("declares the manifest, iOS standalone metas and touch icon", () => {
    expect(html).toContain('rel="manifest" href="manifest.webmanifest"');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain(
      'name="apple-mobile-web-app-status-bar-style" content="black-translucent"',
    );
    expect(html).toContain('rel="apple-touch-icon" href="icons/apple-touch-icon.png"');
    expect(html).toContain("viewport-fit=cover");
  });

  it("ships a standalone manifest with relative paths and both icons", () => {
    const manifest = JSON.parse(manifestRaw) as {
      display: string;
      start_url: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("./");
    const shipped = Object.keys(icons).map((k) => k.replace("../public/", ""));
    expect(manifest.icons.some((icon) => icon.purpose?.split(" ").includes("maskable"))).toBe(true);
    for (const icon of manifest.icons) {
      const path = icon.src.split("?")[0];
      expect(shipped).toContain(path);
      // Chrome on macOS can add a white backing to transparent app icons.
      const png = readFileSync(new URL("../public/" + path, import.meta.url));
      expect(icon.sizes).toBe(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`);
      expect(png[25]).toBe(2); // PNG truecolor RGB, no alpha channel.
      expect(png.includes("tRNS")).toBe(false);
    }
    expect(shipped).toContain("icons/apple-touch-icon.png");
  });
});

it("resolves the installed app to production under a reverse proxy", () => {
  const preview = new URL("https://host/80493545-prefix/preview/abcd1234/");
  const manifest = new URL("../../manifest.webmanifest", preview);
  const { start_url, scope } = JSON.parse(manifestRaw) as { start_url: string; scope: string };
  for (const value of [start_url, scope])
    expect(new URL(value, manifest).href).toBe("https://host/80493545-prefix/");
});
