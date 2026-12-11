// `ttasks uninstall --delete-data` and `--delete-settings` (delete.ts), on test installs in homes of
// the test's own: what goes, what stays and is named, and that another install's data and backups
// are byte for byte what they were. Links are removed as links, and a deletion that stops half-way
// goes on when it runs again.
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { FOLDER_MARKER } from "@ttasks/brand";
import { createSpace, newId, type Id } from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { resolveLayout, type Layout } from "../hub/paths.ts";
import { FolderMarkers, MARKS_FILE, readMarker } from "../ops/marker.ts";
import { deleteBookkeeping, deleteData, planDeletion } from "./delete.ts";

const platform = process.platform;
const windows = platform === "win32";
const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) {
    if (!windows) chmodRecursive(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

function chmodRecursive(dir: string): void {
  try {
    if (!lstatSync(dir).isDirectory()) return;
    chmodSync(dir, 0o700);
    for (const name of readdirSync(dir)) chmodRecursive(join(dir, name));
  } catch {
    // Gone already.
  }
}

/** A home of the test's own, as the OS names it. */
function home(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-delete-")));
  work.push(dir);
  return dir;
}

const daily = (person: string): Layout =>
  resolveLayout({ platform, env: {}, accountHome: person, uid: undefined });

const separate = (root: string): Layout =>
  resolveLayout({ platform, env: { TTASKS_HOME: root }, accountHome: root, uid: undefined });

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Every file, folder and link under `root`, by its path there: a file by its bytes' hash. */
function tree(root: string): Record<string, string> {
  const seen: Record<string, string> = {};
  const walk = (path: string) => {
    const stat = lstatSync(path);
    const name = relative(root, path) || ".";
    if (stat.isSymbolicLink()) seen[name] = `link ${readlinkSync(path)}`;
    else if (stat.isDirectory()) {
      seen[name] = "folder";
      for (const entry of readdirSync(path)) walk(join(path, entry));
    } else seen[name] = createHash("sha256").update(readFileSync(path)).digest("hex");
  };
  walk(root);
  return seen;
}

/** machine.toml naming `spaces`, readable as TTasks reads it. */
function register(layout: Layout, spaces: readonly { id: string; folder: string }[]): void {
  mkdirSync(layout.config, { recursive: true, mode: 0o700 });
  chmodSync(layout.config, 0o700);
  const text = spaces.map((s) => `[[spaces]]\nid = "${s.id}"\npath = '${s.folder}'\n`).join("\n");
  writeFileSync(join(layout.config, "machine.toml"), text, { mode: 0o600 });
}

/** A backups folder the person chose for a space on this computer. */
function chooseBackups(layout: Layout, id: string, folder: string): void {
  put(join(layout.state, "spaces", `${id}.json`), JSON.stringify({ backups: { folder } }));
}

/** A space of this machine, with a file in it and one backup in its default backups folder. */
async function space(
  layout: Layout,
  folder: string,
  name: string,
): Promise<{ id: Id<"sp">; folder: string }> {
  mkdirSync(dirname(folder), { recursive: true });
  const made = createSpace(await checkedDriver(), folder, {
    name,
    ownerLabel: "Fixture",
    machineId: newId("m"),
  });
  const id = made.space.spaceId;
  put(join(layout.backups, id, "backup-1.db"), `backup of ${name}`);
  return { id, folder };
}

/** What an install keeps in its data folder besides the spaces. */
function settled(layout: Layout): void {
  put(join(layout.cache, "update", "latest.json"), "{}");
  put(join(layout.skills, "mine", "SKILL.md"), "my skill");
  put(join(layout.state, "machine.json"), "{}");
  put(join(layout.state, "logs", "service.log"), "log");
  put(join(layout.state, "desktop", "Preferences"), "{}");
  put(join(layout.workdirs, "space-x", "notes.md"), "an agent's notes");
  mkdirSync(join(layout.workdirs, "space-empty"), { recursive: true });
  put(join(layout.tmp, "left.tmp"), "");
}

async function all(layout: Layout, what: "data" | "settings", personHome?: string) {
  const plan = planDeletion(layout, what, new Set(), []);
  const went = await deleteData(plan, layout, personHome);
  const after = deleteBookkeeping(plan, layout);
  return { plan, went, after };
}

/** A link to a folder: a junction on Windows, which needs no right of its own. */
const link = (target: string, path: string) => {
  symlinkSync(target, path, windows ? "junction" : "dir");
};

const notRoot = !windows && process.getuid?.() !== 0;

describe("[A2.uninstall.delete] --delete-data on a test install", () => {
  test("a daily install's data goes whole: its spaces, their backups, markers and settings; another install's data and backups stay byte for byte", async () => {
    const person = home();
    const layout = daily(person);
    const other = separate(join(person, "other"));
    const theirs = await space(other, join(other.spaces, "theirs"), "Theirs");
    register(other, [theirs]);
    settled(other);
    const before = { data: tree(other.data), backups: tree(other.backups) };

    const mine = await space(layout, join(layout.spaces, "work"), "Work");
    register(layout, [mine]);
    settled(layout);
    // A project folder marked for the space alone, and one shared with another space.
    const markers = new FolderMarkers({ file: join(layout.state, MARKS_FILE), home: person });
    const project = join(person, "code", "project");
    const shared = join(person, "code", "shared");
    mkdirSync(project, { recursive: true });
    mkdirSync(shared, { recursive: true });
    const owner = { space: mine.id, kind: "project", id: newId("p") } as const;
    expect(await markers.mark(owner, project)).toBe(true);
    expect(await markers.mark(owner, shared)).toBe(true);
    expect(await markers.mark({ ...owner, space: theirs.id }, shared)).toBe(true);

    const { plan, went, after } = await all(layout, "data", person);
    expect(plan.own).toBe(true);
    expect(plan.spaces).toMatchObject([
      { id: mine.id, name: "Work", backups: join(layout.backups, mine.id) },
    ]);
    expect(plan.folders.map((f) => f.name)).toEqual(["config", "cache", "skills", "state"]);
    expect(plan.workdirs).toEqual([join(layout.workdirs, "space-x")]);
    expect(plan.strangers).toEqual([]);
    expect(plan.backupsLeft).toBe(false);
    expect(went.failed).toBeUndefined();
    expect(after.failed).toBeUndefined();
    expect(went.deleted).toContain(join(project, FOLDER_MARKER));

    expect(existsSync(layout.data)).toBe(false);
    expect(existsSync(layout.backups)).toBe(false);
    expect(await readMarker(project)).toEqual({ state: "none" });
    expect(readdirSync(project)).toEqual([]);
    // Shared with a space that stays: it stays as it was.
    expect(await readMarker(shared)).toMatchObject({ state: "owners" });
    expect({ data: tree(other.data), backups: tree(other.backups) }).toEqual(before);
  });

  test("a separate install's home goes when its install made it; one that was a folder before keeps all of it", async () => {
    for (const made of [true, false]) {
      const root = join(home(), "home");
      const layout = separate(root);
      const mine = await space(layout, join(layout.spaces, "mine"), "Mine");
      register(layout, [mine]);
      settled(layout);
      const before = { data: tree(layout.data), backups: tree(layout.backups) };
      const plan = planDeletion(layout, "data", new Set(made ? ["."] : []), []);
      const went = await deleteData(plan, layout);
      deleteBookkeeping(plan, layout);
      expect(plan.own).toBe(made);
      if (made) {
        expect(went.failed).toBeUndefined();
        expect(existsSync(root)).toBe(false);
        expect(existsSync(layout.backups)).toBe(false);
      } else {
        expect(went.deleted).toEqual([]);
        expect({ data: tree(layout.data), backups: tree(layout.backups) }).toEqual(before);
      }
    }
  });

  test("a space in spaces/ goes whether this computer lists it or not, with the backups of its own ID; an ordinary folder there stays and is named", async () => {
    const layout = daily(home());
    const listed = await space(layout, join(layout.spaces, "work"), "Work");
    const closed = await space(layout, join(layout.spaces, "old"), "Old");
    register(layout, [listed]);
    settled(layout);
    put(join(layout.data, "notes.txt"), "mine");
    put(join(layout.spaces, "lists", "groceries.md"), "mine too");
    // Names no space: not a space.
    put(join(layout.spaces, "broken", "space.json"), "{");
    const keptBefore = tree(join(layout.spaces, "lists"));
    const { plan, went, after } = await all(layout, "data");
    expect(plan.spaces.map((s) => s.name).sort()).toEqual(["Old", "Work"]);
    expect(plan.strangers).toEqual([
      join(layout.data, "notes.txt"),
      join(layout.spaces, "broken"),
      join(layout.spaces, "lists"),
    ]);
    expect(went.failed).toBeUndefined();
    expect(after.failed).toBeUndefined();
    expect(existsSync(listed.folder)).toBe(false);
    expect(existsSync(closed.folder)).toBe(false);
    expect(existsSync(layout.backups)).toBe(false);
    expect(readFileSync(join(layout.data, "notes.txt"), "utf8")).toBe("mine");
    expect(tree(join(layout.spaces, "lists"))).toEqual(keptBefore);
    expect(readdirSync(layout.spaces).sort()).toEqual(["broken", "lists"]);
  });

  test("a space elsewhere keeps its folder and backups; a chosen backups folder, also inside the backups folder, stays whole; other backups stay and are named", async () => {
    const person = home();
    const layout = daily(person);
    const inside = await space(layout, join(layout.spaces, "work"), "Work");
    const outside = await space(layout, join(person, "Documents", "life"), "Life");
    register(layout, [inside, outside]);
    const archive = join(layout.backups, "archive");
    put(join(archive, inside.id, "backup-2.db"), "chosen");
    chooseBackups(layout, inside.id, archive);
    put(join(layout.backups, "sp_0000000000000000000000000z", "backup-1.db"), "an old space's");
    const before = {
      outside: tree(outside.folder),
      backups: tree(join(layout.backups, outside.id)),
      archive: tree(archive),
      old: tree(join(layout.backups, "sp_0000000000000000000000000z")),
    };
    const { plan, went } = await all(layout, "data");
    expect(plan.elsewhere).toMatchObject([{ id: outside.id, name: "Life" }]);
    expect(plan.chosen).toEqual([{ name: "Work", dir: join(archive, inside.id) }]);
    expect(plan.backupsLeft).toBe(true);
    expect(went.failed).toBeUndefined();
    expect(existsSync(inside.folder)).toBe(false);
    expect(existsSync(join(layout.backups, inside.id))).toBe(false);
    expect({
      outside: tree(outside.folder),
      backups: tree(join(layout.backups, outside.id)),
      archive: tree(archive),
      old: tree(join(layout.backups, "sp_0000000000000000000000000z")),
    }).toEqual(before);
  });

  test("a space with a copy elsewhere under the same ID: the old copy's folder goes, and its backups stay byte for byte with the copy", async () => {
    const person = home();
    const layout = daily(person);
    const old = await space(layout, join(layout.spaces, "work"), "Work");
    const moved = join(person, "Documents", "work");
    cpSync(old.folder, moved, { recursive: true });
    register(layout, [{ id: old.id, folder: moved }]);
    const before = { backups: tree(join(layout.backups, old.id)), copy: tree(moved) };
    const { plan, went } = await all(layout, "data");
    expect(plan.spaces).toMatchObject([{ id: old.id, folder: old.folder, backups: undefined }]);
    expect(plan.elsewhere).toMatchObject([{ id: old.id, folder: moved }]);
    expect(went.failed).toBeUndefined();
    expect(existsSync(old.folder)).toBe(false);
    expect({ backups: tree(join(layout.backups, old.id)), copy: tree(moved) }).toEqual(before);
  });

  test("a default backups folder the person chose: each space's backups in it stay and are named, and nothing else there is kept or touched for them", async () => {
    const person = home();
    const layout = daily(person);
    const work = await space(layout, join(layout.spaces, "work"), "Work");
    const life = await space(layout, join(layout.spaces, "life"), "Life");
    register(layout, [work, life]);
    const chosen = join(person, "Backups");
    writeFileSync(
      join(layout.config, "machine.toml"),
      `${readFileSync(join(layout.config, "machine.toml"), "utf8")}\n[backups]\nfolder = '${chosen}'\n`,
    );
    put(join(chosen, work.id, "backup-2.db"), "chosen");
    put(join(chosen, "notes.txt"), "the person's own");
    const before = tree(chosen);
    const { plan, went } = await all(layout, "data");
    expect(plan.chosen).toEqual(
      expect.arrayContaining([
        { name: "Work", dir: join(chosen, work.id) },
        { name: "Life", dir: join(chosen, life.id) },
      ]),
    );
    expect(went.failed).toBeUndefined();
    expect(existsSync(work.folder)).toBe(false);
    expect(tree(chosen)).toEqual(before);
  });

  test("a run again after the registration went still keeps a space elsewhere and its backups", async () => {
    const person = home();
    const layout = daily(person);
    const inside = await space(layout, join(layout.spaces, "work"), "Work");
    const outside = await space(layout, join(person, "Documents", "life"), "Life");
    register(layout, [inside, outside]);
    const before = tree(join(layout.backups, outside.id));
    rmSync(join(layout.config, "machine.toml"));
    const { went } = await all(layout, "data");
    expect(went.failed).toBeUndefined();
    expect(existsSync(inside.folder)).toBe(false);
    expect(existsSync(join(layout.backups, inside.id))).toBe(false);
    expect(tree(join(layout.backups, outside.id))).toEqual(before);
  });

  test("spaces/ and the backups folder as links: the links go, and what they lead to is byte for byte what it was", async () => {
    const person = home();
    const layout = daily(person);
    const far = join(person, "D", "spaces");
    const farBackups = join(person, "D", "backups");
    const moved = await space({ ...layout, backups: farBackups }, join(far, "work"), "Work");
    register(layout, [moved]);
    mkdirSync(layout.data, { recursive: true });
    link(far, layout.spaces);
    link(farBackups, layout.backups);
    const before = { far: tree(far), backups: tree(farBackups) };
    const { plan, went } = await all(layout, "data");
    expect(plan.spaces).toEqual([]);
    expect(plan.links).toEqual([
      { path: layout.spaces, target: far },
      { path: layout.backups, target: farBackups },
    ]);
    expect(went.failed).toBeUndefined();
    expect(existsSync(layout.spaces)).toBe(false);
    expect(existsSync(layout.backups)).toBe(false);
    expect({ far: tree(far), backups: tree(farBackups) }).toEqual(before);
  });

  test("a link inside a space that goes is removed as the link: what it leads to stays", async () => {
    const person = home();
    const layout = daily(person);
    const ours = await space(layout, join(layout.spaces, "work"), "Work");
    const elsewhere = join(person, "elsewhere");
    put(join(elsewhere, "keep.txt"), "keep");
    link(elsewhere, join(ours.folder, "linked"));
    mkdirSync(layout.skills, { recursive: true });
    link(elsewhere, join(layout.skills, "linked"));
    const { went } = await all(layout, "data");
    expect(went.failed).toBeUndefined();
    expect(existsSync(layout.data)).toBe(false);
    expect(readFileSync(join(elsewhere, "keep.txt"), "utf8")).toBe("keep");
  });

  test.runIf(notRoot)(
    "a deletion that cannot go on stops there, names the path, and a second run finishes",
    async () => {
      const layout = daily(home());
      const ours = await space(layout, join(layout.spaces, "work"), "Work");
      register(layout, [ours]);
      settled(layout);
      const stuck = join(layout.cache, "update");
      chmodSync(stuck, 0o500);
      const first = await deleteData(planDeletion(layout, "data", new Set(), []), layout);
      expect(first.failed).toMatchObject({ path: layout.cache });
      expect(first.deleted).toContain(ours.folder);
      expect(existsSync(join(layout.skills, "mine", "SKILL.md"))).toBe(true);
      chmodSync(stuck, 0o700);
      const { went, after } = await all(layout, "data");
      expect(went.failed).toBeUndefined();
      expect(after.failed).toBeUndefined();
      expect(existsSync(layout.data)).toBe(false);
      expect(existsSync(layout.backups)).toBe(false);
    },
  );

  test.runIf(notRoot)(
    "a file in state/tmp that cannot go stops the deletion before the program's turn",
    async () => {
      const layout = daily(home());
      settled(layout);
      chmodSync(layout.tmp, 0o500);
      const went = await deleteData(planDeletion(layout, "settings", new Set(), []), layout);
      expect(went.failed).toMatchObject({ path: join(layout.tmp, "left.tmp") });
    },
  );

  test("a registration that cannot be read is named, and the spaces in spaces/ still go", async () => {
    const person = home();
    const layout = daily(person);
    const ours = await space(layout, join(layout.spaces, "work"), "Work");
    settled(layout);
    mkdirSync(layout.config, { recursive: true, mode: 0o700 });
    writeFileSync(join(layout.config, "machine.toml"), "[[spaces]\nid = ", { mode: 0o600 });
    const { plan, went } = await all(layout, "data");
    expect(plan.unreadable).toBe(join(layout.config, "machine.toml"));
    expect(went.failed).toBeUndefined();
    expect(existsSync(ours.folder)).toBe(false);
  });

  test("the program's own files in a separate install's home are not named as the person's, and the receipt stays for the program's removal", async () => {
    const root = join(home(), "home");
    const layout = separate(root);
    settled(layout);
    put(join(root, "versions", "1.0.0", "bin", "ttasks"), "launcher");
    put(join(root, "home.marker"), "");
    put(join(layout.state, "install.json"), "{}");
    const plan = planDeletion(layout, "data", new Set(["."]), [
      join(root, "versions"),
      join(root, "home.marker"),
      root,
    ]);
    expect(plan.strangers).toEqual([]);
    const went = await deleteData(plan, layout);
    expect(went.failed).toBeUndefined();
    expect(readdirSync(layout.state).sort()).toEqual(["install.json", "tmp"]);
    expect(readdirSync(layout.tmp)).toEqual([]);
  });
});

describe("[A2.uninstall.delete-settings] --delete-settings on a test install", () => {
  test("the skills are named as kept only when there are some", () => {
    const layout = daily(home());
    put(join(layout.state, "machine.json"), "{}");
    expect(planDeletion(layout, "settings", new Set(), []).skills).toBeUndefined();
    mkdirSync(layout.skills, { recursive: true });
    expect(planDeletion(layout, "settings", new Set(), []).skills).toBeUndefined();
    put(join(layout.skills, "mine", "SKILL.md"), "my skill");
    expect(planDeletion(layout, "settings", new Set(), []).skills).toBe(layout.skills);
  });

  test("the spaces, their backups, this computer's identity, the skills and an agent's work stay byte for byte; nothing else of the home is left", async () => {
    for (const made of [undefined, "separate"] as const) {
      const person = home();
      const layout = made === undefined ? daily(person) : separate(join(person, "home"));
      const ours = await space(layout, join(layout.spaces, "work"), "Work");
      register(layout, [ours]);
      settled(layout);
      const report = join(layout.workdirs, "space-x");
      const before = {
        spaces: tree(layout.spaces),
        backups: tree(layout.backups),
        skills: tree(layout.skills),
        report: tree(report),
        identity: readFileSync(join(layout.state, "machine.json"), "utf8"),
      };
      const plan = planDeletion(layout, "settings", new Set(made === undefined ? [] : ["."]), []);
      expect(plan.folders.map((f) => f.name)).toEqual(["config", "cache", "state"]);
      expect(plan.workdirs).toEqual([report]);
      expect(plan.identity).toBe(join(layout.state, "machine.json"));
      expect(plan.skills).toBe(layout.skills);
      const went = await deleteData(plan, layout);
      const after = deleteBookkeeping(plan, layout);
      expect(went.failed).toBeUndefined();
      expect(after.failed).toBeUndefined();
      expect(readdirSync(layout.data).sort()).toEqual(["skills", "spaces", "state"]);
      expect(readdirSync(layout.state).sort()).toEqual(["machine.json", "workdirs"]);
      expect(readdirSync(layout.workdirs)).toEqual(["space-x"]);
      expect({
        spaces: tree(layout.spaces),
        backups: tree(layout.backups),
        skills: tree(layout.skills),
        report: tree(report),
        identity: readFileSync(join(layout.state, "machine.json"), "utf8"),
      }).toEqual(before);
    }
  });
});
