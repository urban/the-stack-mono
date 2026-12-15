import { defineConfig } from "vitest/config";
import { playwright } from "@vitest/browser-playwright";

import { testDefaults } from "./tooling/defaults/vitest.ts";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "node",
          include: ["packages/**/*.test.ts", "apps/web/src/**/*.test.ts", "tests/**/*.test.ts"],
          exclude: ["**/node_modules/**", "tests/**/*.browser.test.ts"],
          ...testDefaults,
        },
      },
      {
        optimizeDeps: { include: ["effect/ui/html/testing", "effect/ui/testing"] },
        server: { proxy: { "/rpc": "http://127.0.0.1:44319" } },
        test: {
          name: "browser",
          include: ["tests/**/*.browser.test.ts"],
          globalSetup: ["./tests/browser-setup.ts"],
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});
