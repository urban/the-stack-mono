import { Layer } from "effect";
import { Caller } from "@stack/core/contract";
import { sqliteLayer } from "@stack/db-sqlite";
import { telemetryLayer } from "../../../tools/telemetry.ts";

export const localServices = (databasePath: string, source: "web" | "cli", telemetryUrl: string) =>
  sqliteLayer(databasePath).pipe(
    Layer.provideMerge(
      Layer.merge(
        Layer.succeed(Caller, { source }),
        telemetryLayer(source === "web" ? "stack-server" : "stack-cli", telemetryUrl),
      ),
    ),
  );
