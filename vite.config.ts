import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// Which app is built (src/lib/this-app.ts): Tomarigi without VITE_APP. Its dev page has its own port, and its words their
// own folder (scripts/gen-locales.mjs)
const APPS: Record<string, { port: number; publicDir: string; outDir: string }> = {
  tomarigi: { port: 4842, publicDir: "public", outDir: "dist" },
  hatobumi: { port: 4852, publicDir: "public-hatobumi", outDir: "dist-hatobumi" },
};
const id = process.env.VITE_APP ?? "tomarigi";
const app = APPS[id];
if (!app) throw new Error(`VITE_APP=${id} is no app (${Object.keys(APPS).join(", ")})`);

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react()],
  define: { "import.meta.env.VITE_APP": JSON.stringify(id) },
  publicDir: app.publicDir,
  build: { outDir: app.outDir },
  // Point "@/lib/..." and "@/assets/..." imports (same as the tomarigi Chrome extension) at src
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: app.port,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: app.port + 1,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`, and the agents' worktrees under .claude: adding or removing one
      // reloaded the whole page and dropped what the app held in memory (README "Other notes")
      ignored: ["**/src-tauri/**", "**/.claude/**"],
    },
  },
}));
