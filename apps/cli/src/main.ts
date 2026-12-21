import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer, Logger, Schema } from "effect";
import { Argument, CliError, Command } from "effect/cli";
import { randomUUID } from "node:crypto";
import { createNote, listNotes, renameNote } from "@repo/core";
import { Note, NoteId, NoteRevision } from "@repo/core/contract";
import { localServices } from "@repo/host";
import manifest from "../package.json" with { type: "json" };

const encodeNote = Schema.encodeSync(Schema.fromJsonString(Note));
const encodeList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Note)));

const root = Command.make("notes");
const title = Argument.String("title");

const list = Command.make("list", {}, () =>
  listNotes.pipe(Effect.flatMap((notes) => Console.log(encodeList(notes)))),
);

const create = Command.make("create", { title }, (args) =>
  Effect.suspend(() => createNote(NoteId.make(randomUUID()), args.title)).pipe(
    Effect.flatMap((note) => Console.log(encodeNote(note))),
  ),
);

const rename = Command.make(
  "rename",
  {
    id: Argument.String("id").pipe(Argument.withSchema(NoteId)),
    revision: Argument.Int("revision").pipe(Argument.withSchema(NoteRevision)),
    title,
  },
  (args) =>
    renameNote(args.id, args.revision, args.title).pipe(
      Effect.flatMap((note) => Console.log(encodeNote(note))),
    ),
);

const command = root.pipe(
  Command.withSubcommands([list, create, rename]),
  Command.provide(() => localServices("cli", manifest.version)),
  Command.run({ version: manifest.version }),
);

// The process owns the platform. Only a parsed subcommand opens Notes storage.
const platform = NodeServices.layer.pipe(
  Layer.provideMerge(Layer.succeed(Logger.LogToStderr, true)),
);
Layer.build(platform).pipe(
  Effect.flatMap((services) => Effect.provideContext(command, services)),
  Effect.scoped,
  Effect.tapError((error) => {
    if (CliError.isCliError(error)) {
      return Effect.void;
    }
    const message =
      error._tag === "RevisionConflict"
        ? `The note is now at revision ${error.current.revision}. Run notes list before retrying.`
        : error._tag === "NoteNotFound"
          ? "No note has that ID."
          : error.message;
    return Console.error(error._tag, message);
  }),
  Effect.tapDefect(() => Console.error("Unexpected Notes error.")),
  NodeRuntime.runMain({ disableErrorReporting: true }),
);
