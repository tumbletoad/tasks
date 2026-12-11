// `ttasks space list` and `ttasks space backups` as a person reads them: aligned columns under a
// header, sizes in the unit that fits, and every space's backups at once, a forgotten space's too.
// Fixture text only.
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { runMain, startWorld, type CliWorld } from "./cli-harness.ts";

let world: CliWorld;

beforeAll(async () => {
  world = await startWorld("sl");
}, 180_000);

afterAll(async () => {
  await world.close();
}, 120_000);

const user = (argv: string[]) => runMain(argv, { home: world.home, cwd: world.root, tty: true });

/** Each line's text starts where the header's column `name` starts. */
function alignedUnder(lines: readonly string[], name: string): number[] {
  const [header = "", ...rows] = lines;
  const at = header.indexOf(name);
  expect(at, name).toBeGreaterThan(0);
  return rows.map((row) => (row[at - 1] === " " && row[at] !== " " ? at : -1));
}

describe("[A2.3.10.cli.space-lists] The space lists read as aligned tables, and every space's backups list at once", () => {
  test("space list and space backups line up under their headers; --all adds a forgotten space's backups", async () => {
    for (const args of [
      ["space", "create", "Life at home", "--path", join("s", "life")],
      ["space", "create", "Gone", "--path", join("s", "gone")],
      ["space", "backup", "Mira"],
      ["space", "backup", "Life at home"],
      ["space", "backup", "Gone"],
      ["space", "close", "Gone"],
      ["space", "forget", join(world.root, "s", "gone")],
    ]) {
      const ran = await user(args);
      expect(ran.code, ran.stdout + ran.stderr).toBe(0);
    }

    const list = (await user(["space", "list"])).stdout.trimEnd().split("\n");
    expect(list[0]).toMatch(/^Space +Prefix +State +ID +Folder$/u);
    expect(list.slice(1).map((l) => l.split(/ {2,}/u)[0])).toEqual(["Mira", "Life at home"]);
    for (const column of ["Prefix", "State", "ID", "Folder"]) {
      expect(new Set(alignedUnder(list, column)).size, column).toBe(1);
      expect(alignedUnder(list, column)[0], column).toBeGreaterThan(0);
    }

    const one = (await user(["space", "backups", "Mira"])).stdout.trimEnd().split("\n");
    expect(one[0]).toMatch(/^In .+:$/u);
    expect(one[1]).toMatch(/^ {2}Made +Kind +Size +State +Name$/u);
    for (const row of one.slice(2)) {
      expect(row).toMatch(/^ {2}\d{4}-\d{2}-\d{2} \d{2}:\d{2} +\w+ +\d+(\.\d)? [kM]?B +ok +\S+$/u);
      // The size column is aligned to the right, under the end of its header.
      expect(row.indexOf(" ok ")).toBe((one[1] ?? "").indexOf(" State"));
    }

    const every = (await user(["space", "backups", "--all"])).stdout;
    const headings = every.split("\n").filter((l) => /^\S.*, in .+:$/u.test(l));
    expect(headings.map((h) => h.split(", in ")[0])).toEqual([
      "Mira",
      "Life at home",
      "Gone (no longer listed)",
    ]);
    const json = JSON.parse((await user(["space", "backups", "--all", "--json"])).stdout) as {
      spaces: { name?: string; listed: boolean; folders: { backups?: { name: string }[] }[] }[];
    };
    const backupsOf = (s: (typeof json.spaces)[number]) =>
      s.folders.flatMap((f) => f.backups ?? []);
    expect(json.spaces.map((s) => [s.name, s.listed, backupsOf(s).length > 0])).toEqual([
      ["Mira", true, true],
      ["Life at home", true, true],
      ["Gone", false, true],
    ]);
    for (const s of json.spaces) for (const b of backupsOf(s)) expect(every).toContain(b.name);

    expect((await user(["space", "backups", "Mira", "--all"])).code).toBe(2);
  }, 180_000);
});
