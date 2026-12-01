// The per-user Windows install's entries (install/windows-entries.ts) against a registry in memory
// and a Start menu folder of the test's own: PATH keeps its type and every other entry, the
// command's folder is added once, and only what the install wrote is taken back.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  withoutPathEntry,
  withPathEntry,
  type ShortcutToWrite,
  type WindowsEntryOptions,
} from "../src/install/windows-entries.ts";
import { MemoryRegistry } from "./install-fakes.ts";

const folders: string[] = [];
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const env = { USERPROFILE: String.raw`C:\Users\mira`, SystemRoot: String.raw`C:\Windows` };
const bin = String.raw`C:\Users\mira\.local\bin`;

function setUp(registry = new MemoryRegistry()) {
  const startMenu = mkdtempSync(join(tmpdir(), "ttasks-start-"));
  folders.push(startMenu);
  const written: ShortcutToWrite[] = [];
  const ran: string[][] = [];
  const options: WindowsEntryOptions = {
    places: {
      startMenu,
      environmentKey: String.raw`HKCU\Software\ttasks-test\Environment`,
      appsKey: String.raw`HKCU\Software\ttasks-test\Uninstall\ttasks`,
    },
    bin,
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
    await placeWindowsEntries(s.options);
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
    // Explorer is told the environment changed.
    expect(s.ran.some((args) => args.join(" ").includes("SetEnvironmentVariable"))).toBe(true);
    const apps = s.registry.keys.get(appsKey.toLowerCase());
    expect(apps?.get("displayname")?.data).toBe("TTasks");
    expect(apps?.get("publisher")?.data).toBe("TumbleToad");
    expect(apps?.get("uninstallstring")?.data).toBe(`"${bin}\\ttasks.exe" uninstall`);
    expect(apps?.get("uninstallstring")?.data).toBe(uninstallCommand(bin));
    expect(apps?.get("nomodify")).toEqual({
      name: "NoModify",
      kind: "REG_DWORD",
      data: "00000001",
    });
    // A second finish adds no second PATH entry.
    await placeWindowsEntries(s.options);
    expect(pathOf(s.registry, environmentKey)?.text).toBe(
      String.raw`%USERPROFILE%\go\bin;C:\Users\mira\.local\bin`,
    );
  });

  test("removed: the shortcut, only this folder's PATH entry and the Apps key that names this install; another program's entries stay", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await s.registry.setValue(environmentKey, "Path", "REG_SZ", String.raw`C:\tools`);
    await placeWindowsEntries(s.options);
    const removed = await removeWindowsEntries(s.options);
    expect(removed).toEqual([shortcutPath(s.options.places), `PATH: ${bin}`, appsKey]);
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
      String.raw`"D:\x\ttasks.exe" uninstall`,
    );
    await other.registry.setValue(
      other.options.places.environmentKey,
      "Path",
      "REG_SZ",
      String.raw`C:\tools`,
    );
    mkdirSync(other.options.places.startMenu, { recursive: true });
    expect(await removeWindowsEntries(other.options)).toEqual([]);
    expect(other.registry.has(other.options.places.appsKey)).toBe(true);
  });

  test.runIf(process.platform === "win32")(
    "the programs running from a folder are found by their executable's path, all but those left out",
    async () => {
      const folder = dirname(process.execPath);
      const found = await runningFrom([folder], [], runProcess);
      expect(found.some((p) => p.pid === process.pid)).toBe(true);
      expect(found.every((p) => p.path.toLowerCase().startsWith(folder.toLowerCase()))).toBe(true);
      const left = await runningFrom([folder], [process.pid], runProcess);
      expect(left.some((p) => p.pid === process.pid)).toBe(false);
    },
  );
});
