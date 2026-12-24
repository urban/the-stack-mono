import { Schema } from "effect";

const Diagnostic = Schema.Struct({
  filename: Schema.NonEmptyString,
  severity: Schema.Literals(["warning", "error"]),
  code: Schema.NonEmptyString,
  message: Schema.NonEmptyString,
  labels: Schema.Array(Schema.Struct({ span: Schema.Struct({ line: Schema.Int }) })),
});

const decodeReport = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      diagnostics: Schema.Array(Diagnostic),
      number_of_files: Schema.Int.check(Schema.isGreaterThan(0)),
    }),
  ),
);

export function checkWarnings(report: string) {
  const problems: Array<string> = [];
  for (const { filename, severity, code, message, labels } of decodeReport(report).diagnostics) {
    if (severity === "warning" && !code.startsWith("effecttsgo(")) {
      continue;
    }
    const line = labels[0]?.span.line;
    const location = line ? `${filename}:${line}` : filename;
    problems.push(`${location} ${severity} ${code} ${message}`);
  }
  return problems;
}
