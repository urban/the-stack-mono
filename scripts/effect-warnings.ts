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

export function warningSites(report: string, readSource: (file: string) => string) {
  const sites: Array<string> = [];
  const sources = new Map<string, Array<string>>();
  for (const { filename, severity, code, message, labels } of decodeReport(report).diagnostics) {
    if (severity === "error") {
      throw new Error(`${filename} ${code} ${message}`);
    }
    if (!code.startsWith("effecttsgo(")) {
      continue;
    }

    // Only the two reviewed API notices can have existing sites.
    const api = /^`([^`]+)` is an (?:unstable|experimental) API\./.exec(message)?.[1];
    if (
      !api ||
      (code !== "effecttsgo(experimental-api-usage)" && code !== "effecttsgo(unstable-api-usage)")
    ) {
      throw new Error(
        `New Effect warning at ${filename}:${labels[0]?.span.line} ${code} ${message}`,
      );
    }
    const lines = sources.get(filename) ?? readSource(filename).split(/\r?\n/);
    sources.set(filename, lines);
    const line = labels[0]?.span.line;
    const source = lines[line - 1]?.trim();
    if (!source) {
      throw new Error(`Cannot locate ${code} at ${filename}:${line}`);
    }
    sites.push([filename, code, api, source].join("\t"));
  }
  return sites.sort();
}

// Match occurrences, not distinct keys. Two uses on one line can produce identical diagnostics.
function difference(actual: ReadonlyArray<string>, expected: ReadonlyArray<string>) {
  const remaining = [...expected];
  const added: Array<string> = [];
  for (const site of actual) {
    const index = remaining.indexOf(site);
    if (index === -1) {
      added.push(site);
    } else {
      remaining.splice(index, 1);
    }
  }
  return { added, remaining };
}

const entries = (text: string) => text.split(/\r?\n/).filter(Boolean);
const apiInFile = (site: string) => site.split("\t", 3).join("\t");

export function checkWarnings(sites: ReadonlyArray<string>, inventory: string, base?: string) {
  const { added, remaining } = difference(sites, entries(inventory));
  const problems = [
    ...added.map((site) => "New Effect warning: " + site),
    ...remaining.map((site) => "Remove stale entry: " + site),
  ];
  // A PR may update the source text of a retained use, but cannot raise its allowance.
  if (base !== undefined) {
    const growth = difference(sites.map(apiInFile), entries(base).map(apiInFile));
    for (const key of growth.added) {
      problems.push("Exceeds PR base: " + key);
    }
  }
  return problems;
}
