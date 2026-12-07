import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cruise, type ICruiseOptions, type ICruiseResult } from "dependency-cruiser";
import extractDepcruiseOptions from "dependency-cruiser/config-utl/extract-depcruise-options";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { repoRoot } from "./run.ts";

const imports = (...specifiers: string[]) =>
  specifiers.map((s, i) => `import * as m${String(i)} from "${s}";\n`).join("") +
  `export const all = [${specifiers.map((_, i) => `m${String(i)}`).join(", ")}];\n`;

const pkg = (name: string, dependencies: Record<string, string> = {}) =>
  JSON.stringify({ name, version: "0.0.0", type: "module", dependencies });

const npmPackage = (name: string) => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({
    name,
    version: "1.0.0",
    main: "index.js",
  }),
  [`node_modules/${name}/index.js`]: "module.exports = {};\n",
});

const CONTRACTS = "../../contracts/src/index.ts";
const STORAGE = "../../storage/src/index.ts";
const TESTKIT = "../../testkit/src/index.ts";

// A fixture tree with the package layout and a fake npm package. Each production
// file breaks at most one rule, so the expected violations name the rule that must fire. The
// allowed imports, including the test files that use testkit, I/O and other packages, must not.
const files: Record<string, string> = {
  ...npmPackage("tiny-pkg"),

  // Allowed production imports.
  "packages/contracts/src/index.ts": "export const c = 1;\n",
  "packages/storage/src/index.ts": imports("node:sqlite"),
  "packages/testkit/src/index.ts": imports("node:fs", STORAGE),
  "packages/bridge/package.json": pkg("@fx/bridge", { "tiny-pkg": "1.0.0" }),
  "packages/web/src/index.ts": imports(CONTRACTS, "../../client/src/index.ts"),
  "packages/client/src/index.ts": imports(CONTRACTS, "../../brand/src/index.ts"),
  "apps/phone/src/index.ts": imports("../../../packages/client/src/index.ts"),
  "packages/service/package.json": pkg("@fx/service", { "tiny-pkg": "1.0.0" }),
  "packages/contracts/src/monitor.ts": "export const m = 1;\n",
  "packages/service/src/monitor/index.ts": imports("../../../contracts/src/monitor.ts"),
  "packages/service/src/http/app.ts": imports("../monitor/index.ts"),
  "packages/web/src/agents.ts": imports("../../contracts/src/monitor.ts"),
  "packages/service/src/compose.ts": imports(STORAGE, "../../bridge/src/ok.ts", "tiny-pkg"),
  "packages/bridge/src/ok.ts": imports("node:net", CONTRACTS, "./own.ts"),
  "packages/bridge/src/own.ts": "export const o = 1;\n",
  "packages/sample/src/index.ts": imports(STORAGE),
  "packages/cli/src/sample.ts": imports("../../sample/src/index.ts"),
  "packages/bridge/src/types.ts":
    'import type { Readable } from "node:stream";\nexport type R = Readable;\n',

  // Allowed test imports: tests are exempt from the layering of brand, contracts, client, web
  // and bridge, and test code may import testkit.
  "packages/brand/src/index.test.tsx": imports(TESTKIT, STORAGE),
  "packages/contracts/src/index.test.ts": imports(TESTKIT, "node:fs"),
  "packages/client/test/helpers.ts": imports("../../testkit/src/index.ts", "node:fs/promises"),
  "packages/web/src/app.test.tsx": imports(TESTKIT, STORAGE),
  "packages/client/src/index.test.ts": imports(TESTKIT, "node:fs", "../../web/src/index.ts"),
  "packages/bridge/src/index.test.ts": imports(TESTKIT, STORAGE, "tiny-pkg"),
  "packages/service/src/index.test.ts": imports(TESTKIT),
  "tests/integration/space.test.ts": imports("../../packages/testkit/src/index.ts"),
  "packages/service/test/sample.test.ts": imports("../../sample/src/index.ts"),

  // Production violations, one rule each.
  "packages/brand/src/index.ts": imports(STORAGE),
  "packages/contracts/src/uses-brand.ts": imports("../../brand/src/index.ts"),
  "packages/launch/src/index.ts": imports(STORAGE),
  "packages/bridge/src/index.ts": imports(STORAGE, CONTRACTS),
  "packages/bridge/src/npm.ts": imports("tiny-pkg"),
  "packages/bridge/src/spawn.ts": imports("node:child_process"),
  "packages/web/src/index-storage.ts": imports(STORAGE),
  "packages/client/src/uses-web.ts": imports("../../web/src/index.ts"),
  "packages/client/src/io.ts": imports("node:fs"),
  "apps/phone/src/uses-web.ts": imports("../../../packages/web/src/index.ts"),
  "packages/service/test/uses-phone.test.ts": imports("../../../apps/phone/src/index.ts"),
  "packages/service/src/kit.ts": imports(TESTKIT),
  "packages/service/src/db.ts": imports("node:sqlite"),
  "packages/service/src/a.ts": imports("./b.ts"),
  "packages/service/src/b.ts": imports("./a.ts"),
  "packages/service/src/missing.ts": imports("./nowhere.ts"),
  "packages/runs/src/index.ts": imports("tiny-pkg"),
  "packages/cli/src/doctor-agents.ts": imports("node:child_process"),
  "packages/service/src/setup/run.ts": imports("node:child_process"),
  "packages/service/src/mcp/tools.ts": imports("../monitor/index.ts"),
  "packages/cli/src/agents.ts": imports("../../contracts/src/monitor.ts"),
  "packages/cli/src/install.ts": imports("../../sample/src/index.ts"),

  // Violations that stay strict in tests.
  "packages/launch/src/index.test.ts": imports(STORAGE),
  "packages/runs/test/import.ts": imports(STORAGE),
  "packages/service/src/sqlite.test.ts": imports("node:sqlite"),
};

