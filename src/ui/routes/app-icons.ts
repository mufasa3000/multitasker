import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Hono } from "hono";

/** The PNG icons in `src/ui/assets/`, rendered from `icon.svg` by `scripts/render-icons.sh`. */
const ICON_FILES = [
  "favicon.png",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
] as const;

const ASSETS_DIR = new URL("../assets/", import.meta.url);

/**
 * The web app manifest, so the app can be installed (Chrome: Install page as app) or added to
 * the Dock (Safari) with its own icon. "any" icons carry the macOS icon shape and shadow;
 * the "maskable" one is full-bleed for browsers that cut it to shape themselves.
 */
export const WEB_MANIFEST = {
  name: "Multitasker",
  short_name: "Multitasker",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#f5f6f8",
  theme_color: "#f5f6f8",
  icons: [
    { src: "/static/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/static/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    {
      src: "/static/icons/icon-maskable-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
  ],
};

/** Serves the app icons under `/static/icons/` and the manifest at `/manifest.webmanifest`. */
export function registerAppIconRoutes(app: Hono): void {
  for (const name of ICON_FILES) {
    const path = fileURLToPath(new URL(name, ASSETS_DIR));
    app.get(`/static/icons/${name}`, async (c) =>
      c.body(await readFile(path), 200, { "Content-Type": "image/png" }),
    );
  }
  app.get("/manifest.webmanifest", (c) =>
    c.body(JSON.stringify(WEB_MANIFEST), 200, { "Content-Type": "application/manifest+json" }),
  );
}
