import { expect, test } from "vitest";
import manifest from "../package.json" with { type: "json" };
import { checkWarnings, warningSites } from "../scripts/effect-warnings.ts";

const notice = {
  code: "effecttsgo(experimental-api-usage)",
  message: "`effect/ui/html/Html#H` is an experimental API.",
  severity: "warning",
  filename: "src/view.ts",
  labels: [{ span: { line: 1 } }],
};
const report = (...diagnostics: Array<typeof notice>) =>
  JSON.stringify({ number_of_files: 2, diagnostics });
const source = "const view = (h: Html.H<never>) => h.div;";
const site = [notice.filename, notice.code, "effect/ui/html/Html#H", source].join("\t");

test("the full gate checks the formatted sources after lint repairs", () => {
  expect(manifest.scripts.check).toMatch(/pnpm (?:run )?lint &&/);
  expect(manifest.scripts.lint).toMatch(/--fix \. && pnpm (?:run )?format && pnpm lint:warnings$/);
});

test("matching ignores line shifts, indentation and diagnostic order", () => {
  const moved = { ...notice, labels: [{ span: { line: 2 } }] };
  const sites = warningSites(
    report(moved, { ...moved, filename: "tests/view.ts" }),
    () => "\r\n  " + source,
  );
  const inventory = site.replace("src/", "tests/") + "\r\n" + site + "\r\n";
  expect(checkWarnings(sites, inventory, inventory)).toEqual([]);
});

test("a fix cannot pay for a new use, even of the same API in the same file", () => {
  const sites = warningSites(report(notice), () => source.replace("view", "other"));
  expect(checkWarnings(sites, site)).toEqual([
    expect.stringContaining("New Effect warning: "),
    expect.stringContaining("Remove stale entry: "),
  ]);
});

test("count duplicate notices separately and retire resolved occurrences", () => {
  const sites = warningSites(report(notice, notice), () => source);
  const two = sites.join("\n");
  expect(checkWarnings(sites, site)).toEqual(["New Effect warning: " + site]);
  expect(checkWarnings([site], two)).toEqual(["Remove stale entry: " + site]);
  expect(checkWarnings([site], site, two)).toEqual([]);
  expect(checkWarnings([], "", site)).toEqual([]);
  expect(checkWarnings(sites, two, site)).toEqual([expect.stringContaining("Exceeds PR base")]);
});

test("editing the inventory cannot transfer an allowance to another file, rule or API", () => {
  for (const next of [
    site.replace("src/", "tests/"),
    site.replace("experimental", "unstable"),
    site.replace("Html#H", "Html#component"),
  ]) {
    expect(checkWarnings([next], next, site)).toEqual([expect.stringContaining("Exceeds PR base")]);
  }
  const edited = site.replace("h.div", "h.section");
  expect(checkWarnings([edited], edited, site)).toEqual([]);
});

test("other Effect warnings and all errors fail while unrelated warnings remain advisory", () => {
  const other = { ...notice, code: "eslint(example)" };
  expect(warningSites(report(other), () => source)).toEqual([]);
  expect(() => warningSites(report({ ...other, severity: "error" }), () => source)).toThrow(
    "eslint(example)",
  );
  const advisory = {
    ...notice,
    code: "effecttsgo(strict-effect-provide)",
    message: "Review scope",
  };
  expect(() => warningSites(report(advisory), () => source)).toThrow("strict-effect-provide");
});

test("missing coverage, malformed reports and missing source locations cannot pass", () => {
  for (const [text, issue] of [
    ["bad JSON", "valid JSON"],
    ["{}", "diagnostics"],
    ['{"number_of_files":0,"diagnostics":[]}', "number_of_files"],
    [report({ ...notice, labels: [] }), "Cannot locate"],
  ]) {
    expect(() => warningSites(text, () => source)).toThrow(issue);
  }
});
