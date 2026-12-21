import { Layer } from "effect";
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster";
import { Digest } from "effect/crypto";
import { join } from "node:path";
import { reviewWorkflow } from "@repo/core/review-handlers";
import type { CanRename } from "@repo/core/review";
import { reviewDatabase, reviewStorage } from "@repo/db-sqlite/review-storage";

// One local runner owns the message file. Only ReviewStore crosses into the
// workflow, so the Cluster SQL client can never replace the Notes writer.
export const reviewRunner = (directory: string) =>
  reviewWorkflow.pipe(
    Layer.provideMerge(ClusterWorkflowEngine.layer),
    Layer.provide(
      SingleRunner.layer({
        runnerStorage: "memory",
        shardingConfig: { entityMessagePollInterval: "100 millis" },
      }),
    ),
    Layer.provide([reviewStorage(join(directory, "cluster.sqlite")), Digest.layerWebCrypto]),
  );

export const reviewRuntime = (directory: string, canRename: CanRename) =>
  reviewRunner(directory).pipe(
    Layer.provideMerge(reviewDatabase(join(directory, "notes.sqlite"), canRename)),
  );
