import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { OtlpSerialization, OtlpTracer } from "effect/observability";

export const telemetryLayer = (serviceName: string, serviceVersion: string, url: string) =>
  OtlpTracer.layer({
    url,
    resource: { serviceName, serviceVersion },
    exportInterval: "1 second",
  }).pipe(Layer.provide(OtlpSerialization.layerJson), Layer.provide(FetchHttpClient.layer));
