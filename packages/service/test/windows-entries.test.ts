// The per-user Windows install's entries (install/windows-entries.ts) against a registry in memory
// and a Start menu folder of the test's own: PATH keeps its type and every other entry, the
// command's folder is added once, a failed write puts back only what that run changed, and the
// uninstall takes back only what the install record says this install added. On Windows also the
// real helper that removes what the uninstall moved aside.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { runProcess } from "../src/install/process.ts";
import { regText } from "../src/install/registry.ts";
import {
  placeWindowsEntries,
  processList,
  removeWindowsEntries,
  shortcutPath,
  uninstallCommand,
  WINDOWS_CREATED,
  withoutPathEntry,
  withPathEntry,
  type ShortcutToWrite,
  type WindowsEntryOptions,
} from "../src/install/windows-entries.ts";
import type { Layout } from "../src/hub/paths.ts";
import {
  endRunning,
  programProcesses,
  runningElsewhere,
  type ProcessTable,
} from "../src/version/uninstall.ts";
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
  // Elsewhere than Windows the shortcut's Windows path is a file name in the working folder.
  folders.push(shortcutPath(options.places));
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
      removed: [WINDOWS_CREATED.startMenu, WINDOWS_CREATED.path, WINDOWS_CREATED.apps],
      kept: [],
      failed: [],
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
      failed: [],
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
    expect(done.removed).not.toContain(WINDOWS_CREATED.path);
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
    expect(done.removed).not.toContain(WINDOWS_CREATED.path);
    expect(done.kept).toEqual([
      `the PATH entry ${shared}: other programs are in that folder (claude.exe)`,
    ]);
    expect(pathOf(s.registry, environmentKey)?.text).toBe(shared);

    // Without the other program, the entry goes.
    rmSync(join(shared, "claude.exe"));
    const again = await removeWindowsEntries({ ...s.options, created: ALL_ADDED });
    expect(again.removed).toContain(WINDOWS_CREATED.path);
  });

  test("an install that added no entries (a separate install) takes none back: the daily install's shortcut, PATH entry and Apps entry stay", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await placeWindowsEntries(s.options);
    const done = await removeWindowsEntries({ ...s.options, created: new Set([".", "bin"]) });
    expect(done).toEqual({ removed: [], kept: [], failed: [] });
    expect(existsSync(shortcutPath(s.options.places))).toBe(true);
    expect(pathOf(s.registry, environmentKey)?.text).toBe(bin);
    expect(s.registry.has(appsKey)).toBe(true);
  });

  test("an entry that cannot be taken back is named, and the others still go", async () => {
    const s = setUp();
    const { environmentKey, appsKey } = s.options.places;
    await placeWindowsEntries(s.options);
    s.registry.beforeWrite = (key) => {
      if (key === environmentKey) throw new Error("reg.exe failed");
    };
    const done = await removeWindowsEntries({ ...s.options, created: ALL_ADDED });
    expect(done).toEqual({
      removed: [WINDOWS_CREATED.startMenu, WINDOWS_CREATED.apps],
      kept: [],
      failed: [WINDOWS_CREATED.path],
    });
    expect(s.registry.has(appsKey)).toBe(false);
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
});

