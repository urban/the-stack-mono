import { Data, Effect, Layer, Schema } from "effect";
import { mkdir } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { Caller } from "@repo/core/contract";
import { sqliteLayer } from "@repo/db-sqlite";
import { telemetryLayer } from "./telemetry.ts";

export class StartupFailure extends Data.TaggedError("StartupFailure")<{
  readonly message: string;
}> {}

const databasePath = Schema.decodeUnknownEffect(
  Schema.NonEmptyString.check(
    Schema.isTrimmed(),
    Schema.makeFilter(
      (path) =>
        !path.includes("\0") && !path.endsWith("/") && ![".", ".."].includes(basename(path)),
    ),
  ).pipe(Schema.brand("DatabasePath")),
);

const tracesUrl = Schema.decodeUnknownEffect(
  Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s/\\]+[^\s\\]*$/i), Schema.isTrimmed())
    .pipe(Schema.decodeTo(Schema.URLFromString))
    .check(
      Schema.makeFilter((url) => !url.username && !url.password && !url.hash && url.port !== "0"),
    ),
);

export const localConfig = Effect.fnUntraced(function* (env: NodeJS.ProcessEnv = process.env) {
  const filename = yield* databasePath(env.NOTES_DB ?? ".data/notes.sqlite").pipe(
    Effect.mapError(() => new StartupFailure({ message: "NOTES_DB must be a file path." })),
  );
  const endpoint = yield* tracesUrl(
    env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? "http://127.0.0.1:4318/v1/traces",
  ).pipe(
    Effect.mapError(
      () => new StartupFailure({ message: "Invalid OTEL_EXPORTER_OTLP_TRACES_ENDPOINT." }),
    ),
  );
  return { filename, endpoint };
});

export const localServices = (
  source: "web" | "cli",
  version: string,
  env: NodeJS.ProcessEnv = process.env,
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const { filename, endpoint } = yield* localConfig(env);
      const path = resolve(filename);
      yield* Effect.tryPromise({
        try: () => mkdir(dirname(path), { recursive: true }),
        catch: () => new StartupFailure({ message: "Cannot create the NOTES_DB directory." }),
      });
      const database = Layer.build(sqliteLayer(path)).pipe(
        Effect.mapError(
          (error) =>
            new StartupFailure({
              message:
                error._tag === "MigrationError"
                  ? "Notes migration failed (" + error.kind + ")."
                  : "Cannot open NOTES_DB (" + error.reason._tag + ").",
            }),
        ),
        Layer.effectContext,
      );
      return Layer.mergeAll(
        Layer.succeed(Caller, { source }),
        telemetryLayer(source === "web" ? "stack-server" : "stack-cli", version, endpoint.href),
        database,
      );
    }),
  );