const TINY = "node_modules/tiny-pkg/index.js";
const expected = [
  "brand-contracts-standalone: packages/brand/src/index.ts -> packages/storage/src/index.ts",
  "brand-contracts-standalone: packages/contracts/src/uses-brand.ts -> packages/brand/src/index.ts",
  `bridge-builtins-and-contracts: packages/bridge/src/index.ts -> packages/storage/src/index.ts`,
  `bridge-builtins-and-contracts: packages/bridge/src/npm.ts -> ${TINY}`,
  "bridge-few-builtins: packages/bridge/src/spawn.ts -> child_process",
  "client-only-contracts: packages/client/src/io.ts -> fs",
  "client-only-contracts: packages/client/src/uses-web.ts -> packages/web/src/index.ts",
  "helpers-through-the-runner: packages/cli/src/doctor-agents.ts -> child_process",
  "helpers-through-the-runner: packages/service/src/setup/run.ts -> child_process",
  "monitor-data-stays-with-the-page: packages/cli/src/agents.ts -> packages/contracts/src/monitor.ts",
  "monitor-data-stays-with-the-page: packages/service/src/mcp/tools.ts -> packages/service/src/monitor/index.ts",
  // dependency-cruiser reports a cycle once, at its first edge.
  "no-circular: packages/service/src/a.ts -> packages/service/src/b.ts",
  "no-storage-from-launch-runs: packages/launch/src/index.test.ts -> packages/storage/src/index.ts",
  "no-storage-from-launch-runs: packages/launch/src/index.ts -> packages/storage/src/index.ts",
  "no-storage-from-launch-runs: packages/runs/test/import.ts -> packages/storage/src/index.ts",
  `no-undeclared-dependency: packages/runs/src/index.ts -> ${TINY}`,
  "not-to-unresolvable: packages/service/src/missing.ts -> ./nowhere.ts",
  "only-storage-node-sqlite: packages/service/src/db.ts -> node:sqlite",
  "only-storage-node-sqlite: packages/service/src/sqlite.test.ts -> node:sqlite",
  "phone-only-contracts: apps/phone/src/uses-web.ts -> packages/web/src/index.ts",
  "phone-stays-in-the-app: packages/service/test/uses-phone.test.ts -> apps/phone/src/index.ts",
  "sample-only-through-its-loader: packages/cli/src/install.ts -> packages/sample/src/index.ts",
  "testkit-only-from-tests: packages/service/src/kit.ts -> packages/testkit/src/index.ts",
  "web-only-contracts: packages/web/src/index-storage.ts -> packages/storage/src/index.ts",
];

describe("[A7.3.2.dependency-rules] the dependency rules fire on violations", () => {
  let root = "";
  let options: ICruiseOptions;
  let result: ICruiseResult;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ttasks-deps-"));
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
    options = await extractDepcruiseOptions(join(repoRoot, ".dependency-cruiser.cjs"));
    const output = await cruise(["apps", "packages", "tests"], { ...options, baseDir: root });
    result = output.output as ICruiseResult;
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("each forbidden import is reported under its rule, and allowed imports are not", () => {
    const found = result.summary.violations
      .map((v) => `${v.rule.name}: ${v.from} -> ${v.to}`)
      .sort();
    expect(found).toEqual(expected);
  });

  test("every rule in the configuration is proven by a fixture case", () => {
    const configured = (options.ruleSet?.forbidden ?? []).map((r) => r.name ?? "").sort();
    const proven = [...new Set(expected.map((line) => line.slice(0, line.indexOf(":"))))].sort();
    expect(configured.length).toBeGreaterThan(0);
    expect(proven).toEqual(configured);
  });

  test("every package and app a rule names exists, so no rule guards nothing", () => {
    const paths = JSON.stringify(options.ruleSet?.forbidden ?? []);
    const named = [
      ...paths.matchAll(/\b(packages|apps)\/\(?([a-z-]+(?:\|[a-z-]+\b(?!\/))*)/g),
    ].flatMap(([, folder, names]) =>
      (names ?? "").split("|").map((name) => `${folder ?? ""}/${name}`),
    );
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((path) => !existsSync(join(repoRoot, path)))).toEqual([]);
  });
});
