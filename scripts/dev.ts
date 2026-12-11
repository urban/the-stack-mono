import { spawn } from "node:child_process";

const children = [
  spawn(process.execPath, ["--experimental-strip-types", "apps/server/src/main.ts"], {
    stdio: "inherit",
  }),
  spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "apps/web", "--config", "apps/web/vite.config.ts"],
    { stdio: "inherit" },
  ),
];

let stopping = false;

const stop = () => {
  if (stopping) {
    return;
  }
  stopping = true;

  for (const child of children) {
    child.kill("SIGTERM");
  }
};

process.on("SIGINT", stop);

process.on("SIGTERM", stop);

for (const child of children) {
  child.on("exit", (code) => {
    if (!stopping) {
      process.exitCode = code ?? 1;
      stop();
    }
  });
}
