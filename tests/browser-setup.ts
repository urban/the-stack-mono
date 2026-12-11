import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

export default async function setup() {
  const directory = mkdtempSync(join(tmpdir(), "stack-browser-"));

  const collector = createServer((request, response) => {
    request.resume();
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });

  await new Promise<void>((resolve) => {
    collector.listen(44_320, "127.0.0.1", resolve);
  });

  const child = spawn(process.execPath, ["--experimental-strip-types", "apps/server/src/main.ts"], {
    env: {
      ...process.env,
      NOTES_DB: join(directory, "notes.sqlite"),
      NOTES_PORT: "44319",
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://127.0.0.1:44320/v1/traces",
    },
    stdio: "pipe",
  });

  let output = "";
  child.stderr.on("data", (data) => {
    output += String(data);
  });

  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
      });
      child.kill("SIGTERM");
      await exited;
    }

    await new Promise<void>((resolve) => {
      collector.close(() => resolve());
    });
    rmSync(directory, { recursive: true, force: true });
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 15_000;

      const poll = () => {
        void fetch("http://127.0.0.1:44319/health").then((response) => {
          if (response.ok) {
            resolve();
          } else {
            retry();
          }
        }, retry);
      };

      const retry = () => {
        if (Date.now() > deadline || child.exitCode !== null) {
          reject(new Error(`Server did not become ready: ${output}`));
        } else {
          setTimeout(poll, 100);
        }
      };

      poll();
    });

    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