describe("[A2.install.uninstall-ends] what the Windows uninstall ends of the program", () => {
  const root = String.raw`C:\Users\mira\.local\share\ttasks`;
  const node = `${root}\\versions\\1.0.0\\runtime\\node.exe`;
  // The programs of a desktop where TTasks still runs, and look-alikes that must survive.
  const desktop = [
    { pid: 1, ppid: 0, path: String.raw`C:\Windows\explorer.exe` },
    { pid: 2, ppid: 1, path: String.raw`C:\Program Files\PowerShell\7\pwsh.exe` },
    { pid: 3, ppid: 1, path: String.raw`C:\Users\mira\AppData\Local\AnthropicClaude\claude.exe` },
    // The uninstall itself: its launcher and its node.
    { pid: 40, ppid: 2, path: `${bin}\\ttasks.exe` },
    { pid: 41, ppid: 40, path: node },
    // The supervisor and its service, and the window: asked to end before anything is ended.
    { pid: 10, ppid: 1, path: `${bin}\\ttasksw.exe` },
    { pid: 11, ppid: 10, path: node },
    { pid: 20, ppid: 1, path: `${root}\\versions\\1.0.0\\app\\ttasks-app.exe` },
    { pid: 21, ppid: 20, path: `${root}\\versions\\1.0.0\\app\\ttasks-app.exe` },
    // A command in another terminal, and an agent app's TTasks tools.
    { pid: 30, ppid: 2, path: `${bin}\\TTASKS.EXE` },
    { pid: 31, ppid: 30, path: node },
    { pid: 50, ppid: 3, path: `${bin}\\ttasks.exe` },
    { pid: 51, ppid: 50, path: node },
    // Another program in the shared command folder, one named like TTasks, a folder that starts
    // with the root's name, a TTasks launcher of another install, one Windows gives no path for,
    // and programs of the person's below a root that is also their data home.
    { pid: 60, ppid: 2, path: `${bin}\\other-tool.exe` },
    { pid: 61, ppid: 2, path: `${bin}\\ttasks-helper.exe` },
    { pid: 62, ppid: 2, path: `${root}-old\\node.exe` },
    { pid: 63, ppid: 2, path: String.raw`C:\tools\bin\ttasks.exe` },
    { pid: 64, ppid: 2, path: "" },
    { pid: 65, ppid: 2, path: `${root}\\spaces\\tools\\build.exe` },
    { pid: 66, ppid: 2, path: `${root}\\versions-old\\node.exe` },
  ];
  const lookAlikes = [1, 2, 3, 60, 61, 62, 63, 64, 65, 66];

  test("only the program's own processes are ever ended: in its version folders or its two launchers by exact path, never by name, never the uninstall or what it runs under", () => {
    const ids = (self: number[]) =>
      programProcesses(desktop, root, bin, self)
        .map((p) => p.pid)
        .sort((a, b) => a - b);
    expect(ids([41, 40])).toEqual([10, 11, 20, 21, 30, 31, 50, 51]);
    // Its launcher is spared as what it runs under, also when only its own ID is known.
    expect(ids([41])).toEqual([10, 11, 20, 21, 30, 31, 50, 51]);
  });

  /** A desktop's processes in memory: `kill` ends one unless it is `stubborn`; `later` start meanwhile. */
  function stand(options: { stubborn?: number[]; endsSoon?: number[]; later?: typeof desktop }) {
    let running = [...desktop];
    const killed: { pid: number; at: number }[] = [];
    let lists = 0;
    const table: ProcessTable = {
      list: () => {
        lists += 1;
        // What was asked to end and does so on its own; what starts during the wait.
        if (lists === 2) {
          running = running.filter((p) => !(options.endsSoon ?? []).includes(p.pid));
          running.push(...(options.later ?? []));
        }
        return Promise.resolve(running.map((p) => ({ ...p })));
      },
      kill: (pid) => {
        killed.push({ pid, at: Date.now() });
        if (!(options.stubborn ?? []).includes(pid)) running = running.filter((p) => p.pid !== pid);
      },
      self: [41, 40],
    };
    return { table, killed };
  }

  // The command folder beside `share` is the daily install's, which only Windows paths make.
  const onWindows = test.runIf(process.platform === "win32");

  onWindows(
    "the plan names each command that still runs once, with what started it; not the window, the service or itself",
    async () => {
      const { table, killed } = stand({});
      expect(await runningElsewhere({ root } as Layout, table)).toEqual([
        "TTASKS.EXE (process 30, started by pwsh.exe)",
        "ttasks.exe (process 50, started by claude.exe)",
      ]);
      expect(killed).toEqual([]);
    },
  );

  onWindows(
    "it ends a command at once, also one started meanwhile, gives the window time to close itself, and leaves every look-alike running",
    async () => {
      const { table, killed } = stand({
        endsSoon: [10, 11, 20],
        stubborn: [70],
        later: [
          { pid: 52, ppid: 3, path: `${bin}\\ttasks.exe` },
          { pid: 70, ppid: 2, path: node },
        ],
      });
      const began = Date.now();
      const { ended, left } = await endRunning({ root } as Layout, 1_000, table);
      // One that cannot be ended (an elevated one) runs on: its files go once it ended.
      expect(left).toEqual([70]);
      // What it ended, each command once.
      expect(ended).toEqual([
        "TTASKS.EXE (process 30, started by pwsh.exe)",
        "ttasks.exe (process 50, started by claude.exe)",
        "ttasks.exe (process 52, started by claude.exe)",
        "ttasks-app.exe (process 21, started by ttasks-app.exe)",
      ]);
      const pids = new Set(killed.map((k) => k.pid));
      expect([...pids].sort((a, b) => a - b)).toEqual([21, 30, 31, 50, 51, 52, 70]);
      for (const spared of [...lookAlikes, 40, 41, 10, 11, 20])
        expect(pids.has(spared)).toBe(false);
      // The window's last process is ended only after its time to close, a command at once.
      const first = (pid: number) => killed.find((k) => k.pid === pid)?.at ?? 0;
      expect(first(21) - began).toBeGreaterThanOrEqual(1_000);
      expect(first(30)).toBeLessThan(first(21));
    },
    20_000,
  );

  test("a process list that never answers holds the uninstall no longer than its own deadline: it ends with what the last list read", async () => {
    // The first list shows a program that cannot be ended; every later one hangs.
    let lists = 0;
    const killed: number[] = [];
    const table: ProcessTable = {
      list: () => {
        lists += 1;
        return lists === 1
          ? Promise.resolve([{ pid: 70, ppid: 2, path: node }])
          : new Promise<never>(() => undefined);
      },
      kill: (pid) => {
        killed.push(pid);
      },
      self: [41, 40],
    };
    const { ended, left, running } = await endRunning({ root } as Layout, 0, table);
    expect(killed).toEqual([70]);
    expect(ended).toEqual([]);
    expect(left).toEqual([70]);
    expect(running).toEqual(["node.exe (process 70)"]);
  }, 20_000);

  test("a process list that hangs is asked again: a program the next list shows is still ended", async () => {
    let lists = 0;
    let running = [{ pid: 70, ppid: 2, path: node }];
    const table: ProcessTable = {
      list: () => {
        lists += 1;
        return lists === 1
          ? new Promise<never>(() => undefined)
          : Promise.resolve(running.map((p) => ({ ...p })));
      },
      kill: (pid) => {
        running = running.filter((p) => p.pid !== pid);
      },
      self: [41, 40],
    };
    const { ended, left } = await endRunning({ root } as Layout, 0, table, 1_000);
    expect(ended).toEqual(["node.exe (process 70)"]);
    expect(left).toEqual([]);
  }, 20_000);

  onWindows("the process list holds this process, its parent and its executable", async () => {
    const all = await processList(runProcess);
    const me = all.find((p) => p.pid === process.pid);
    expect(me?.ppid).toBe(process.ppid);
    expect(me?.path.toLowerCase()).toBe(process.execPath.toLowerCase());
  });
});

