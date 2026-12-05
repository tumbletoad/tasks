// The test-ID check, and `pnpm ids`.
//
// Every test carries an ID: in square brackets in its title or in the title of an enclosing
// `describe`, for example
//
//   describe("[A7.3.18.6.manifest-check] the test-ID check", () => { test("…", …) })
//   test("[A2.3.2.brand.names] names derive from one constant", …)
//
// A test may carry more than one ID, and many tests may share one. An ID has a capitalised first
// segment followed by lowercase segments separated by dots: `A1.5.receipts.noop-retry`.
//
// tests/ids.txt lists every ID once, sorted, one per line. It is the record that does not come from
// the tests: a suite that silently stops being collected (its wrapper deleted, a file pattern
// narrowed) leaves its IDs listed and carried by no test, and the check fails.
//
// The check collects every test through Vitest's own collection (the API behind `vitest list`), so
// it sees exactly the tests Vitest runs, including nested suites, generated titles, and skipped and
// todo tests, which `vitest list` leaves out. The end-to-end tests (`pnpm e2e`, tests/e2e/*.e2e.ts)
// are collected through Playwright's own listing (`playwright test --list`). It fails when
//   - a test carries no ID, skipped and todo tests included,
//   - a test carries an ID that tests/ids.txt does not list,
//   - tests/ids.txt lists an ID that no test carries, or holds anything but sorted IDs,
//   - a test file cannot be collected, or a test or suite is marked `.only`, which silently skips
//     the rest of its file,
//   - the repository holds a test-like file that Vitest does not collect, such as `*.spec.ts`,
//     `*.test.js` or a file under `__tests__/`. The only test file names are *.test.ts and
//     *.test.tsx (vitest.config.ts), so such a file would never run and never be checked,
//   - tests/manifest.json, the list tests/ids.txt replaced, is back.
// A skipped test still carries its ID, because a platform-specific test is skipped on the other OS.
//
//   pnpm ids [text]    every test as `ID  file:line  title`, or those whose line holds the text
//   pnpm ids --write   adds the IDs the tests carry and the list lacks, sorted. It never removes
//                      one: retiring an ID is deleting its line by hand, which the diff shows.
//                      It writes nothing while a test file fails to load or a line of the list
//                      is neither an ID nor one of Git's conflict markers.
//   pnpm ids --check   the check, which pnpm verify runs
// `--root <dir>` runs one of them on another tree, which the tests use for their fixtures.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createVitest } from "vitest/node";
import "../packages/testkit/src/short-temp.ts";
import { binPath, repoRoot, runNode } from "./run.ts";

const ID_SOURCE = "[A-Z][A-Z0-9]*(?:\\.[a-z0-9]+(?:-[a-z0-9]+)*)+";
const ID = new RegExp(`^${ID_SOURCE}$`);
const ID_TAG = new RegExp(`\\[(${ID_SOURCE})\\]`, "g");

/** The list of every test ID, relative to the root. */
export const IDS_FILE = "tests/ids.txt";
/**
 * The list tests/ids.txt replaced. A branch made before the change brings it back when it merges
 * main and keeps its side of the conflict, and nothing else would read it again.
 */
const RETIRED_FILE = "tests/manifest.json";

export interface CollectedTest {
  /** Full name, with enclosing suite titles joined by " > ". */
  name: string;
  file: string;
  line?: number;
}

export function idsInTitle(name: string): string[] {
  return [...name.matchAll(ID_TAG)].map((m) => m[1] ?? "");
}

/** The IDs of tests/ids.txt's text, and one message per line that is not a new ID in order. */
export function parseIds(text: string): { ids: string[]; errors: string[] } {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const ids: string[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const at = `${IDS_FILE} line ${String(index + 1)}`;
    if (!ID.test(line)) {
      errors.push(`${at}: ${JSON.stringify(line)} is not a test ID`);
    } else if (seen.has(line)) {
      errors.push(`${at}: "${line}" is listed twice`);
    } else {
      seen.add(line);
      ids.push(line);
    }
  }
  if (ids.some((id, i) => i > 0 && id < (ids[i - 1] ?? ""))) {
    errors.push(`${IDS_FILE} is not sorted (pnpm ids --write sorts it)`);
  }
  return { ids, errors };
}

