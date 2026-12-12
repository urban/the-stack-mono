import { DevToolsVite } from "@effect/ui-devtools/node";
import { defineConfig } from "vite";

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
    proxy: { "/rpc": "http://127.0.0.1:4323", "/health": "http://127.0.0.1:4323" },
  },
});
