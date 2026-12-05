import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { testFiles } from "../vitest.config.ts";
import { repoRoot } from "./run.ts";
import {
  checkIds,
  checkIdsQuickly,
  checkListed,
  checkTestFiles,
  describeError,
  idsInTitle,
  parseIds,
  testLikeFiles,
  withCarried,
  type CollectedTest,
} from "./test-ids.ts";

async function writeTree(files: Record<string, string>): Promise<string> {
  // The long form of the path: a temporary folder given by its 8.3 name leads Vitest to name some
  // of its files by the long one, and the check reports paths relative to the root.
  const root = await realpath(await mkdtemp(join(tmpdir(), "ttasks-test-ids-")));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

const git = (root: string, ...args: string[]) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
};

/** A git tree with `base` committed and `change` applied on top, uncommitted. */
async function writeChange(
  base: Record<string, string>,
  change: Record<string, string | null> = {},
): Promise<string> {
  const root = await writeTree(base);
  git(root, "init", "-q");
  git(root, "add", ".");
  git(root, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-qm", "base");
  for (const [path, content] of Object.entries(change)) {
    if (content === null) await rm(join(root, path));
    else await writeFile(join(root, path), content);
  }
  return root;
}

/** The Vitest config of a fixture tree: the repository's test files, with globals. */
const config = () => {
  const { include, exclude } = testFiles;
  return `export default ${JSON.stringify({ test: { include, exclude, globals: true } })};\n`;
};

/** Runs `pnpm ids` with the arguments on a fixture tree. */
const ids = (root: string, ...args: string[]) =>
  spawnSync(process.execPath, [join(repoRoot, "scripts", "test-ids.ts"), ...args, "--root", root], {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
    timeout: 120_000,
  });

const lines = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .sort();

const run = (listed: string[], tests: CollectedTest[]) => [
  ...checkIds(new Set(listed), tests),
  ...checkListed(listed, tests),
];

describe("[A7.3.18.6.manifest-check] the test-ID check", () => {
  test("reads IDs from bracketed tags anywhere in the full test name", () => {
    expect(idsInTitle("[A1.5.receipts.noop-retry] replays the receipt")).toEqual([
      "A1.5.receipts.noop-retry",
    ]);
    expect(idsInTitle("[A7.suite] suite > [A7.suite.case] case")).toEqual([
      "A7.suite",
      "A7.suite.case",
    ]);
    expect(idsInTitle("no tag here")).toEqual([]);
    expect(idsInTitle("[not an id] text")).toEqual([]);
  });

  test("the list is one ID per line, each once, sorted", () => {
    expect(parseIds("A7.a\nA7.b\n")).toEqual({ ids: ["A7.a", "A7.b"], errors: [] });
    expect(parseIds("A7.a\r\nA7.b")).toEqual({ ids: ["A7.a", "A7.b"], errors: [] });
    expect(parseIds("")).toEqual({ ids: [], errors: [] });
    expect(parseIds("A7.a\nlower.case\n\nA7.a\n").errors).toEqual([
      'tests/ids.txt line 2: "lower.case" is not a test ID',
      'tests/ids.txt line 3: "" is not a test ID',
      'tests/ids.txt line 4: "A7.a" is listed twice',
    ]);
    expect(parseIds("A7.b\nA7.a\n").errors).toEqual([
      "tests/ids.txt is not sorted (pnpm ids --write sorts it)",
    ]);
  });

  test("passes when every test carries a listed ID and every listed ID has a test", () => {
    expect(run(["A7.one"], [{ name: "[A7.one] does a thing", file: "a.test.ts" }])).toEqual([]);
    // An ID carried by an enclosing suite, for each of its tests.
    expect(
      run(
        ["A7.suite"],
        [
          { name: "[A7.suite] suite > first", file: "a.test.ts" },
          { name: "[A7.suite] suite > second", file: "a.test.ts" },
        ],
      ),
    ).toEqual([]);
  });

  test("fails on a test without an ID, and on an ID the list does not hold", () => {
    const errors = run(
      ["A7.one"],
      [
        { name: "[A7.one] tagged", file: "a.test.ts" },
        { name: "untagged", file: "b.test.ts", line: 3 },
        { name: "[A7.ghost] unknown", file: "a.test.ts", line: 7 },
      ],
    );
    expect(errors).toEqual([
      'b.test.ts:3 "untagged" carries no test ID',
      'a.test.ts:7 "[A7.ghost] unknown" carries "A7.ghost", which tests/ids.txt does not list (pnpm ids --write)',
    ]);
  });

  test("fails on a listed ID that no collected test carries", () => {
    // What a suite that stops being collected leaves behind, while its tag stays in a helper.
    expect(run(["A7.gone", "A7.one"], [{ name: "[A7.one] x", file: "a.test.ts" }])).toEqual([
      'tests/ids.txt lists "A7.gone", which no test carries (delete its line if the ID is retired)',
    ]);
  });

  test("writing adds the carried IDs, sorted, and keeps every listed one", () => {
    const tests = [
      { name: "[A7.c] one > [A7.a] two", file: "a.test.ts" },
      { name: "[A7.c] three", file: "b.test.ts" },
    ];
    expect(withCarried("A7.retired\nA7.b\nA7.b\n", tests)).toEqual({
      text: "A7.a\nA7.b\nA7.c\nA7.retired\n",
      added: ["A7.a", "A7.c"],
    });
    expect(withCarried("", [])).toEqual({ text: "", added: [] });
  });

  test("writing refuses a line that is not an ID, and never drops one", () => {
    // An ID with a trailing space whose test is gone: dropping the line would erase the one
    // record of the lost test, and the next check would pass.
    const tests = [{ name: "[A7.one] x", file: "a.test.ts" }];
    expect(withCarried("A7.gone \nA7.one\n\nlower.case\n", tests)).toEqual({
      errors: [
        'tests/ids.txt line 1: "A7.gone " is not a test ID. Correct or delete it by hand; nothing was written.',
        'tests/ids.txt line 3: "" is not a test ID. Correct or delete it by hand; nothing was written.',
        'tests/ids.txt line 4: "lower.case" is not a test ID. Correct or delete it by hand; nothing was written.',
      ],
    });
  });

  test("renders any error without throwing", () => {
    // A serialized error as Vitest hands it over: no prototype, so no toString.
    const bare: unknown = Object.assign(Object.create(null) as object, { message: "bare message" });
    expect(() => String(bare)).toThrow(TypeError);
    expect(describeError(bare)).toBe("bare message");
    expect(describeError(new Error("plain"))).toBe("plain");
    expect(describeError({ stack: "Error: from stack\n    at x" })).toBe("Error: from stack");
    expect(describeError("text")).toBe("text");
    expect(describeError({ code: 7 })).toBe('{"code":7}');
    const hostile = {
      get message(): string {
        throw new Error("getter");
      },
      toString(): string {
        throw new Error("toString");
      },
      toJSON(): string {
        throw new Error("toJSON");
      },
    };
    expect(describeError(hostile)).toBe("unknown error (it could not be rendered)");
    expect(describeError(Object.create(null))).toBe("unknown error (it could not be rendered)");
    expect(describeError(undefined)).toBe("undefined");
  });

  test("finds test-like file names outside the ignored folders", async () => {
    const root = await writeTree({
      "a/ok.test.ts": "",
      "a/ok.test.tsx": "",
      "a/b.spec.ts": "",
      "a/c.test.js": "",
      "a/d.test.mjs": "",
      "a/e.spec.cts": "",
      "a/f.test.jsx": "",
      "a/__tests__/g.ts": "",
      "a/__tests__/data.json": "",
      "a/__snapshots__/ok.test.ts.snap": "",
      "a/plain.ts": "",
      "a/latest.ts": "",
      "node_modules/x/h.spec.ts": "",
      "a/node_modules/x/h.test.js": "",
      "a/dist/h.test.js": "",
      "coverage/h.spec.ts": "",
      "local/notes/h.spec.ts": "",
      ".claude/worktrees/x/h.spec.ts": "",
    });
    try {
      const found = testLikeFiles(root);
      expect(found).toEqual([
        "a/__tests__/g.ts",
        "a/b.spec.ts",
        "a/c.test.js",
        "a/d.test.mjs",
        "a/e.spec.cts",
        "a/f.test.jsx",
        "a/ok.test.ts",
        "a/ok.test.tsx",
      ]);
      const problems = checkTestFiles(found, ["a/ok.test.ts", "a/ok.test.tsx"]);
      expect(problems.map((p) => p.slice(0, p.indexOf(" ")))).toEqual([
        "a/__tests__/g.ts",
        "a/b.spec.ts",
        "a/c.test.js",
        "a/d.test.mjs",
        "a/e.spec.cts",
        "a/f.test.jsx",
      ]);
      for (const p of problems) {
        expect(p).toMatch(/ looks like a test file, but Vitest does not run it\. /);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("the quick check names a test it did not run whose ID the list no longer holds", async () => {
    // The state a merge of main can leave: main's test file stays, and the branch took its ID out
    // of the list. The change does not reach the file, so pnpm check does not run it.
    const root = await writeChange({
      "vitest.config.mjs": config(),
      "tests/ids.txt": "A7.one\n",
      "a/kept.test.ts":
        'describe("[A7.gone] kept by the merge", () => {\n  test("still here", () => {});\n});\n',
      "a/ran.test.ts": 'test("[A7.one] ran", () => {});\n',
      // A title built as its file runs: the source shows no ID, which is not a problem here.
      "a/built.test.ts": 'const n = "[A7.one]";\ntest(`${n} built`, () => {});\n',
    });
    try {
      const ran = [{ name: "[A7.one] ran", file: "a/ran.test.ts", line: 1 }];
      const { errors } = await checkIdsQuickly(ran, { base: "HEAD" }, root);
      expect(errors).toEqual([
        'a/kept.test.ts:2 "[A7.gone] kept by the merge > still here" carries "A7.gone", which tests/ids.txt does not list (pnpm ids --write)',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  test("the quick check names a listed ID whose test the change deleted or renamed, and only that", async () => {
    const root = await writeChange(
      {
        "vitest.config.mjs": config(),
        "tests/ids.txt": "A7.deleted\nA7.moved\nA7.renamed\nA7.shared\nA7.untouched\n",
        "a/deleted.test.ts": 'test("[A7.deleted] goes", () => {});\n',
        "a/renamed.test.ts": 'test("[A7.renamed] old name", () => {});\n',
        "a/from.test.ts": 'test("[A7.moved] moves", () => {});\n',
        // A shared suite's title, which a test file loads: the tag stays in the suite.
        "a/suite.ts": 'export const title = "[A7.shared] shared";\n',
        "a/shared.test.ts": 'import { title } from "./suite.ts";\ntest(title, () => {});\n',
        // Only a title built as the file runs carries this ID, in a file the change leaves alone.
        "a/untouched.test.ts": 'const id = "A7.untouched";\ntest(`[${id}] built`, () => {});\n',
      },
      {
        "a/deleted.test.ts": null,
        "a/renamed.test.ts": 'test("[A7.new-name] new name", () => {});\n',
        "a/from.test.ts": null,
        "a/to.test.ts": 'test("[A7.moved] moved", () => {});\n',
        "a/suite.ts": 'export const title = "[A7.shared] shared, renamed";\n',
      },
    );
    try {
      const { errors } = await checkIdsQuickly([], { base: "HEAD" }, root);
      expect(errors.sort()).toEqual([
        'a/renamed.test.ts:1 "[A7.new-name] new name" carries "A7.new-name", which tests/ids.txt does not list (pnpm ids --write)',
        'tests/ids.txt lists "A7.deleted", which no test carries (delete its line if the ID is retired)',
        'tests/ids.txt lists "A7.renamed", which no test carries (delete its line if the ID is retired)',
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  test("the check fails on stray test files, untagged tests, .only, the list against the tests, and the old list", async () => {
    // A small tree checked by the real script with the repository's include and exclude (the union
    // of the product and lab projects).
    // Test files use Vitest globals, so they need no vitest package next to them.
    // The script exits 1, and its stderr holds exactly the problems, one per line.
    const root = await writeTree({
      "vitest.config.mjs": config(),
      // A7.helper's only test file is gone; its tag stays in the helper, which nothing loads.
      "tests/ids.txt": "A7.helper\nA7.one\n",
      "tests/manifest.json": "{}",
      "a/helper.ts": 'export const suite = () => test("[A7.helper] from the helper", () => {});\n',
      "a/good.test.ts":
        'describe("[A7.one] suite", () => {\n  test("runs", () => {});\n});\n' +
        'test("[A7.new] not listed", () => {});\n',
      "a/skipped.test.ts":
        'test.skip("skipped untagged", () => {});\ntest.todo("todo untagged");\n' +
        'test.skipIf(true)("[A7.one] skipped but tagged", () => {});\n',
      "a/focus.test.ts":
        'test.only("[A7.one] focused", () => {});\ntest("[A7.one] other", () => {});\n',
      // A title built at run time, and a call that a static parser would mistake for a test.
      "a/generated.test.ts":
        'const n = "built";\nconst testHelper = (x) => x;\ntestHelper(n);\n' +
        'test(`title ${n}`, () => {});\ntest.each([1])("[A7.one] case %i", () => {});\n',
      "a/stray.spec.ts": 'test("fails but never runs", () => {\n  throw new Error("x");\n});\n',
      // Vitest reports this as a serialized error, which String() cannot render.
      "a/unhandled.test.ts":
        'void Promise.reject(Error("fixture unhandled"));\ntest("[A7.one] still collected", () => {});\n',
      "a/old.test.js": 'test("never runs", () => {});\n',
      "a/__tests__/helper.ts": "export const h = 1;\n",
      "dist/built.test.js": "",
    });
    try {
      const result = ids(root, "--check");
      const all = lines(result.stderr);
      // Vitest may add its own follow-up to an unhandled error ("Closing rpc while ... was
      // pending"), depending on timing. The fixture's message must come through intact.
      const unhandled = all.filter((l) => l.startsWith("vitest: unhandled error"));
      expect(unhandled).toContain("vitest: unhandled error during collection: fixture unhandled");
      const problems = all.filter((l) => !l.startsWith("vitest: unhandled error"));
      expect(problems).toEqual([
        expect.stringContaining("a/__tests__/helper.ts looks like a test file"),
        expect.stringMatching(/^a\/focus\.test\.ts:1 "\[A7\.one\] focused": .*Unexpected \.only/),
        'a/generated.test.ts:4 "title built" carries no test ID',
        'a/good.test.ts:4 "[A7.new] not listed" carries "A7.new", which tests/ids.txt does not list (pnpm ids --write)',
        expect.stringContaining("a/old.test.js looks like a test file"),
        'a/skipped.test.ts:1 "skipped untagged" carries no test ID',
        'a/skipped.test.ts:2 "todo untagged" carries no test ID',
        expect.stringContaining("a/stray.spec.ts looks like a test file"),
        'tests/ids.txt lists "A7.helper", which no test carries (delete its line if the ID is retired)',
        "tests/manifest.json is retired: tests/ids.txt lists the IDs. Remove it (git rm tests/manifest.json) and run pnpm ids --write.",
      ]);
      expect(result.status).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  test("pnpm ids --write adds what the tests carry, removes nothing and refuses rather than guess; pnpm ids lists every test", async () => {
    const root = await writeTree({
      "vitest.config.mjs": config(),
      // Both sides of a merge conflict, which writing turns into one sorted list.
      "tests/ids.txt": "<<<<<<< ours\nA7.retired\n=======\nA7.theirs\n>>>>>>> theirs\n",
      // A test a helper registers: Vitest's static listing does not see it.
      "a/helper.ts": 'export const suite = () => test("[A7.a] from a helper", () => {});\n',
      "a/a.test.ts": 'import { suite } from "./helper.ts";\nsuite();\n',
      "a/b.test.ts": 'test("[A7.b] [A7.theirs] two", () => {});\n',
    });
    try {
      const written = ids(root, "--write");
      expect(written.status).toBe(0);
      expect(await readFile(join(root, "tests", "ids.txt"), "utf8")).toBe(
        "A7.a\nA7.b\nA7.retired\nA7.theirs\n",
      );
      expect(lines(written.stdout)).toEqual([
        "added A7.a",
        "added A7.b",
        "tests/ids.txt: 2 added, none removed",
      ]);
      const listed = ids(root);
      expect(listed.status).toBe(0);
      expect(lines(listed.stdout)).toEqual([
        expect.stringMatching(/^A7\.a {2}a\/a\.test\.ts(:\d+)? {2}\[A7\.a\] from a helper$/),
        "A7.b  a/b.test.ts:1  [A7.b] [A7.theirs] two",
        "A7.theirs  a/b.test.ts:1  [A7.b] [A7.theirs] two",
      ]);
      expect(lines(ids(root, "theirs").stdout)).toEqual([
        "A7.b  a/b.test.ts:1  [A7.b] [A7.theirs] two",
        "A7.theirs  a/b.test.ts:1  [A7.b] [A7.theirs] two",
      ]);

      // A line that is not an ID: the list stays as it is.
      const kept = "A7.a\nA7.b\nA7.gone \nA7.theirs\n";
      await writeFile(join(root, "tests", "ids.txt"), kept);
      const refused = ids(root, "--write");
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain('tests/ids.txt line 3: "A7.gone " is not a test ID.');
      expect(await readFile(join(root, "tests", "ids.txt"), "utf8")).toBe(kept);

      // A test file that fails to load hides its tests: nothing is added from the others either.
      const before = "A7.b\nA7.theirs\n";
      await writeFile(join(root, "tests", "ids.txt"), before);
      await writeFile(join(root, "a", "broken.test.ts"), 'throw new Error("fixture broken");\n');
      const broken = ids(root, "--write");
      expect(broken.status).toBe(1);
      expect(broken.stderr).toContain("nothing written");
      expect(await readFile(join(root, "tests", "ids.txt"), "utf8")).toBe(before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);

  test("a folder a test file makes as it is loaded is gone once the check has collected it", async () => {
    // Collecting runs no hook, so nothing the file has would remove it.
    const root = await writeTree({
      "vitest.config.mjs": config(),
      "tests/ids.txt": "A7.one\n",
      "a/loads.test.ts":
        'import { mkdtempSync, writeFileSync } from "node:fs";\n' +
        'import { tmpdir } from "node:os";\n' +
        'import { join } from "node:path";\n' +
        'const made = mkdtempSync(join(tmpdir(), "loads-"));\n' +
        'writeFileSync(join(import.meta.dirname, "..", "made.txt"), made);\n' +
        'describe("[A7.one] suite", () => {\n  test("runs", () => {});\n});\n',
    });
    try {
      const result = ids(root, "--check");
      expect(result.status, result.stderr).toBe(0);
      const made = await readFile(join(root, "made.txt"), "utf8");
      expect(made).not.toBe("");
      expect(existsSync(made)).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120_000);
});