/** Reads tests/ids.txt under `root`, and says when the list it replaced is back. */
export function readIds(root: string = repoRoot): { ids: string[]; errors: string[] } {
  const path = join(root, IDS_FILE);
  const read = existsSync(path)
    ? parseIds(readFileSync(path, "utf8"))
    : { ids: [], errors: [`${IDS_FILE} is missing (pnpm ids --write makes it)`] };
  if (existsSync(join(root, RETIRED_FILE))) {
    read.errors.push(
      `${RETIRED_FILE} is retired: ${IDS_FILE} lists the IDs. ` +
        `Remove it (git rm ${RETIRED_FILE}) and run pnpm ids --write.`,
    );
  }
  return read;
}

/** One message per test that carries no ID or an ID the list does not hold. */
export function checkIds(listed: ReadonlySet<string>, tests: readonly CollectedTest[]) {
  const errors: string[] = [];
  for (const t of tests) {
    const where = `${t.file}${t.line === undefined ? "" : `:${String(t.line)}`} "${t.name}"`;
    const ids = idsInTitle(t.name);
    if (ids.length === 0) errors.push(`${where} carries no test ID`);
    for (const id of ids) {
      if (!listed.has(id)) {
        errors.push(`${where} carries "${id}", which ${IDS_FILE} does not list (pnpm ids --write)`);
      }
    }
  }
  return errors;
}

const uncarried = (id: string) =>
  `${IDS_FILE} lists "${id}", which no test carries (delete its line if the ID is retired)`;

/** One message per listed ID that no collected test carries. */
export function checkListed(listed: readonly string[], tests: readonly CollectedTest[]) {
  const carried = new Set(tests.flatMap((t) => idsInTitle(t.name)));
  return listed.filter((id) => !carried.has(id)).map(uncarried);
}

/** Git's conflict markers: writing keeps the IDs of both sides and drops only these lines. */
const CONFLICT_MARKER = /^(?:<{7}|={7}|>{7}|\|{7})(?: |$)/;

/**
 * The text of tests/ids.txt with the carried IDs added: every listed ID kept, each once, sorted.
 * Any other line refuses, because dropping it could erase the one record of a lost test.
 */
export function withCarried(
  text: string,
  tests: readonly CollectedTest[],
): { text: string; added: string[] } | { errors: string[] } {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const errors = lines.flatMap((line, index) =>
    ID.test(line) || CONFLICT_MARKER.test(line)
      ? []
      : [
          `${IDS_FILE} line ${String(index + 1)}: ${JSON.stringify(line)} is not a test ID. ` +
            "Correct or delete it by hand; nothing was written.",
        ],
  );
  if (errors.length > 0) return { errors };
  const listed = new Set(lines.filter((line) => ID.test(line)));
  const added = [...new Set(tests.flatMap((t) => idsInTitle(t.name)))]
    .filter((id) => !listed.has(id))
    .sort();
  const ids = [...new Set([...listed, ...added])].sort();
  return { text: ids.map((id) => `${id}\n`).join(""), added };
}

/** A name that marks a file as a test in some runner: *.test.* or *.spec.*, or code in __tests__/. */
const TEST_LIKE = /\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)__tests__\/.*\.[cm]?[jt]sx?$/;
/** Folders never searched for tests. The first three at any depth, the rest at the root only. */
const SKIP_ANYWHERE = new Set(["node_modules", "dist", "coverage"]);
const SKIP_AT_ROOT = new Set(["local", ".claude", ".git"]);

/** Every file in the repository whose name marks it as a test, as a path relative to `root`. */
export function testLikeFiles(root: string = repoRoot): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (SKIP_ANYWHERE.has(entry.name) || (dir === "" && SKIP_AT_ROOT.has(entry.name))) continue;
        walk(path);
      } else if (entry.isFile() && TEST_LIKE.test(path)) {
        found.push(path);
      }
    }
  };
  walk("");
  return found.sort();
}

/** One message per test-like file that Vitest does not collect, so it would never run. */
export function checkTestFiles(testLike: readonly string[], collected: readonly string[]) {
  const runs = new Set(collected);
  return testLike
    .filter((file) => !runs.has(file))
    .map(
      (file) =>
        `${file} looks like a test file, but Vitest does not run it. ` +
        "Test files are named *.test.ts or *.test.tsx.",
    );
}

export interface Collection {
  tests: CollectedTest[];
  /** Every file Vitest collects, including files whose tests are all skipped. */
  files: string[];
  /** Files that failed to load, `.only` marks and other collection errors. */
  errors: string[];
}

