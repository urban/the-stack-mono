import { Schema } from "effect";

export const Port = Schema.Port.check(Schema.isGreaterThan(0)).pipe(Schema.brand("Port"));
export type Port = typeof Port.Type;

const decodePort = Schema.decodeUnknownOption(
  Schema.String.check(Schema.isPattern(/^\d+$/)).pipe(
    Schema.decodeTo(Schema.FiniteFromString),
    Schema.decodeTo(Port),
  ),
);

export const configuredPort = (value: string | undefined) => decodePort(value ?? "4323");
export const invalidPort = "NOTES_PORT must be an integer between 1 and 65535.";

// Vite reads the same port synchronously without loading any runtime providers.
export const notesPort = (): Port => {
  const port = configuredPort(process.env.NOTES_PORT);
  if (port._tag === "None") {
    throw new Error(invalidPort);
  }
  return port.value;
};
