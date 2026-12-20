import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect } from "effect";
import { Argument, Command } from "effect/cli";
import { randomUUID } from "node:crypto";
import { createNote, listNotes, renameNote } from "@repo/core";
import { NoteId, NoteRevision } from "@repo/core/contract";
import { localServices } from "@repo/host";
import manifest from "../package.json" with { type: "json" };

const root = Command.make("notes");

const list = Command.make("list", {}, () =>
  listNotes.pipe(Effect.flatMap((notes) => Console.log(JSON.stringify(notes)))),
);

const create = Command.make("create", { title: Argument.String("title") }, (args) =>
  Effect.suspend(() => createNote(NoteId.make(randomUUID()), args.title)).pipe(
    Effect.flatMap((note) => Console.log(JSON.stringify(note))),
  ),
);

const rename = Command.make(
  "rename",
  {
    id: Argument.String("id").pipe(Argument.withSchema(NoteId)),
    revision: Argument.Int("revision").pipe(Argument.withSchema(NoteRevision)),
    title: Argument.String("title"),
  },
  (args) =>
    renameNote(args.id, args.revision, args.title).pipe(
      Effect.flatMap((note) => Console.log(JSON.stringify(note))),
    ),
);

root.pipe(
  Command.withSubcommands([list, create, rename]),
  Command.provide(() => localServices("cli", manifest.version)),
  Command.run({ version: manifest.version }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
