import { SqliteClient } from "@effect/sql-sqlite-node";

// Effect Cluster manages its own message schema in a dedicated file.
export const reviewStorage = (filename: string) => SqliteClient.layer({ filename });