/**
 * Renders an error for a one-line report and never throws. Vitest hands over serialized errors:
 * plain objects, sometimes without a prototype, so String() can throw on them. The message comes
 * first, then the first line of the stack, then String() and JSON, then a fixed fallback.
 */
export function describeError(error: unknown): string {
  const text = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : "");
  try {
    if (typeof error === "string") return text(error) || "empty error";
    if (typeof error === "object" && error !== null) {
      const fields = error as { message?: unknown; stack?: unknown };
      const message = text(fields.message);
      if (message !== "") return message;
      const stack = text(fields.stack).split(/\r?\n/)[0] ?? "";
      if (stack !== "") return stack;
    }
  } catch {
    // A throwing getter. Fall through to the plainer renderings.
  }
  for (const render of [(e: unknown) => String(e), (e: unknown) => JSON.stringify(e)]) {
    try {
      const rendered = text(render(error));
      if (rendered !== "" && rendered !== "[object Object]" && rendered !== "{}") return rendered;
    } catch {
      // Try the next rendering.
    }
  }
  return "unknown error (it could not be rendered)";
}

const TEMP_VARIABLES = ["TMPDIR", "TEMP", "TMP"] as const;

/**
 * Collecting loads each test file and runs none of its hooks, so a folder a file makes as it loads
 * would stay. Collection, and every process it starts, gets a temporary folder of its own; the call
 * returned puts the person's back and removes it.
 */
