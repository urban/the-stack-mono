import { DevToolsVite } from "@effect/ui-devtools/node";
import { defineConfig } from "vite";
import { configuredPort, notesPort } from "@repo/host/port";

const backend = `http://127.0.0.1:${notesPort()}`;
const inspector = configuredPort(process.env.NOTES_INSPECTOR_PORT ?? "4775");
if (inspector._tag === "None") {
  throw new Error("Invalid NOTES_INSPECTOR_PORT");
}

export default defineConfig({
  plugins: [
    DevToolsVite.plugin({
      port: inspector.value,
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
