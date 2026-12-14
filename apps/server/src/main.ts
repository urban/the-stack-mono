import { NodeRuntime } from "@effect/platform-node";
import { Layer } from "effect";
import { localConfig } from "@stack/host";
import { notesPort } from "@stack/host/port";
import { serverLayer } from "./server.ts";

const { databasePath, telemetryUrl } = localConfig();
Layer.launch(serverLayer(databasePath, notesPort(), telemetryUrl)).pipe(NodeRuntime.runMain);
