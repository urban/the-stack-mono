import { Layer } from "effect";
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster";
import { Digest } from "effect/crypto";
import { reviewWorkflow } from "@repo/core/review-handlers";
import { reviewStorage } from "@repo/db-sqlite/review-storage";

// One local runner owns this file. Messages and replies survive the runner's scope.
export const reviewRuntime = (filename: string) =>
  reviewWorkflow.pipe(
    Layer.provideMerge(ClusterWorkflowEngine.layer),
    Layer.provide(
      SingleRunner.layer({
        runnerStorage: "memory",
        shardingConfig: { entityMessagePollInterval: "100 millis" },
      }),
    ),
    Layer.provide([reviewStorage(filename), Digest.layerWebCrypto]),
  );
