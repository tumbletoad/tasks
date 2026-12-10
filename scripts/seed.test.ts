// pnpm seed with a fixed seed gives the same sample twice: runs the script itself, twice, into
// fresh folders, and compares the projects and tasks each holds, by reference and title.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { DATABASE_FILE, openSpaceConnection } from "../packages/storage/src/index.ts";
import { MAX_TASKS } from "../packages/sample/src/index.ts";
import { checkedDriver } from "../packages/testkit/src/index.ts";
import { repoRoot } from "./run.ts";

const made: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "seed-"));
  made.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const seed = (args: string[]) =>
  spawnSync(process.execPath, [join(repoRoot, "scripts", "seed.ts"), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
  });

/** The nodes of the sample at `<out>/mira`: each project and task by kind, reference and title. */
async function held(out: string): Promise<unknown[]> {
  const conn = openSpaceConnection(
    await checkedDriver(),
    join(out, "mira", DATABASE_FILE),
    "reader",
  );
  try {
    return conn
      .prepare(
        "SELECT n.kind, t.ref, n.title FROM nodes n LEFT JOIN tasks t ON t.id = n.id " +
          "ORDER BY n.kind, t.ref, n.title",
      )
      .all();
  } finally {
    conn.close();
  }
}

describe("[A7.3.3.seed.deterministic] pnpm seed", () => {
  test("with a fixed seed it gives the same space twice", async () => {
    const [fixed, tasks] = ["fixed", 3];
    const spaces: unknown[][] = [];
    for (const out of [temp(), temp()]) {
      const result = seed(["--out", out, "--seed", fixed, "--tasks", String(tasks)]);
      expect(result.status, result.stderr).toBe(0);
      expect(readdirSync(out)).toEqual(["maren", "mira"]);
      spaces.push(await held(out));
    }
    expect(spaces[0]?.length).toBeGreaterThan(tasks);
    expect(spaces[1]).toEqual(spaces[0]);
  });

  test("makes the --out folder when it is not there", () => {
    const out = join(temp(), "new", "folder");
    const result = seed(["--out", out, "--tasks", "1"]);
    expect(result.status, result.stderr).toBe(0);
    expect(readdirSync(out)).toEqual(["maren", "mira"]);
  });

  test("builds the largest size it accepts", () => {
    // The reviewer's case: --seed fixed --tasks 2000 failed on a duplicate source key.
    const out = temp();
    const result = seed(["--out", out, "--seed", "fixed", "--tasks", String(MAX_TASKS)]);
    expect(result.status, result.stderr).toBe(0);
    expect(readdirSync(out)).toEqual(["maren", "mira"]);
    // A bound only against a hang: the tree's sample replays the whole generated one, which takes
    // minutes at this size.
  }, 900_000);

  test("refuses bad options and an existing space, naming no path", () => {
    const out = temp();
    for (const args of [
      [],
      ["--out", out, "--tasks", "0"],
      ["--out", out, "--tasks", "many"],
      ["--out", out, "--tasks", "2001"],
      ["--out", out, "--colour", "red"],
    ]) {
      expect(seed(args).status, args.join(" ")).toBe(2);
    }
    expect(readdirSync(out)).toEqual([]);
    expect(seed(["--out", out, "--tasks", "1"]).status).toBe(0);
    const again = seed(["--out", out, "--tasks", "1"]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("SPACE_EXISTS");
    expect(again.stderr).not.toContain(out);
  });
});
