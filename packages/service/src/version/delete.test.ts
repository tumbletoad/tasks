// `ttasks uninstall --delete-data` and `--delete-settings` (delete.ts), on test installs in homes of
// the test's own: what goes, what stays and is named, and that another install's data and backups
// are byte for byte what they were. Links are removed as links, and a deletion that stops half-way
// goes on when it runs again.
import { createHash } from "node:crypto";
import {
  chmodSync,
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
import { deleteBookkeeping, deleteData, planDeletion, RegistrationUnreadable } from "./delete.ts";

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

/** A backup folder the person chose for a space on this machine. */
function chooseBackups(layout: Layout, id: string, dir: string): void {
  put(join(layout.state, "spaces", `${id}.json`), JSON.stringify({ backup: { dir } }));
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
  const after = deleteBookkeeping(plan, layout, undefined);
  return { plan, went, after };
}

describe("[A2.uninstall.delete] --delete-data on a test install", () => {
  test("a daily install's data goes whole: its spaces, their backups, markers and settings; another install's data and backups stay byte for byte", async () => {
    const person = home();
    const layout = daily(person);
    const other = separate(join(person, "other"));
    const kept = await space(other, join(other.spaces, "theirs"), "Theirs");
    register(other, [kept]);
    settled(other);
    const before = { data: tree(other.data), backups: tree(other.backups) };

    const mine = await space(layout, join(layout.spaces, "work"), "Work");
    register(layout, [mine]);
    settled(layout);
    // A backup of a space no longer registered goes with the backups folder.
    put(join(layout.backups, "sp_gone", "backup-1.db"), "old");
    // A project folder marked for the space alone, and one shared with another space.
    const markers = new FolderMarkers({ file: join(layout.state, MARKS_FILE), home: person });
    const project = join(person, "code", "project");
    const shared = join(person, "code", "shared");
    mkdirSync(project, { recursive: true });
    mkdirSync(shared, { recursive: true });
    const owner = { space: mine.id, kind: "project", id: newId("p") } as const;
    expect(await markers.mark(owner, project)).toBe(true);
    expect(await markers.mark(owner, shared)).toBe(true);
    expect(await markers.mark({ ...owner, space: kept.id }, shared)).toBe(true);

    const { plan, went, after } = await all(layout, "data", person);
    expect(plan.own).toBe(true);
    expect(plan.spaces).toMatchObject([{ id: mine.id, name: "Work", inside: true }]);
    expect(plan.folders.map((f) => f.name)).toEqual(["config", "cache", "skills", "state"]);
    expect(plan.workdirs).toEqual([join(layout.workdirs, "space-x")]);
    expect(plan.strangers).toEqual([]);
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
      deleteBookkeeping(plan, layout, undefined);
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

  test("what is not TTasks's in the data folder or beside the spaces stays and is named, and so do the folders that hold it", async () => {
    const layout = daily(home());
    const ours = await space(layout, join(layout.spaces, "work"), "Work");
    register(layout, [ours]);
    settled(layout);
    put(join(layout.data, "notes.txt"), "mine");
    put(join(layout.spaces, "unregistered", "list.md"), "mine too");
    const { plan, went, after } = await all(layout, "data");
    expect(plan.strangers).toEqual([
      join(layout.data, "notes.txt"),
      join(layout.spaces, "unregistered"),
    ]);
    expect(went.failed).toBeUndefined();
    expect(after.failed).toBeUndefined();
    expect(readFileSync(join(layout.data, "notes.txt"), "utf8")).toBe("mine");
    expect(readFileSync(join(layout.spaces, "unregistered", "list.md"), "utf8")).toBe("mine too");
    expect(existsSync(ours.folder)).toBe(false);
    expect(readdirSync(layout.data).sort()).toEqual(["notes.txt", "spaces"]);
  });

  test("a space registered outside spaces/ keeps its folder and its backups; a backup folder the person chose keeps what is in it", async () => {
    const person = home();
    const layout = daily(person);
    const inside = await space(layout, join(layout.spaces, "work"), "Work");
    const outside = await space(layout, join(person, "Documents", "life"), "Life");
    register(layout, [inside, outside]);
    const chosen = join(person, "Backups", "work");
    put(join(chosen, "backup-2.db"), "chosen");
    chooseBackups(layout, inside.id, chosen);
    const before = {
      outside: tree(outside.folder),
      backups: tree(join(layout.backups, outside.id)),
      chosen: tree(chosen),
    };
    const { plan, went } = await all(layout, "data");
    expect(plan.spaces).toMatchObject([
      { id: inside.id, inside: true, chosen: true, backups: chosen },
      { id: outside.id, name: "Life", inside: false, chosen: false },
    ]);
    expect(went.failed).toBeUndefined();
    expect(existsSync(inside.folder)).toBe(false);
    expect({
      outside: tree(outside.folder),
      backups: tree(join(layout.backups, outside.id)),
      chosen: tree(chosen),
    }).toEqual(before);
    // The default backups of the space that went, go.
    expect(readdirSync(layout.backups)).toEqual([outside.id]);
  });

  test("a link in the data folder is removed as the link: what it leads to stays", async () => {
    const person = home();
    const layout = daily(person);
    const ours = await space(layout, join(layout.spaces, "work"), "Work");
    register(layout, [ours]);
    const elsewhere = join(person, "elsewhere");
    put(join(elsewhere, "keep.txt"), "keep");
    mkdirSync(layout.skills, { recursive: true });
    symlinkSync(elsewhere, join(ours.folder, "linked"), windows ? "junction" : "dir");
    symlinkSync(elsewhere, join(layout.skills, "linked"), windows ? "junction" : "dir");
    const { went } = await all(layout, "data");
    expect(went.failed).toBeUndefined();
    expect(existsSync(layout.data)).toBe(false);
    expect(readFileSync(join(elsewhere, "keep.txt"), "utf8")).toBe("keep");
  });

  test.runIf(!windows && process.getuid?.() !== 0)(
    "a deletion that cannot go on stops there, names the path that may be partly gone, and a second run finishes",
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
      // What comes after the cache is still there, the registration first: the run again still
      // knows which spaces stay.
      expect(existsSync(join(layout.skills, "mine", "SKILL.md"))).toBe(true);
      expect(existsSync(join(layout.config, "machine.toml"))).toBe(true);
      chmodSync(stuck, 0o700);
      const { went, after } = await all(layout, "data");
      expect(went.failed).toBeUndefined();
      expect(after.failed).toBeUndefined();
      expect(existsSync(layout.data)).toBe(false);
      expect(existsSync(layout.backups)).toBe(false);
    },
  );

  test("a registration that cannot be read stops the plan before anything is deleted", () => {
    const layout = daily(home());
    settled(layout);
    mkdirSync(layout.config, { recursive: true, mode: 0o700 });
    writeFileSync(join(layout.config, "machine.toml"), "[[spaces]\nid = ", { mode: 0o600 });
    const before = tree(layout.data);
    expect(() => planDeletion(layout, "data", new Set(), [])).toThrow(RegistrationUnreadable);
    expect(tree(layout.data)).toEqual(before);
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
  });
});

describe("[A2.uninstall.delete-settings] --delete-settings on a test install", () => {
  test("the spaces, their backups and the skills stay byte for byte; nothing else of the home is left", async () => {
    for (const made of [undefined, "separate"] as const) {
      const person = home();
      const layout = made === undefined ? daily(person) : separate(join(person, "home"));
      const ours = await space(layout, join(layout.spaces, "work"), "Work");
      register(layout, [ours]);
      settled(layout);
      const before = {
        spaces: tree(layout.spaces),
        backups: tree(layout.backups),
        skills: tree(layout.skills),
      };
      const plan = planDeletion(layout, "settings", new Set(made === undefined ? [] : ["."]), []);
      expect(plan.folders.map((f) => f.name)).toEqual(["config", "cache", "state"]);
      expect(plan.backups).toBeUndefined();
      const went = await deleteData(plan, layout);
      const after = deleteBookkeeping(plan, layout, undefined);
      expect(went.failed).toBeUndefined();
      expect(after.failed).toBeUndefined();
      expect(readdirSync(layout.data).sort()).toEqual(["skills", "spaces"]);
      expect({
        spaces: tree(layout.spaces),
        backups: tree(layout.backups),
        skills: tree(layout.skills),
      }).toEqual(before);
    }
  });
});