describe("[A2.install.uninstall-aside] what the Windows uninstall moved aside", () => {
  test.runIf(process.platform === "win32")(
    "a program that asks for its own files' removal and ends: they go, then the folders that emptied, and a folder that holds something stays",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "ttasks-aside-"));
      folders.push(root);
      const state = join(root, "state");
      const holding = join(state, "tmp", "ttasks-uninstall-0a1b2c");
      const spaces = join(root, "spaces");
      mkdirSync(holding, { recursive: true });
      mkdirSync(spaces);
      writeFileSync(join(spaces, "space.db"), "a person's work");
      // As the uninstall's own runtime: it runs from the holding folder, so nothing can remove
      // that file before it ended.
      const node = join(holding, "1-node.exe");
      copyFileSync(process.execPath, node);
      const source = new URL("../src/install/windows-entries.ts", import.meta.url).href;
      const asked = spawnSync(
        node,
        [
          "--input-type=module",
          "-e",
          `import { removeWhenEnded } from ${JSON.stringify(source)}; removeWhenEnded(process.env.ASIDE_HOLDING, [process.pid], JSON.parse(process.env.ASIDE_EMPTIED));`,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            ASIDE_HOLDING: holding,
            // The folder that stays is looked at before the last that goes.
            ASIDE_EMPTIED: JSON.stringify([join(state, "tmp"), spaces, state]),
          },
        },
      );
      expect(asked.status, asked.stderr).toBe(0);
      await expect.poll(() => existsSync(state), { timeout: 60_000, interval: 250 }).toBe(false);
      expect(readFileSync(join(spaces, "space.db"), "utf8")).toBe("a person's work");
    },
    90_000,
  );
});
