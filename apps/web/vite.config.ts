import { DevToolsVite } from "@effect/ui-devtools/node";
import { defineConfig } from "vite";
import { notesPort } from "@stack/host/port";

const backend = `http://127.0.0.1:${notesPort()}`;

export default defineConfig({
  plugins: [
    DevToolsVite.plugin({
      port: 4775,
      dispatch: false,
      overlay: { webMcp: false },
      workbench: { cases: "/src/**/*.cases.ts", setup: "/src/style.css" },
    }),
  ],
  server: {
    host: "127.0.0.1",
    port: 4324,
    strictPort: true,
    proxy: { "/rpc": backend, "/health": backend },
  },
});
