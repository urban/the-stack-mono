import { NodeRuntime } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { serverLayer } from "./server.ts";

Layer.launch(serverLayer(process.env)).pipe(
  Effect.tapError((error) =>
    Console.error(
      error._tag === "StartupFailure"
        ? error.message
        : "Cannot start the Notes listener. Check NOTES_PORT.",
    ),
  ),
  Effect.tapDefect(() => Console.error("Unexpected Notes server error.")),
  NodeRuntime.runMain({ disableErrorReporting: true }),
);
