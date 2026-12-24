import { expect, test } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { checkWarnings } from "../scripts/effect-warnings.ts";

const notice = {
  code: "effecttsgo(strict-effect-provide)",
  message: "Review scope",
  severity: "warning",
  filename: "src/view.ts",
  labels: [{ span: { line: 1 } }],
};
const report = (...diagnostics: Array<typeof notice>) =>
  JSON.stringify({ number_of_files: 2, diagnostics });

test("the full gate checks the formatted sources after lint repairs", () => {
  expect(manifest.scripts.check).toMatch(/pnpm (?:run )?lint &&/);
  expect(manifest.scripts.lint).toMatch(/--fix \. && pnpm (?:run )?format && pnpm lint:warnings$/);
});

test("clean reports and warnings outside Effect pass", () => {
  expect(checkWarnings(report())).toEqual([]);
  expect(checkWarnings(report({ ...notice, code: "eslint(example)" }))).toEqual([]);
});

test("every reported Effect warning fails the check", () => {
  const warning = { ...notice, code: "effecttsgo(effect-try-without-catch)", message: "Add catch" };
  expect(checkWarnings(report(notice, warning))).toEqual([
    "src/view.ts:1 warning effecttsgo(strict-effect-provide) Review scope",
    "src/view.ts:1 warning effecttsgo(effect-try-without-catch) Add catch",
  ]);
});

test("all lint errors fail even without line information", () => {
  const error = { ...notice, severity: "error", code: "effecttsgo(floating-effect)" };
  const other = { ...error, code: "eslint(example)", labels: [] };
  expect(checkWarnings(report(error, other))).toEqual([
    expect.stringContaining("src/view.ts:1 error effecttsgo(floating-effect)"),
    expect.stringContaining("src/view.ts error eslint(example)"),
  ]);
});

test("missing coverage and malformed reports cannot pass", () => {
  for (const [text, issue] of [
    ["bad JSON", "valid JSON"],
    ["{}", "diagnostics"],
    ['{"number_of_files":0,"diagnostics":[]}', "number_of_files"],
    [report({ ...notice, severity: "unknown" }), "severity"],
  ]) {
    expect(() => checkWarnings(text)).toThrow(issue);
  }
});