function ownTemp(): () => void {
  const was = TEMP_VARIABLES.map((name) => process.env[name]);
  const scratch = mkdtempSync(join(tmpdir(), "ttasks-collect-"));
  for (const name of TEMP_VARIABLES) process.env[name] = scratch;
  return () => {
    TEMP_VARIABLES.forEach((name, i) => {
      const value = was[i];
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    });
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
}

/** Collects every test Vitest would run, skipped and todo tests included, without running them. */
export async function collectTests(root: string = repoRoot): Promise<Collection> {
  const rel = (file: string) => relative(root, file).replaceAll("\\", "/");
  const restore = ownTemp();
  // allowOnly: false makes Vitest itself fail every test and suite marked .only, as it does in CI.
  const vitest = await createVitest({
    root,
    watch: false,
    reporters: [],
    allowOnly: false,
    includeTaskLocation: true,
  });
  try {
    const specs = await vitest.globTestSpecifications();
    // staticParse: false loads each file for real, so generated titles (test.each, template
    // strings) are seen as Vitest runs them. The default static parser only reads source text.
    const { testModules, unhandledErrors } = await vitest.collect(undefined, {
      staticParse: false,
    });
    const tests: CollectedTest[] = [];
    const errors: string[] = unhandledErrors.map(
      (e) => `vitest: unhandled error during collection: ${describeError(e)}`,
    );
    for (const module of testModules) {
      const file = rel(module.moduleId);
      const at = (name: string, line?: number) =>
        `${file}${line === undefined ? "" : `:${String(line)}`} "${name}"`;
      for (const e of module.errors()) {
        errors.push(`${file} could not be collected: ${describeError(e)}`);
      }
      for (const suite of module.children.allSuites()) {
        for (const e of suite.errors()) {
          errors.push(`${at(suite.fullName, suite.location?.line)}: ${describeError(e)}`);
        }
      }
      for (const test of module.children.allTests()) {
        for (const e of test.result().errors ?? []) {
          errors.push(`${at(test.fullName, test.location?.line)}: ${describeError(e)}`);
        }
        tests.push({
          name: test.fullName,
          file,
          ...(test.location ? { line: test.location.line } : {}),
        });
      }
    }
    return { tests, files: [...new Set(specs.map((s) => rel(s.moduleId)))].sort(), errors };
  } finally {
    await vitest.close();
    restore();
  }
}

/** The end-to-end tests' Playwright config (`pnpm e2e`), relative to the root. */
export const E2E_CONFIG = "tests/e2e/playwright.config.ts";

interface PlaywrightSuite {
  readonly title?: string;
  readonly specs?: readonly { title: string; file: string; line?: number }[];
  readonly suites?: readonly PlaywrightSuite[];
}

/** The tests of a Playwright JSON listing, with their describe titles joined as Vitest does. */
export function playwrightTests(listing: { suites?: readonly PlaywrightSuite[] }): CollectedTest[] {
  const tests: CollectedTest[] = [];
  const walk = (suite: PlaywrightSuite, path: readonly string[]) => {
    for (const spec of suite.specs ?? []) {
      tests.push({
        name: [...path, spec.title].join(" > "),
        file: `tests/e2e/${spec.file.replaceAll("\\", "/")}`,
        ...(spec.line === undefined ? {} : { line: spec.line }),
      });
    }
    for (const child of suite.suites ?? []) walk(child, [...path, child.title ?? ""]);
  };
  // The top-level suites are the files: their titles are paths, not part of a test's name.
  for (const file of listing.suites ?? []) walk(file, []);
  return tests;
}

/**
 * Collects the end-to-end tests the way Playwright itself sees them (`playwright test --list`),
 * without a browser or the global setup. A tree without the config has none.
 */
export function collectE2e(root: string = repoRoot): Collection {
  if (!existsSync(join(root, E2E_CONFIG))) return { tests: [], files: [], errors: [] };
  const restore = ownTemp();
  let listed: ReturnType<typeof runNode>;
  try {
    listed = runNode(
      binPath("@playwright/test", "playwright"),
      ["test", "--config", E2E_CONFIG, "--list", "--reporter=json"],
      { cwd: root, capture: true },
    );
  } finally {
    restore();
  }
  let listing: { suites?: PlaywrightSuite[]; errors?: { message?: string }[] };
  try {
    listing = JSON.parse(listed.stdout) as typeof listing;
  } catch {
    return { tests: [], files: [], errors: [`playwright could not list ${E2E_CONFIG}`] };
  }
  const errors = (listing.errors ?? []).map((e) => `playwright: ${describeError(e.message ?? e)}`);
  if (listed.status !== 0 && errors.length === 0) {
    errors.push(`playwright could not list ${E2E_CONFIG} (exit ${String(listed.status)})`);
  }
  const tests = playwrightTests(listing);
  return { tests, files: [...new Set(tests.map((t) => t.file))].sort(), errors };
}

/**
 * The tests whose titles carry an ID in their source text, listed without loading any file:
 * Vitest's static listing reads the repository in seconds, where loading every file to collect it
 * takes minutes on CI. A title built as its file runs is not seen here.
 */
export async function taggedTestsInSource(root: string = repoRoot): Promise<CollectedTest[]> {
  const vitest = await createVitest({
    root,
    watch: false,
    reporters: [],
    includeTaskLocation: true,
  });
  try {
    const { testModules } = await vitest.collect(undefined, { staticParse: true });
    return testModules.flatMap((module) =>
      [...module.children.allTests()]
        .filter((test) => idsInTitle(test.fullName).length > 0)
        .map((test) => ({
          name: test.fullName,
          file: relative(root, module.moduleId).replaceAll("\\", "/"),
          ...(test.location ? { line: test.location.line } : {}),
        })),
    );
  } finally {
    await vitest.close();
  }
}

function git(root: string, args: readonly string[], input?: string): string {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    ...(input === undefined ? {} : { input }),
  });
  // git grep exits 1 when nothing matches.
  if (result.status === 0 || (args[0] === "grep" && result.status === 1)) return result.stdout;
  const why = (result.stderr || result.error?.message || `exit ${String(result.status)}`).trim();
  throw new Error(`git ${args.join(" ")} failed: ${why}`);
}

/** What `pnpm check` compares the tree with: a revision, and the paths it is limited to, if any. */
export interface Change {
  base: string;
  paths?: readonly string[];
}

/**
 * The listed IDs whose tag the change removed from a line and that no file of the tree still
 * tags. A tag is found in the text, so an ID only ever built as its file runs is not seen here.
 */
export function orphanedIds(
  listed: readonly string[],
  change: Change,
  root: string = repoRoot,
): string[] {
  const diff = git(root, [
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-renames",
    "-U0",
    change.base,
    ...(change.paths === undefined ? [] : ["--", ...change.paths]),
  ]);
  const removed = new Set(
    diff
      .split("\n")
      .filter((line) => line.startsWith("-") && !line.startsWith("---"))
      .flatMap(idsInTitle),
  );
  const candidates = listed.filter((id) => removed.has(id));
  if (candidates.length === 0) return [];
  const found = git(
    root,
    ["grep", "-h", "-o", "-I", "-F", "--untracked", "-f", "-"],
    candidates.map((id) => `[${id}]`).join("\n"),
  );
  const still = new Set(found.split(/\r?\n/));
  return candidates.filter((id) => !still.has(`[${id}]`)).map(uncarried);
}

