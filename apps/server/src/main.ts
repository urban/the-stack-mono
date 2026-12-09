import { NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { serverLayer } from "./server.ts";

const databasePath = resolve(process.env.NOTES_DB ?? ".data/notes.sqlite");

mkdirSync(dirname(databasePath), { recursive: true });

const port = Number(process.env.NOTES_PORT ?? "4323");

const telemetry =
  process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? "http://127.0.0.1:4318/v1/traces";

Layer.launch(serverLayer(databasePath, port, telemetry)).pipe(NodeRuntime.runMain);
