import { describe, expect, test } from "bun:test";
import { createWebHarness } from "../../../test/web-harness.ts";
import { WEB_MANIFEST } from "./app-icons.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** `<width>x<height>` from a PNG's IHDR chunk. */
function pngSize(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return `${String(view.getUint32(16))}x${String(view.getUint32(20))}`;
}

describe("app icons", () => {
  test("every page links the favicon, the touch icon and the manifest, and they are served", async () => {
    const h = createWebHarness();
    const html = await (await h.get("/")).text();
    const hrefs = [
      ...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g),
    ].map((match) => match[1] ?? "");
    expect(hrefs).toEqual([
      "/static/icons/favicon.png",
      "/static/icons/apple-touch-icon.png",
      "/manifest.webmanifest",
    ]);
    for (const href of hrefs) expect((await h.get(href)).status).toBe(200);
  });

  test("the manifest's icons are PNGs of the sizes it declares", async () => {
    const h = createWebHarness();
    const res = await h.get("/manifest.webmanifest");
    expect(res.headers.get("content-type")).toBe("application/manifest+json");
    expect(JSON.parse(await res.text()) as unknown).toEqual(WEB_MANIFEST);
    for (const icon of WEB_MANIFEST.icons) {
      const iconRes = await h.get(icon.src);
      expect(iconRes.headers.get("content-type")).toBe("image/png");
      const bytes = new Uint8Array(await iconRes.arrayBuffer());
      expect([...bytes.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
      expect(pngSize(bytes)).toBe(icon.sizes);
    }
  });
});