/**
 * The ID check `pnpm check` can make in a few seconds: every test it ran, and every other test
 * whose ID is in its source and every end-to-end test, carries listed IDs, and every listed ID
 * whose tag the change removed is still tagged somewhere. A merge can keep a test whose ID the
 * branch took out of the list, in a file the change does not reach.
 */
export async function checkIdsQuickly(
  ran: readonly CollectedTest[],
  change: Change,
  root: string = repoRoot,
): Promise<{ errors: string[]; tests: number }> {
  const list = readIds(root);
  const orphans = orphanedIds(list.ids, change, root);
  const ranFiles = new Set(ran.map((t) => t.file));
  const others = (await taggedTestsInSource(root)).filter((t) => !ranFiles.has(t.file));
  const e2e = collectE2e(root);
  const tests = [...ran, ...others, ...e2e.tests];
  return {
    errors: [...list.errors, ...e2e.errors, ...checkIds(new Set(list.ids), tests), ...orphans],
    tests: tests.length,
  };
}

/** Every test, Vitest's and Playwright's, with the errors of collecting them. */
async function collectAll(root: string): Promise<Collection> {
  const vitest = await collectTests(root);
  const e2e = collectE2e(root);
  return {
    tests: [...vitest.tests, ...e2e.tests],
    files: vitest.files,
    errors: [...vitest.errors, ...e2e.errors],
  };
}

/** Checks every test and test file against tests/ids.txt, and the list against the tests. */
export async function verifyIds(
  root: string = repoRoot,
): Promise<{ errors: string[]; tests: number }> {
  const list = readIds(root);
  const collection = await collectAll(root);
  return {
    errors: [
      ...list.errors,
      ...collection.errors,
      ...checkTestFiles(testLikeFiles(root), collection.files),
      ...checkIds(new Set(list.ids), collection.tests),
      ...checkListed(list.ids, collection.tests),
    ],
    tests: collection.tests.length,
  };
}

/** `pnpm ids`, `pnpm ids <text>`, `pnpm ids --write`, `pnpm ids --check`. Returns the exit code. */
async function main(argv: readonly string[]): Promise<number> {
  let root = repoRoot;
  let mode: "list" | "write" | "check" = "list";
  let text = "";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--write") mode = "write";
    else if (arg === "--check") mode = "check";
    else if (arg === "--root" && argv[i + 1] !== undefined) root = argv[(i += 1)] ?? root;
    else if (!arg.startsWith("--") && text === "") text = arg;
    else {
      console.error("usage: pnpm ids [text] | --write | --check  [--root <dir>]");
      return 2;
    }
  }
  if (mode === "check") {
    const { errors, tests } = await verifyIds(root);
    for (const e of errors) console.error(e);
    console.log(`test IDs: ${String(tests)} tests checked, ${String(errors.length)} problems`);
    return errors.length > 0 ? 1 : 0;
  }
  const collection = await collectAll(root);
  for (const e of collection.errors) console.error(e);
  if (mode === "write") {
    // A file that failed to load hides its tests, so the list is left as it is.
    if (collection.errors.length > 0) {
      console.error(`${IDS_FILE}: nothing written, because the tests could not all be collected`);
      return 1;
    }
    const path = join(root, IDS_FILE);
    const before = existsSync(path) ? readFileSync(path, "utf8") : "";
    const after = withCarried(before, collection.tests);
    if ("errors" in after) {
      for (const e of after.errors) console.error(e);
      return 1;
    }
    if (after.text !== before) writeFileSync(path, after.text);
    for (const id of after.added) console.log(`added ${id}`);
    console.log(`${IDS_FILE}: ${String(after.added.length)} added, none removed`);
  } else {
    const needle = text.toLowerCase();
    const rows = collection.tests
      .flatMap((t) =>
        idsInTitle(t.name).map(
          (id) => `${id}  ${t.file}${t.line === undefined ? "" : `:${String(t.line)}`}  ${t.name}`,
        ),
      )
      .filter((row) => row.toLowerCase().includes(needle))
      .sort();
    for (const row of rows) console.log(row);
  }
  return collection.errors.length > 0 ? 1 : 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
