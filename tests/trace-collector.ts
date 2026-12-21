import { Predicate, Schema } from "effect";
import { createServer } from "node:http";

const Attributes = Schema.Array(
  Schema.Struct({
    key: Schema.String,
    value: Schema.Struct({ stringValue: Schema.optional(Schema.String) }),
  }),
);

const TraceBatch = Schema.Struct({
  resourceSpans: Schema.Array(
    Schema.Struct({
      resource: Schema.Struct({
        attributes: Attributes,
      }),
      scopeSpans: Schema.Array(
        Schema.Struct({
          spans: Schema.Array(
            Schema.Struct({
              name: Schema.String,
              attributes: Attributes,
              traceId: Schema.String,
              spanId: Schema.String,
              parentSpanId: Schema.optional(Schema.String),
              events: Schema.Array(Schema.Struct({ name: Schema.String, attributes: Attributes })),
              status: Schema.Struct({ code: Schema.Int }),
            }),
          ),
        }),
      ),
    }),
  ),
});

export const collectTraces = async () => {
  const batches: Array<typeof TraceBatch.Type> = [];
  const raw: Array<string> = [];
  const errors: Array<string> = [];
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(TraceBatch));

  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      try {
        raw.push(body);
        batches.push(decode(body));
      } catch (error) {
        errors.push(String(error));
      }

      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();

  if (!address || Predicate.isString(address)) {
    throw new Error("Collector has no TCP port");
  }

  return {
    batches,
    raw,
    errors,
    url: `http://127.0.0.1:${address.port}/v1/traces`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
};
