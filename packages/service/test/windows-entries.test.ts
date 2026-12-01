// The per-user Windows install's entries (install/windows-entries.ts) against a registry in memory
// and a Start menu folder of the test's own: PATH keeps its type and every other entry, the
// command's folder is added once, a failed write puts back only what that run changed, and the
// uninstall takes back only what the install record says this install added.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { runProcess } from "../src/install/process.ts";
import { regText } from "../src/install/registry.ts";
import {
  placeWindowsEntries,
  removeWindowsEntries,
  runningFrom,
  shortcutPath,
  uninstallCommand,
  WINDOWS_CREATED,
  withoutPathEntry,
  withPathEntry,
  type ShortcutToWrite,
  type WindowsEntryOptions,
} from "../src/install/windows-entries.ts";
import { notEndedByUninstall } from "../src/version/uninstall.ts";
import { MemoryRegistry } from "./install-fakes.ts";

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const env = { USERPROFILE: String.raw`C:\Users\mira`, SystemRoot: String.raw`C:\Windows` };
const bin = String.raw`C:\Users\mira\.local\bin`;

const ALL_ADDED: ReadonlySet<string> = new Set(Object.values(WINDOWS_CREATED));

function scratchFolder(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `ttasks-${label}-`));
  folders.push(dir);
  return dir;
}

function setUp(registry = new MemoryRegistry(), commandFolder = bin) {
  const startMenu = scratchFolder("start");
  const written: ShortcutToWrite[] = [];
  const ran: string[][] = [];
  const options: WindowsEntryOptions = {
    places: {
      startMenu,
      environmentKey: String.raw`HKCU\Software\ttasks-test\Environment`,
      appsKey: String.raw`HKCU\Software\ttasks-test\Uninstall\ttasks`,
    },
    bin: commandFolder,
    root: String.raw`C:\Users\mira\.local\share\ttasks`,
    registry,
    env,
    run: (file, args) => {
      ran.push([file, ...args]);
      return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    },
    writeShortcut: (shortcut) => {
      written.push(shortcut);
      writeFileSync(shortcut.path, "lnk");
      return Promise.resolve();
    },
  };
  return { registry, options, written, ran };
}

const pathOf = (registry: MemoryRegistry, key: string) => {
  const value = registry.keys.get(key.toLowerCase())?.get("path");
  return value === undefined ? undefined : { kind: value.kind, text: regText(value) };
};

