import { NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { localConfig } from "@repo/host";
import { notesPort } from "@repo/host/port";
import { serverLayer } from "./server.ts";

const { databasePath, telemetryUrl } = localConfig();
Layer.launch(serverLayer(databasePath, notesPort(), telemetryUrl)).pipe(NodeRuntime.runMain);
