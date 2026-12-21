import { Context } from "effect";
import type { Cause, Effect } from "effect";
import type { Rpc, RpcGroup } from "effect/rpc";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type { NotesRpc } from "@repo/core/protocol/rpc";

type Calls = Rpc.ByTag<RpcGroup.Rpcs<typeof NotesRpc>>;
type Reply<Call> = Effect.Effect<
  Rpc.Success<Call>,
  Rpc.Error<Call> | RpcClientError | Cause.TimeoutError
>;

/** One attempt per invocation. A transport failure or deadline cannot rule out a commit. */
export class NotesClient extends Context.Service<
  NotesClient,
  {
    readonly list: Reply<Calls["ListNotes"]>;
    readonly create: (
      title: Rpc.Payload<Calls["CreateNote"]>["title"],
    ) => Reply<Calls["CreateNote"]>;
    readonly rename: (note: Rpc.Payload<Calls["RenameNote"]>) => Reply<Calls["RenameNote"]>;
  }
>()("web/NotesClient") {}