describe("[A2.install.windows-entries] the per-user Windows install's Start menu entry, PATH entry and Apps entry", () => {
  test("PATH gains the command's folder once, at its end, with every other entry and variable as written", () => {
    expect(withPathEntry(undefined, bin, env)).toBe(bin);
    expect(withPathEntry("", bin, env)).toBe(bin);
    expect(withPathEntry(String.raw`%USERPROFILE%\go\bin;C:\tools;`, bin, env)).toBe(
      String.raw`%USERPROFILE%\go\bin;C:\tools;C:\Users\mira\.local\bin`,
    );
    // Already there: as written, in another case, with a separator at its end, or as a variable.
    for (const there of [bin, `${bin.toUpperCase()}\\`, String.raw`%USERPROFILE%\.local\bin`]) {
      expect(withPathEntry(`C:\\tools;${there}`, bin, env), there).toBeUndefined();
    }
    expect(withoutPathEntry(String.raw`C:\tools;%USERPROFILE%\.local\bin;D:\x`, bin, env)).toBe(
      String.raw`C:\tools;D:\x`,
    );
    expect(withoutPathEntry(String.raw`C:\tools`, bin, env)).toBeUndefined();
    expect(withoutPathEntry(bin, bin, env)).toBe("");
  });

  test("placed: the shortcut runs ttasksw.exe open with its icon; PATH keeps its type; Apps names the uninstall; again changes nothing", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await s.registry.setValue(
      environmentKey,
      "Path",
      "REG_EXPAND_SZ",
      String.raw`%USERPROFILE%\go\bin`,
    );
    const placed = await placeWindowsEntries(s.options);
    expect(placed.created).toEqual([
      WINDOWS_CREATED.startMenu,
      WINDOWS_CREATED.path,
      WINDOWS_CREATED.apps,
    ]);
    expect(s.written).toEqual([
      {
        path: shortcutPath(s.options.places),
        target: `${bin}\\ttasksw.exe`,
        args: "open",
        icon: `${bin}\\ttasksw.exe`,
      },
    ]);
    expect(pathOf(s.registry, environmentKey)).toEqual({
      kind: "hex(2)",
      text: String.raw`%USERPROFILE%\go\bin;C:\Users\mira\.local\bin`,
    });
    // Windows is told the environment changed, by a broadcast: no value is written for it.
    expect(s.ran.some((args) => args.join(" ").includes("SendMessageTimeout"))).toBe(true);
    expect([...(s.registry.keys.get(environmentKey.toLowerCase())?.keys() ?? [])]).toEqual([
      "path",
    ]);
    const apps = s.registry.keys.get(appsKey.toLowerCase());
    expect(apps?.get("displayname")?.data).toBe("TTasks");
    expect(apps?.get("publisher")?.data).toBe("TumbleToad");
    expect(apps?.get("uninstallstring")?.data).toBe(
      `"${bin}\\ttasks.exe" uninstall --from-settings`,
    );
    expect(apps?.get("uninstallstring")?.data).toBe(uninstallCommand(bin));
    expect(apps?.get("nomodify")).toEqual({
      name: "NoModify",
      kind: "REG_DWORD",
      data: "00000001",
    });
    // A second finish adds no second PATH entry, and does not claim the one there.
    const again = await placeWindowsEntries(s.options);
    expect(again.created).toEqual([WINDOWS_CREATED.startMenu, WINDOWS_CREATED.apps]);
    expect(pathOf(s.registry, environmentKey)?.text).toBe(
      String.raw`%USERPROFILE%\go\bin;C:\Users\mira\.local\bin`,
    );
  });

  test("removed: what the install added, only this folder's PATH entry and the Apps key that names this install; another program's entries stay", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await s.registry.setValue(environmentKey, "Path", "REG_SZ", String.raw`C:\tools`);
    await placeWindowsEntries(s.options);
    const removed = await removeWindowsEntries({ ...s.options, created: ALL_ADDED });
    expect(removed).toEqual({
      removed: [shortcutPath(s.options.places), `PATH: ${bin}`, appsKey],
      kept: [],
    });
    expect(existsSync(shortcutPath(s.options.places))).toBe(false);
    expect(pathOf(s.registry, environmentKey)).toEqual({
      kind: "REG_SZ",
      text: String.raw`C:\tools`,
    });
    expect(s.registry.has(appsKey)).toBe(false);

    // An Apps key of another install (another uninstall command) and a PATH without the folder.
    const other = setUp();
    await other.registry.setString(
      other.options.places.appsKey,
      "UninstallString",
      String.raw`"D:\x\ttasks.exe" uninstall --from-settings`,
    );
    await other.registry.setValue(
      other.options.places.environmentKey,
      "Path",
      "REG_SZ",
      String.raw`C:\tools`,
    );
    mkdirSync(other.options.places.startMenu, { recursive: true });
    expect(await removeWindowsEntries({ ...other.options, created: ALL_ADDED })).toEqual({
      removed: [],
      kept: [],
    });
    expect(other.registry.has(other.options.places.appsKey)).toBe(true);
  });

  test("a PATH entry that was there before the install stays at its uninstall: another tool in the shared folder keeps working", async () => {
    const s = setUp();
    const { environmentKey } = s.options.places;
    const before = String.raw`C:\tools;C:\Users\mira\.local\bin`;
    await s.registry.setValue(environmentKey, "Path", "REG_EXPAND_SZ", before);
    const placed = await placeWindowsEntries(s.options);
    expect(placed.created).not.toContain(WINDOWS_CREATED.path);
    // The record keeps what the first install said, so a reinstall cannot claim the entry either.
    const created = new Set(placed.created);
    const done = await removeWindowsEntries({ ...s.options, created });
    expect(done.removed).not.toContain(`PATH: ${bin}`);
    expect(pathOf(s.registry, environmentKey)?.text).toBe(before);
  });

  test("a PATH entry the install added stays while another program's files are in that folder", async () => {
    const shared = scratchFolder("bin");
    const s = setUp(new MemoryRegistry(), shared);
    const { environmentKey } = s.options.places;
    await placeWindowsEntries(s.options);
    for (const own of ["ttasks.exe", "ttasksw.exe", "ttasks.exe.old-1"]) {
      writeFileSync(join(shared, own), "ours");
    }
    writeFileSync(join(shared, "claude.exe"), "another tool");
    const done = await removeWindowsEntries({ ...s.options, created: ALL_ADDED });
    expect(done.removed).not.toContain(`PATH: ${shared}`);
    expect(done.kept).toEqual([
      `the PATH entry ${shared}: other programs are in that folder (claude.exe)`,
    ]);
    expect(pathOf(s.registry, environmentKey)?.text).toBe(shared);

    // Without the other program, the entry goes.
    rmSync(join(shared, "claude.exe"));
    const again = await removeWindowsEntries({ ...s.options, created: ALL_ADDED });
    expect(again.removed).toContain(`PATH: ${shared}`);
  });

  test("an install that added no entries (a separate install) takes none back: the daily install's shortcut, PATH entry and Apps entry stay", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await placeWindowsEntries(s.options);
    const done = await removeWindowsEntries({ ...s.options, created: new Set([".", "bin"]) });
    expect(done).toEqual({ removed: [], kept: [] });
    expect(existsSync(shortcutPath(s.options.places))).toBe(true);
    expect(pathOf(s.registry, environmentKey)?.text).toBe(bin);
    expect(s.registry.has(appsKey)).toBe(true);
  });

  test("a reinstall that fails at its first write leaves the working install's entries as they were", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await placeWindowsEntries(s.options);
    writeFileSync(shortcutPath(s.options.places), "the working shortcut");
    const failing: WindowsEntryOptions = {
      ...s.options,
      writeShortcut: () => Promise.reject(new Error("the shortcut was not written (exit 1)")),
    };
    await expect(placeWindowsEntries(failing)).rejects.toThrow(/not written/);
    expect(readFileSync(shortcutPath(s.options.places), "utf8")).toBe("the working shortcut");
    expect(pathOf(s.registry, environmentKey)?.text).toBe(bin);
    expect(s.registry.keys.get(appsKey.toLowerCase())?.get("uninstallstring")?.data).toBe(
      uninstallCommand(bin),
    );
  });

  test("a failure after the entries were written puts back exactly what that run changed, and only that", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await s.registry.setValue(environmentKey, "Path", "REG_SZ", String.raw`C:\tools`);
    await s.registry.setString(appsKey, "DisplayName", "TTasks (older)");
    // A first install: no shortcut, the folder not on PATH, an Apps key with one value of before.
    const placed = await placeWindowsEntries(s.options);
    expect(await placed.undo()).toEqual([]);
    expect(existsSync(shortcutPath(s.options.places))).toBe(false);
    expect(pathOf(s.registry, environmentKey)).toEqual({
      kind: "REG_SZ",
      text: String.raw`C:\tools`,
    });
    expect([...(s.registry.keys.get(appsKey.toLowerCase())?.values() ?? [])]).toEqual([
      { name: "DisplayName", kind: "REG_SZ", data: "TTasks (older)" },
    ]);

    // A write in the middle that fails (the Apps key) puts back the shortcut and PATH too.
    const t = setUp();
    t.registry.beforeWrite = (key) => {
      if (key.toLowerCase() === t.options.places.appsKey.toLowerCase()) {
        throw new Error("reg add failed (exit 1)");
      }
    };
    await expect(placeWindowsEntries(t.options)).rejects.toThrow(/reg add failed/);
    t.registry.beforeWrite = undefined;
    expect(existsSync(shortcutPath(t.options.places))).toBe(false);
    expect(pathOf(t.registry, t.options.places.environmentKey)).toBeUndefined();
    expect(t.registry.has(t.options.places.appsKey)).toBe(false);
  });

  test("the processes the uninstall does not end itself: a command in a terminal, an agent app's tools; not the window or what the supervisor started", () => {
    const root = String.raw`C:\Users\mira\.local\share\ttasks`;
    const found = [
      { pid: 10, ppid: 1, path: `${bin}\\ttasksw.exe` },
      { pid: 11, ppid: 10, path: `${root}\\versions\\1.0.0\\runtime\\node.exe` },
      { pid: 12, ppid: 11, path: `${root}\\versions\\1.0.0\\runtime\\node.exe` },
      { pid: 20, ppid: 2, path: `${root}\\versions\\1.0.0\\app\\ttasks-app.exe` },
      { pid: 21, ppid: 20, path: `${root}\\versions\\1.0.0\\app\\ttasks-app.exe` },
      { pid: 30, ppid: 3, path: `${bin}\\ttasks.exe` },
      { pid: 31, ppid: 30, path: `${root}\\versions\\1.0.0\\runtime\\node.exe` },
    ];
    expect(notEndedByUninstall(found, bin).map((p) => p.pid)).toEqual([30, 31]);
  });

  test.runIf(process.platform === "win32")(
    "the programs running from a folder or as an exact file are found by their executable's path, all but those left out",
    async () => {
      const folder = dirname(process.execPath);
      const found = await runningFrom([folder], [], [], runProcess);
      expect(found.some((p) => p.pid === process.pid && p.ppid > 0)).toBe(true);
      expect(found.every((p) => p.path.toLowerCase().startsWith(folder.toLowerCase()))).toBe(true);
      const left = await runningFrom([folder], [], [process.pid], runProcess);
      expect(left.some((p) => p.pid === process.pid)).toBe(false);
      // By exact path only: a folder's other programs are not looked at.
      const exact = await runningFrom([], [process.execPath.toUpperCase()], [], runProcess);
      expect(exact.some((p) => p.pid === process.pid)).toBe(true);
      const elsewhere = await runningFrom([], [join(folder, "not-node.exe")], [], runProcess);
      expect(elsewhere).toEqual([]);
    },
  );
});
