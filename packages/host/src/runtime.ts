import { Layer } from "effect";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Caller } from "@stack/core/contract";
import { sqliteLayer } from "@stack/db-sqlite";
import { telemetryLayer } from "./telemetry.ts";

export const localConfig = () => ({
  databasePath: resolve(process.env.NOTES_DB ?? ".data/notes.sqlite"),
  telemetryUrl: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? "http://127.0.0.1:4318/v1/traces",
});

export const localServices = (
  source: "web" | "cli",
  version: string,
  { databasePath, telemetryUrl } = localConfig(),
) =>
  Layer.suspend(() => {
    mkdirSync(dirname(databasePath), { recursive: true });
    return sqliteLayer(databasePath).pipe(
      Layer.provideMerge(
        Layer.merge(
          Layer.succeed(Caller, { source }),
          telemetryLayer(source === "web" ? "stack-server" : "stack-cli", version, telemetryUrl),
        ),
      ),
    );
  });
