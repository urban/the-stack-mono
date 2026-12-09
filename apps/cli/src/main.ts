import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { Argument, Command } from "effect/cli";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { createNote, listNotes, renameNote } from "@stack/core";
import { Caller } from "@stack/core/contract";
import { sqliteLayer } from "@stack/db-sqlite";
import { telemetryLayer } from "../../../tools/telemetry.ts";

const root = Command.make("notes");

const list = Command.make("list", {}, () =>
  listNotes.pipe(Effect.flatMap((notes) => Console.log(JSON.stringify(notes)))),
);

const create = Command.make("create", { title: Argument.String("title") }, (args) =>
  createNote(randomUUID(), args.title).pipe(
    Effect.flatMap((note) => Console.log(JSON.stringify(note))),
  ),
);

const rename = Command.make(
  "rename",
  {
    id: Argument.String("id"),
    revision: Argument.Int("revision"),
    title: Argument.String("title"),
  },
  (args) =>
    renameNote(args.id, args.revision, args.title).pipe(
      Effect.flatMap((note) => Console.log(JSON.stringify(note))),
    ),
);

const databasePath = resolve(process.env.NOTES_DB ?? ".data/notes.sqlite");

mkdirSync(dirname(databasePath), { recursive: true });

const telemetry =
  process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? "http://127.0.0.1:4318/v1/traces";

root.pipe(
  Command.withSubcommands([list, create, rename]),
  Command.run({ version: "0.1.0" }),
  Effect.provide(
    Layer.merge(
      sqliteLayer(databasePath).pipe(
        Layer.provideMerge(
          Layer.merge(
            Layer.succeed(Caller, { source: "cli" }),
            telemetryLayer("stack-cli", telemetry),
          ),
        ),
      ),
      NodeServices.layer,
    ),
  ),
  NodeRuntime.runMain,
);
