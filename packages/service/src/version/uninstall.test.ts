// The daily install's stable command and its uninstall, on a fixture of an install in a home of
// the test's own: what is provably the install's goes, by the proofs retirement uses, and the
// person's data, backups and files stay, also in the install's own folders.
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { PRODUCT_ID } from "@ttasks/brand";
import { desktopEntryPath, placeDesktopEntry } from "../install/desktop.ts";
import { resolveLayout, type Layout } from "../hub/paths.ts";
import { commandFolder, writeVersionManifest } from "./folder.ts";
import {
  currentFor,
  recordedPath,
  stablePlan,
  writeCurrent,
  writeInstallRecord,
} from "./switch.ts";
import {
  applyUninstall,
  endRunning,
  planUninstall,
  PROCESSES,
  type ProcessTable,
} from "./uninstall.ts";

const platform = process.platform;
const windows = platform === "win32";
const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) {
    if (!windows) chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The daily layout of a home of the test's own: `<home>/.local/share/ttasks` and the rest. */
function dailyLayout(): Layout {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-uninstall-")));
  work.push(home);
  return resolveLayout({ platform, env: {}, accountHome: home, uid: undefined });
}

const VERSION = "1.0.0";

/** An install as the installer leaves it, with its install.json. */
function installed(layout: Layout, extraCreated: readonly string[] = []): void {
  const { root } = layout;
  const folder = join(root, "versions", VERSION);
  mkdirSync(join(folder, "bin"), { recursive: true });
  writeFileSync(join(folder, "bin", "launcher"), "launcher");
  // Windows: the version's own launchers, which the stable ones are copies of, are in its manifest.
  for (const step of stablePlan(root, folder, platform)) {
    if (step.copyOf !== undefined) writeFileSync(step.copyOf, `launcher ${step.copyOf.slice(-6)}`);
  }
  writeVersionManifest(folder, {
    version: VERSION,
    build: "fixture",
    platform: windows ? "win-x64" : "linux-x64",
    node: "26.13.1",
    sqlite: "3.54.1",
    protocol: { min: 1, max: 1 },
  });
  writeCurrent(root, currentFor(VERSION, platform), platform);
  const bin = commandFolder(root);
  mkdirSync(bin, { recursive: true });
  const created = [".", "versions", `versions/${VERSION}`, "current", recordedPath(root, bin)];
  for (const step of stablePlan(root, folder, platform)) {
    if (step.link !== undefined) symlinkSync(step.link, step.path);
    // Windows: the stable launcher is a copy of the version's own.
    else if (step.copyOf !== undefined) writeFileSync(step.path, readFileSync(step.copyOf));
    created.push(recordedPath(root, step.path));
  }
  created.push(...placeDesktopEntry(root, stablePlan(root, folder, platform)[0]?.path ?? ""));
  mkdirSync(layout.state, { recursive: true });
  writeInstallRecord(layout.state, root, platform, {
    installed: VERSION,
    created: [...created, ...extraCreated],
  });
}

/** A version folder's manifest written again, over the files it holds now, as a build lists them. */
function remanifest(folder: string): void {
  rmSync(join(folder, "manifest.json"));
  writeVersionManifest(folder, {
    version: VERSION,
    build: "fixture",
    platform: windows ? "win-x64" : "linux-x64",
    node: "26.13.1",
    sqlite: "3.54.1",
    protocol: { min: 1, max: 1 },
  });
}

describe("[A2.install.daily-uninstall] the daily install's command and its uninstall", () => {
  test("the stable command goes to ~/.local/bin, recorded by its absolute path", () => {
    const layout = dailyLayout();
    expect(commandFolder(layout.root)).toBe(layout.bin);
    const [step] = stablePlan(layout.root, join(layout.root, "versions", VERSION), "linux");
    expect(step?.link).toBe(`../share/${PRODUCT_ID}/current/bin/${PRODUCT_ID}`);
    expect(recordedPath(layout.root, join(layout.bin, PRODUCT_ID))).toBe(
      join(layout.bin, PRODUCT_ID),
    );
    expect(recordedPath(layout.root, join(layout.root, "current"))).toBe("current");
    expect(recordedPath(layout.root, layout.root)).toBe(".");
  });

  test("it names what it removes, removes it, and keeps data, backups and files it did not place, also in versions/", () => {
    const layout = dailyLayout();
    installed(layout);
    // The person's: a space, a backup, a file in the root, another tool's command, and in
    // versions/ a file with a version-like name, a dot folder and a version name with no manifest.
    mkdirSync(join(layout.spaces, "mine"), { recursive: true });
    writeFileSync(join(layout.spaces, "mine", "space.db"), "tasks");
    mkdirSync(layout.backups, { recursive: true });
    writeFileSync(join(layout.backups, "backup.db"), "backup");
    writeFileSync(join(layout.root, "notes.txt"), "mine");
    writeFileSync(join(layout.bin, "other-tool"), "theirs");
    const versions = join(layout.root, "versions");
    writeFileSync(join(versions, "notes.txt"), "mine");
    mkdirSync(join(versions, ".mine"));
    writeFileSync(join(versions, ".mine", "keep.txt"), "mine");
    mkdirSync(join(versions, "2.0.0"));
    writeFileSync(join(versions, "2.0.0", "keep.txt"), "mine");
    // The names an interrupted install, update or removal uses prove nothing: a file, a folder and
    // a link under them stay, and so does a version folder whose manifest is a link.
    writeFileSync(join(versions, ".download-notes"), "mine");
    mkdirSync(join(versions, ".staging-manual"));
    writeFileSync(join(versions, ".staging-manual", "keep.txt"), "mine");
    const linked = join(versions, "3.0.0");
    mkdirSync(linked);
    writeFileSync(
      join(layout.root, "notes.json"),
      readFileSync(join(versions, VERSION, "manifest.json")),
    );
    if (!windows) {
      symlinkSync(
        join(layout.root, "notes.txt"),
        join(versions, ".retiring-1.0.0-0123456789abcdef"),
      );
      symlinkSync(join(layout.root, "notes.json"), join(linked, "manifest.json"));
    }

    const plan = planUninstall(layout, platform);
    const named = plan.removals.map((r) => r.path);
    expect(new Set(named).size, "each path is named once").toBe(named.length);
    expect(named).toContain(join(versions, VERSION));
    expect(named).toContain(join(layout.root, "current"));
    if (!windows) expect(named).toContain(join(layout.bin, PRODUCT_ID));
    expect(named).toContain(desktopEntryPath(layout.root));
    expect(plan.receipt).toBe(join(layout.state, "install.json"));
    const theirs = [
      join(versions, "notes.txt"),
      join(versions, ".mine"),
      join(versions, "2.0.0"),
      join(versions, ".download-notes"),
      join(versions, ".staging-manual"),
      join(versions, "3.0.0"),
      ...(windows ? [] : [join(versions, ".retiring-1.0.0-0123456789abcdef")]),
    ];
    expect(plan.unproven.map((kept) => kept.path).sort()).toEqual([...theirs].sort());
    for (const theirs of [
      join(versions, "notes.txt"),
      join(versions, ".mine"),
      join(versions, "2.0.0"),
      join(versions, ".download-notes"),
      join(versions, ".staging-manual"),
      join(versions, "3.0.0"),
    ]) {
      expect(named).not.toContain(theirs);
    }
    expect(named.some((path) => path.startsWith(layout.spaces))).toBe(false);
    expect(named.some((path) => path.startsWith(layout.backups))).toBe(false);
    expect(plan.kept).toEqual([layout.data, layout.backups]);

    const done = applyUninstall(plan);
    expect(done.failed).toEqual([]);
    expect(existsSync(join(versions, VERSION))).toBe(false);
    expect(existsSync(join(layout.root, "current"))).toBe(false);
    if (!windows) expect(existsSync(join(layout.bin, PRODUCT_ID))).toBe(false);
    expect(existsSync(join(layout.state, "install.json"))).toBe(false);
    expect(existsSync(desktopEntryPath(layout.root))).toBe(false);
    for (const [path, text] of [
      [join(layout.root, "notes.txt"), "mine"],
      [join(layout.bin, "other-tool"), "theirs"],
      [join(versions, "notes.txt"), "mine"],
      [join(versions, ".mine", "keep.txt"), "mine"],
      [join(versions, "2.0.0", "keep.txt"), "mine"],
      [join(versions, ".download-notes"), "mine"],
      [join(versions, ".staging-manual", "keep.txt"), "mine"],
      [join(layout.root, "notes.json"), readFileSync(join(layout.root, "notes.json"), "utf8")],
      [join(layout.spaces, "mine", "space.db"), "tasks"],
      [join(layout.backups, "backup.db"), "backup"],
    ] as const) {
      expect(readFileSync(path, "utf8"), path).toBe(text);
    }
    expect(done.kept).toEqual(expect.arrayContaining([versions, layout.root, layout.bin]));
  });

  test("an empty root and command folder the install made go; then there is nothing to uninstall", () => {
    const layout = dailyLayout();
    installed(layout);
    const done = applyUninstall(planUninstall(layout, platform));
    expect(done.failed).toEqual([]);
    expect(existsSync(layout.root)).toBe(false);
    // The stable command went (a link, or on Windows copies with the version's bytes), and so did
    // the command folder the install made.
    expect(existsSync(layout.bin)).toBe(false);
    expect(() => planUninstall(layout, platform)).toThrow(/nothing to uninstall/);
  });

  test("a receipt of another root, a versions link or a cut-off update removes nothing; a recorded path elsewhere is never touched", () => {
    const layout = dailyLayout();
    const elsewhere = join(layout.data, "..", "elsewhere");
    mkdirSync(elsewhere, { recursive: true });
    installed(layout, [elsewhere]);
    const plan = planUninstall(layout, platform);
    expect(plan.removals.map((r) => r.path)).not.toContain(elsewhere);
    applyUninstall(plan);
    expect(existsSync(elsewhere)).toBe(true);

    const other = dailyLayout();
    installed(other);
    const record = JSON.parse(readFileSync(join(other.state, "install.json"), "utf8")) as Record<
      string,
      unknown
    >;
    writeFileSync(
      join(other.state, "install.json"),
      JSON.stringify({ ...record, root: join(other.root, "..", "another") }),
    );
    expect(() => planUninstall(other, platform)).toThrow(/nothing was removed/);
    writeFileSync(join(other.state, "install.json"), JSON.stringify(record));
    writeFileSync(join(other.state, "update.json"), "{}");
    expect(() => planUninstall(other, platform)).toThrow(/an update was cut off/);
    rmSync(join(other.state, "update.json"));
    if (!windows) {
      // versions/ as a link to a folder elsewhere.
      const versions = join(other.root, "versions");
      const moved = join(other.data, "versions-elsewhere");
      renameSync(versions, moved);
      symlinkSync(moved, versions);
      expect(() => planUninstall(other, platform)).toThrow(/nothing was removed/);
      expect(existsSync(join(moved, VERSION))).toBe(true);
    }
  });

  test.runIf(!windows && process.getuid?.() !== 0)(
    "a removal that fails leaves install.json, so a second run finds what is left, and its folders are not called the person's",
    () => {
      const layout = dailyLayout();
      installed(layout);
      const versions = join(layout.root, "versions");
      chmodSync(versions, 0o500);
      try {
        const done = applyUninstall(planUninstall(layout, platform));
        expect(done.failed).toEqual([{ path: join(versions, VERSION), code: "EACCES" }]);
        expect(existsSync(join(layout.state, "install.json"))).toBe(true);
        // versions/ and the root hold only what could not go: that is said once, as failed.
        expect(done.kept).not.toContain(versions);
        expect(done.kept).not.toContain(layout.root);
      } finally {
        chmodSync(versions, 0o700);
      }
    },
  );

  test("a file saved in a version folder after the plan was shown keeps that folder: it is checked again as it goes", () => {
    const layout = dailyLayout();
    installed(layout);
    const folder = join(layout.root, "versions", VERSION);
    const plan = planUninstall(layout, platform);
    expect(plan.removals).toContainEqual({ path: folder, kind: "version" });
    // While the question stands, the person saves a file there.
    writeFileSync(join(folder, "bin", "late-notes.txt"), "mine");
    const done = applyUninstall(plan);
    expect(done.failed).toEqual([]);
    expect(done.kept).toContain(folder);
    expect(done.removed).not.toContain(folder);
    expect(readFileSync(join(folder, "bin", "late-notes.txt"), "utf8")).toBe("mine");
    expect(existsSync(join(layout.root, "current"))).toBe(false);
  });

  test("a version folder goes only when its manifest proves every file: a file saved in it, or one of it that changed, keeps the whole folder, and it says which and why", () => {
    const layout = dailyLayout();
    installed(layout);
    const folder = join(layout.root, "versions", VERSION);
    writeFileSync(join(folder, "bin", "my-notes.txt"), "mine");
    const saved = planUninstall(layout, platform);
    expect(saved.removals.map((r) => r.path)).not.toContain(folder);
    expect(saved.unproven).toEqual([
      { path: folder, why: "not in manifest.json: bin/my-notes.txt" },
    ]);
    rmSync(join(folder, "bin", "my-notes.txt"));
    writeFileSync(join(folder, "bin", "launcher"), "changed by the person");
    expect(planUninstall(layout, platform).unproven).toEqual([
      { path: folder, why: "changed: bin/launcher" },
    ]);

    writeFileSync(join(folder, "bin", "my-notes.txt"), "mine");
    const done = applyUninstall(planUninstall(layout, platform));
    expect(done.failed).toEqual([]);
    expect(readFileSync(join(folder, "bin", "my-notes.txt"), "utf8")).toBe("mine");
    expect(readFileSync(join(folder, "bin", "launcher"), "utf8")).toBe("changed by the person");
    expect(existsSync(join(layout.root, "current"))).toBe(false);
  });
});

describe("[A2.install.windows-uninstall] the per-user Windows install's uninstall", () => {
  test.runIf(windows)(
    "a launcher copy with the version's bytes goes; one that changed stays and is named",
    () => {
      const layout = dailyLayout();
      installed(layout);
      const plan = planUninstall(layout, platform);
      const launchers = [`${PRODUCT_ID}.exe`, `${PRODUCT_ID}w.exe`].map((exe) =>
        join(layout.bin, exe),
      );
      for (const path of launchers) {
        expect(plan.removals).toContainEqual({ path, kind: "file" });
      }
      writeFileSync(launchers[1] ?? "", "someone else's");
      const changed = planUninstall(layout, platform);
      expect(changed.removals).not.toContainEqual({ path: launchers[1], kind: "file" });
      applyUninstall(changed);
      expect(existsSync(launchers[1] ?? "")).toBe(true);
    },
  );

  test.runIf(windows)(
    "a running program's file is moved aside to go once it ended; a space, a backup and an unrelated file stay",
    async () => {
      const layout = dailyLayout();
      installed(layout);
      mkdirSync(join(layout.spaces, "mine"), { recursive: true });
      writeFileSync(join(layout.spaces, "mine", "space.db"), "tasks");
      mkdirSync(layout.backups, { recursive: true });
      writeFileSync(join(layout.backups, "backup.db"), "backup");
      writeFileSync(join(layout.bin, "other-tool.exe"), "theirs");
      // The running uninstall's own node.exe, in the version folder it removes.
      const runtime = join(layout.root, "versions", VERSION, "runtime");
      mkdirSync(runtime, { recursive: true });
      const node = join(runtime, "node.exe");
      copyFileSync(process.execPath, node);
      remanifest(join(layout.root, "versions", VERSION));
      const running = spawn(node, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      await once(running, "spawn");
      const holding = join(layout.data, "..", "holding");
      work.push(holding);
      try {
        const done = applyUninstall(planUninstall(layout, platform), holding);
        expect(done.failed).toEqual([]);
        expect(done.aside).toEqual([node]);
        expect(readdirSync(holding)).toEqual(["0-node.exe"]);
        expect(existsSync(join(layout.root, "versions"))).toBe(false);
      } finally {
        running.kill();
        await once(running, "exit");
      }
      expect(readFileSync(join(layout.spaces, "mine", "space.db"), "utf8")).toBe("tasks");
      expect(readFileSync(join(layout.backups, "backup.db"), "utf8")).toBe("backup");
      expect(readFileSync(join(layout.bin, "other-tool.exe"), "utf8")).toBe("theirs");
      rmSync(holding, { recursive: true, force: true });
      expect(existsSync(holding)).toBe(false);
    },
  );

  test.runIf(windows)(
    "what runs from the program is ended; another program in the command folder runs on",
    async ({ onTestFailed }) => {
      // A hang here leaves no other trace: on a failure the test says what happened when.
      const began = Date.now();
      const trace: string[] = [];
      const note = (what: string) => trace.push(`${String(Date.now() - began)} ms: ${what}`);
      onTestFailed(() => {
        console.error(`What happened when:\n${trace.join("\n")}`);
      });
      const layout = dailyLayout();
      installed(layout);
      const runtime = join(layout.root, "versions", VERSION, "runtime");
      mkdirSync(runtime, { recursive: true });
      const node = join(runtime, "node.exe");
      copyFileSync(process.execPath, node);
      const other = join(layout.bin, "other-tool.exe");
      copyFileSync(process.execPath, other);
      const start = (name: string, exe: string) => {
        const child = spawn(exe, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
        const ended = once(child, "exit").then(() => {
          note(`${name} ended`);
        });
        return { child, ended, spawned: once(child, "spawn") };
      };
      const ours = start("ours", node);
      const theirs = start("theirs", other);
      await Promise.all([ours.spawned, theirs.spawned]);
      note(`started ours (${String(ours.child.pid)}) and theirs (${String(theirs.child.pid)})`);
      const traced: ProcessTable = {
        ...PROCESSES,
        list: async (timeoutMs) => {
          note(`list asked, within ${String(timeoutMs)} ms`);
          try {
            const all = await PROCESSES.list(timeoutMs);
            const path = all.find((p) => p.pid === ours.child.pid)?.path;
            note(`list read: ours ${path === undefined ? "not in it" : `as "${path}"`}`);
            return all;
          } catch (error) {
            note(`list failed: ${String(error)}`);
            throw error;
          }
        },
        kill: (pid) => {
          note(`kill ${String(pid)}`);
          PROCESSES.kill(pid);
        },
      };
      try {
        const { ended, left } = await endRunning(layout, undefined, traced);
        note("endRunning returned");
        expect(left).toEqual([]);
        expect(ended).toEqual([expect.stringContaining(`(process ${String(ours.child.pid)}`)]);
        await ours.ended;
        expect(ours.child.exitCode !== null || ours.child.signalCode !== null).toBe(true);
        expect(theirs.child.exitCode).toBeNull();
        expect(theirs.child.signalCode).toBeNull();
      } finally {
        ours.child.kill();
        theirs.child.kill();
        await Promise.all([ours.ended, theirs.ended]);
      }
    },
    60_000,
  );
});
