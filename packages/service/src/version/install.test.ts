// The switch of `ttasks install --finish` on fixture version
// folders in temporary install roots: it belongs to a separate install the launcher named, takes
// update.lock, points current at the version, puts the stable command in place and writes
// install.json with what the installer created. Refusals change nothing.
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PRODUCT_ID } from "@ttasks/brand";
import { canonicalStatePath, installId, type HostFacts } from "../hub/paths.ts";
import { writeVersionManifest } from "./folder.ts";
import { MemoryRegistry } from "../../test/install-fakes.ts";
import { regText } from "../install/registry.ts";
import {
  shortcutPath,
  WINDOWS_CREATED,
  type WindowsEntryOptions,
} from "../install/windows-entries.ts";
import { finishInstall, InstallError, installTarget, type InstallRecord } from "./install.ts";
import { noteWorking, noteWorkingUntilDone } from "./repair.ts";
import { rollbackUpdate } from "./update.ts";

const windows = process.platform === "win32";
const RACER = fileURLToPath(new URL("../../test/lock-racer.ts", import.meta.url));

let work: string;
beforeAll(() => {
  work = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-finish-")));
});
afterAll(() => {
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

let count = 0;
/** A root with home.marker and one fixture version folder in it (no runtime: nothing runs it). */
function install(version = "0.1.0", launcher = "launcher one"): { root: string; folder: string } {
  count += 1;
  const root = join(work, `root-${String(count)}`);
  const folder = addVersion(root, version, launcher);
  writeFileSync(join(root, "home.marker"), "");
  return { root, folder };
}

/** A fixture version folder. With `program`, its ttasks.exe is a copy of that real program. */
function addVersion(
  root: string,
  version: string,
  launcher = "launcher one",
  program?: string,
  app = false,
): string {
  const folder = join(root, "versions", version);
  mkdirSync(join(folder, "bin"), { recursive: true });
  mkdirSync(join(folder, "lib"), { recursive: true });
  if (windows) {
    if (program === undefined) {
      writeFileSync(join(folder, "bin", `${PRODUCT_ID}.exe`), `${launcher} console`);
    } else {
      copyFileSync(program, join(folder, "bin", `${PRODUCT_ID}.exe`));
    }
    writeFileSync(join(folder, "bin", `${PRODUCT_ID}w.exe`), `${launcher} gui`);
  } else {
    writeFileSync(join(folder, "bin", PRODUCT_ID), "#!/bin/sh\n");
  }
  writeFileSync(join(folder, "lib", `${PRODUCT_ID}.mjs`), "// fixture entry\n");
  if (app) {
    // A build with the window: the per-user Windows install then writes its entries.
    mkdirSync(join(folder, "app"));
    writeFileSync(join(folder, "app", `${PRODUCT_ID}-app.exe`), "window");
  }
  writeVersionManifest(folder, {
    version,
    build: "fixture0finish",
    platform: windows ? "win-x64" : "linux-x64",
    node: process.versions.node,
    sqlite: process.versions.sqlite ?? "",
    protocol: { min: 1, max: 1 },
  });
  return folder;
}

const facts = (home: string | undefined): HostFacts => ({
  platform: process.platform,
  env: home === undefined ? {} : { TTASKS_HOME: home },
  accountHome: work,
  uid: process.getuid?.(),
});

const record = (root: string): InstallRecord =>
  JSON.parse(readFileSync(join(root, "state", "install.json"), "utf8")) as InstallRecord;

const currentOf = (root: string): string =>
  windows ? readFileSync(join(root, "current"), "utf8") : readlinkSync(join(root, "current"));

const refusal = async (promise: Promise<unknown>): Promise<InstallError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof InstallError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
};

describe("[A2.3.12.6.install.finish] ttasks install --finish switches current only for its own separate install", () => {
  test("a fresh install: update.lock, current, the stable command and install.json with what was created", async () => {
    const { root, folder } = install();
    const done = await finishInstall({
      versionFolder: folder,
      facts: facts(root),
      created: [".", "versions", "versions/0.1.0", "home.marker"],
    });
    expect(currentOf(root)).toBe(windows ? "0.1.0" : "versions/0.1.0");
    if (windows) {
      for (const exe of [`${PRODUCT_ID}.exe`, `${PRODUCT_ID}w.exe`]) {
        expect(readFileSync(join(root, "bin", exe))).toEqual(
          readFileSync(join(folder, "bin", exe)),
        );
      }
    } else {
      expect(readlinkSync(join(root, "bin", PRODUCT_ID))).toBe(`../current/bin/${PRODUCT_ID}`);
      expect(statSync(join(root, "state")).mode & 0o777).toBe(0o700);
      expect(statSync(join(root, "state", "install.json")).mode & 0o777).toBe(0o600);
    }
    const state = realpathSync.native(join(root, "state"));
    const id = installId(canonicalStatePath(state, process.platform));
    expect(done).toMatchObject({
      root,
      version: "0.1.0",
      build: "fixture0finish",
      installId: id,
      first: true,
    });
    expect(record(root)).toEqual({
      format: 1,
      method: "script",
      channel: "local",
      root,
      install_id: id,
      versions: ["0.1.0"],
      created: [
        ".",
        "bin",
        ...(windows ? [`bin/${PRODUCT_ID}.exe`, `bin/${PRODUCT_ID}w.exe`] : [`bin/${PRODUCT_ID}`]),
        "current",
        "home.marker",
        "state",
        "versions",
        "versions/0.1.0",
      ].sort(),
    });
  });

  test("a second version becomes current; what the first install created stays on record; changed launchers are swapped aside", async () => {
    const { root, folder } = install();
    await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
    const next = addVersion(root, "0.2.0", "launcher two");
    const update = await finishInstall({
      versionFolder: next,
      facts: facts(root),
      created: ["versions/0.2.0"],
    });
    expect(update.first).toBe(false);
    expect(currentOf(root)).toBe(windows ? "0.2.0" : "versions/0.2.0");
    const second = record(root);
    // Recorded as a switch, so doctor names it as an update names its own.
    expect(second.last_update).toMatchObject({
      kind: "install",
      outcome: "completed",
      from: "0.1.0",
      to: "0.2.0",
    });
    expect(second.versions).toEqual(["0.1.0", "0.2.0"]);
    expect(second.created).toContain(".");
    expect(second.created).toContain("versions/0.2.0");
    if (windows) {
      // The running launcher may not be replaced in place: the old one is renamed aside.
      expect(readFileSync(join(root, "bin", `${PRODUCT_ID}.exe`), "utf8")).toBe(
        "launcher two console",
      );
      expect(readFileSync(join(root, "bin", `${PRODUCT_ID}.exe.old-1`), "utf8")).toBe(
        "launcher one console",
      );
    }
    // The same version again (a repair) changes nothing it need not change.
    expect((await finishInstall({ versionFolder: next, facts: facts(root) })).first).toBe(false);
    expect(currentOf(root)).toBe(windows ? "0.2.0" : "versions/0.2.0");
    if (windows) expect(existsSync(join(root, "bin", `${PRODUCT_ID}.exe.old-2`))).toBe(false);
  });

  test("it runs only for the install its launcher named: a separate install with home.marker, or the account's daily one, the version in its own folder", () => {
    const { root, folder } = install();
    expect(() => installTarget(folder, facts(undefined))).toThrow(
      /holds home.marker, but TTASKS_HOME is not set/,
    );
    expect(() => installTarget(folder, facts(join(work, "elsewhere")))).toThrow(
      /not this version's install root/,
    );
    rmSync(join(root, "home.marker"));
    expect(() => installTarget(folder, facts(root))).toThrow(/holds no home.marker/);
    // Without TTASKS_HOME and the marker, only the account's own ~/.local/share/ttasks is one.
    expect(() => installTarget(folder, facts(undefined))).toThrow(
      /where this account's install goes/,
    );
    const daily = join(work, ".local", "share", PRODUCT_ID, "versions", "0.1.0");
    mkdirSync(daily, { recursive: true });
    writeFileSync(join(daily, "manifest.json"), readFileSync(join(folder, "manifest.json")));
    expect(installTarget(daily, facts(undefined)).root).toBe(
      join(work, ".local", "share", PRODUCT_ID),
    );
    writeFileSync(join(root, "home.marker"), "");
    const misnamed = join(root, "versions", "0.9.9");
    mkdirSync(misnamed);
    writeFileSync(join(misnamed, "manifest.json"), readFileSync(join(folder, "manifest.json")));
    expect(() => installTarget(misnamed, facts(root))).toThrow(/name is not its version/);
    expect(() => installTarget(join(root, "loose"), facts(root))).toThrow(
      /not in a versions folder/,
    );
    expect(installTarget(folder, facts(root)).version).toBe("0.1.0");
  });

  test("a current or a stable command that is not an install's, or a --created it cannot have made, stops before current, the stable command or install.json change", async () => {
    const { root, folder } = install();
    expect(
      (
        await refusal(
          finishInstall({ versionFolder: folder, facts: facts(root), created: ["state"] }),
        )
      ).exitCode,
    ).toBe(2);
    mkdirSync(join(root, "current"));
    const odd = await refusal(finishInstall({ versionFolder: folder, facts: facts(root) }));
    expect(odd.exitCode).toBe(4);
    expect(lstatSync(join(root, "current")).isDirectory()).toBe(true);
    expect(existsSync(join(root, "bin"))).toBe(false);
    expect(existsSync(join(root, "state", "install.json"))).toBe(false);
    rmSync(join(root, "current"), { recursive: true });
    mkdirSync(join(root, "bin"));
    if (windows) mkdirSync(join(root, "bin", `${PRODUCT_ID}.exe`));
    else writeFileSync(join(root, "bin", PRODUCT_ID), "someone else's\n");
    const stable = await refusal(finishInstall({ versionFolder: folder, facts: facts(root) }));
    expect(stable.message).toMatch(/not what an install writes/);
    expect(existsSync(join(root, "current"))).toBe(false);
  });

  test("a failure after current switched puts current and the stable command back as they were", async () => {
    // The install receipt cannot be written (its name is taken by a folder): that happens after
    // current and the stable command changed, so both must go back.
    const { root, folder } = install();
    await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
    const stable = join(root, "bin", windows ? `${PRODUCT_ID}.exe` : PRODUCT_ID);
    const stableBefore = windows ? readFileSync(stable, "utf8") : readlinkSync(stable);
    const receipt = join(root, "state", "install.json");
    const recordBefore = readFileSync(receipt, "utf8");
    rmSync(receipt);
    mkdirSync(join(receipt, "taken"), { recursive: true });
    const next = addVersion(root, "0.2.0", "launcher two");
    const failed = await refusal(finishInstall({ versionFolder: next, facts: facts(root) }));
    expect(failed.message).toMatch(/current and the stable command were put back as they were/);
    expect(currentOf(root)).toBe(windows ? "0.1.0" : "versions/0.1.0");
    expect(windows ? readFileSync(stable, "utf8") : readlinkSync(stable)).toBe(stableBefore);
    if (windows) {
      expect(readFileSync(join(root, "bin", `${PRODUCT_ID}w.exe`), "utf8")).toBe(
        "launcher one gui",
      );
    }
    // Nothing of the failed switch is left in bin: no aside copy, no temporary file.
    expect(readdirSync(join(root, "bin")).sort(), "bin holds only the stable command").toEqual(
      windows ? [`${PRODUCT_ID}.exe`, `${PRODUCT_ID}w.exe`] : [PRODUCT_ID],
    );
    expect(readdirSync(root).filter((name) => name.startsWith("."))).toEqual([]);
    rmSync(receipt, { recursive: true });
    writeFileSync(receipt, recordBefore);

    // A first install that fails there leaves no current and no stable command.
    const fresh = install();
    // The state folder 0700, as the product makes it, whatever the umask.
    mkdirSync(join(fresh.root, "state", "install.json", "taken"), { recursive: true, mode: 0o700 });
    const first = await refusal(
      finishInstall({ versionFolder: fresh.folder, facts: facts(fresh.root) }),
    );
    expect(first.message).toMatch(/were put back as they were/);
    expect(existsSync(join(fresh.root, "current"))).toBe(false);
    expect(existsSync(join(fresh.root, "bin"))).toBe(false);
  });

  test.runIf(windows)(
    "a new launcher that a client started before the failure goes aside, and the old one comes back",
    async () => {
      const { root, folder } = install();
      await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
      // The new version's ttasks.exe is a real program, so it can run from bin, where Windows
      // lets it be renamed but not deleted.
      const next = addVersion(root, "0.2.0", "launcher two", process.execPath);
      rmSync(join(root, "state", "install.json"));
      mkdirSync(join(root, "state", "install.json", "taken"), { recursive: true, mode: 0o700 });
      const stable = join(root, "bin", `${PRODUCT_ID}.exe`);
      let client: ReturnType<typeof spawn> | undefined;
      try {
        const failed = await refusal(
          finishInstall({
            versionFolder: next,
            facts: facts(root),
            afterSwitch: async () => {
              client = spawn(stable, ["-e", "setTimeout(() => {}, 60000)"], {
                stdio: "ignore",
                windowsHide: true,
              });
              await once(client, "spawn");
            },
          }),
        );
        expect(failed.message).toMatch(/current and the stable command were put back as they were/);
        expect(currentOf(root)).toBe("0.1.0");
        expect(readFileSync(stable, "utf8")).toBe("launcher one console");
        // The running new launcher went aside, beside the old one's own aside name while that
        // was in use; nothing else is left.
        expect(readdirSync(join(root, "bin")).sort()).toEqual([
          `${PRODUCT_ID}.exe`,
          `${PRODUCT_ID}.exe.old-2`,
          `${PRODUCT_ID}w.exe`,
        ]);
      } finally {
        if (client !== undefined) {
          client.kill();
          await once(client, "exit");
        }
      }
    },
    60_000,
  );

  test.runIf(windows)(
    "a launcher that a sibling repair puts back during the finish is this install's: recorded as created, and undone with current first, so no repair brings it back",
    async () => {
      const launchers = [`${PRODUCT_ID}.exe`, `${PRODUCT_ID}w.exe`];
      /**
       * What a stable launcher started at this moment does first (launcher.c repair_sibling) while
       * an update's journal is there, as a stuck update's journal is through the finish: a missing
       * sibling is put back from the version current names. Its own tests are in
       * packages/launcher-win/test/sibling.test.ts.
       */
      const siblingRepair = (root: string) => () => {
        if (!existsSync(join(root, "current"))) return;
        const version = readFileSync(join(root, "current"), "utf8");
        const present = launchers.filter((name) => existsSync(join(root, "bin", name)));
        if (present.length !== 1) return;
        for (const name of launchers.filter((n) => !present.includes(n))) {
          copyFileSync(join(root, "versions", version, "bin", name), join(root, "bin", name));
        }
      };

      // A fresh install: ttasksw.exe appears from the repair while ttasks.exe is in place.
      const fresh = install();
      await finishInstall({
        versionFolder: fresh.folder,
        facts: facts(fresh.root),
        created: ["."],
        afterStep: siblingRepair(fresh.root),
      });
      expect(record(fresh.root).created).toEqual(
        expect.arrayContaining(launchers.map((name) => `bin/${name}`)),
      );

      // One that fails after the switch leaves nothing: no launcher, no bin, no current, also
      // with a launcher started after every step of the undo.
      const failing = install();
      mkdirSync(join(failing.root, "state", "install.json", "taken"), {
        recursive: true,
        mode: 0o700,
      });
      const failed = await refusal(
        finishInstall({
          versionFolder: failing.folder,
          facts: facts(failing.root),
          afterStep: siblingRepair(failing.root),
        }),
      );
      expect(failed.message).toMatch(/current and the stable command were put back as they were/);
      expect(existsSync(join(failing.root, "current"))).toBe(false);
      expect(existsSync(join(failing.root, "bin"))).toBe(false);

      // One whose check of the launcher that appeared fails (its source cannot be read): that
      // launcher is undone too.
      const broken = install();
      let steps = 0;
      const unread = await refusal(
        finishInstall({
          versionFolder: broken.folder,
          facts: facts(broken.root),
          afterStep: () => {
            steps += 1;
            if (steps !== 1) return;
            siblingRepair(broken.root)();
            rmSync(join(broken.folder, "bin", launchers[1] ?? ""));
          },
        }),
      );
      expect(unread.message).toMatch(/current and the stable command were put back as they were/);
      expect(existsSync(join(broken.root, "current"))).toBe(false);
      expect(existsSync(join(broken.root, "bin"))).toBe(false);

      // A second version that fails: the first one's launchers and current come back.
      const { root, folder } = install();
      await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
      rmSync(join(root, "state", "install.json"));
      mkdirSync(join(root, "state", "install.json", "taken"), { recursive: true, mode: 0o700 });
      const next = addVersion(root, "0.2.0", "launcher two");
      await refusal(
        finishInstall({ versionFolder: next, facts: facts(root), afterStep: siblingRepair(root) }),
      );
      expect(currentOf(root)).toBe("0.1.0");
      expect(readdirSync(join(root, "bin")).sort()).toEqual(launchers);
      expect(readFileSync(join(root, "bin", launchers[0] ?? ""), "utf8")).toBe(
        "launcher one console",
      );
      expect(readFileSync(join(root, "bin", launchers[1] ?? ""), "utf8")).toBe("launcher one gui");
    },
  );

  test("while another install or update holds update.lock, it stops with nothing changed", async () => {
    const { root, folder } = install();
    mkdirSync(join(root, "state"), { recursive: true, mode: 0o700 });
    const racer = fork(RACER, [], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    try {
      const won = await new Promise<{ won: boolean }>((resolve) => {
        racer.once("message", (message: { won: boolean }) => {
          resolve(message);
        });
        racer.send({ go: Date.now(), path: join(root, "state", "update.lock") });
      });
      expect(won.won).toBe(true);
      const busy = await refusal(finishInstall({ versionFolder: folder, facts: facts(root) }));
      expect(busy.exitCode).toBe(4);
      expect(busy.message).toMatch(/Another install or update/);
      expect(existsSync(join(root, "current"))).toBe(false);
    } finally {
      racer.send({ exit: true });
      await new Promise((resolve) => racer.once("exit", resolve));
    }
    await finishInstall({ versionFolder: folder, facts: facts(root) });
    expect(currentOf(root)).toBe(windows ? "0.1.0" : "versions/0.1.0");
  });
});

const CUT = fileURLToPath(new URL("../../test/finish-cut.ts", import.meta.url));

/** Runs the switch in a child that ends at `cut`, as a closed terminal ends an install there. */
async function cutFinish(root: string, versionFolder: string, cut: "switch" | number) {
  const child = fork(CUT, [], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
  const code = await new Promise<number | null>((resolve) => {
    child.once("exit", resolve);
    child.send({ versionFolder, facts: facts(root), cut });
  });
  expect(code, "the child ended at its cut").toBe(9);
}

describe("[A2.install.windows-entries] a per-user Windows install that fails puts back only what it changed", () => {
  /** A daily install's places in a folder of the test's own, with the entries' stand-ins. */
  function daily() {
    const home = mkdtempSync(join(work, "daily-"));
    const startMenu = join(home, "Start Menu");
    mkdirSync(startMenu);
    const registry = new MemoryRegistry();
    let failShortcut = false;
    const windowsEntries: Omit<WindowsEntryOptions, "bin" | "root" | "env"> = {
      places: {
        startMenu,
        environmentKey: String.raw`HKCU\Software\ttasks-test\Environment`,
        appsKey: String.raw`HKCU\Software\ttasks-test\Uninstall\ttasks`,
      },
      registry,
      run: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
      writeShortcut: (shortcut) => {
        if (failShortcut) return Promise.reject(new Error("the shortcut was not written (exit 1)"));
        writeFileSync(shortcut.path, `lnk to ${shortcut.target}`);
        return Promise.resolve();
      },
    };
    const hostFacts: HostFacts = {
      platform: "win32",
      env: {},
      accountHome: home,
      uid: undefined,
    };
    const root = join(home, ".local", "share", PRODUCT_ID);
    const pathOf = () => {
      const value = registry.keys
        .get(windowsEntries.places.environmentKey.toLowerCase())
        ?.get("path");
      return value === undefined ? undefined : regText(value);
    };
    return {
      home,
      root,
      bin: join(home, ".local", "bin"),
      registry,
      windowsEntries,
      hostFacts,
      pathOf,
      shortcut: shortcutPath(windowsEntries.places),
      failShortcutWrites: () => {
        failShortcut = true;
      },
      finish: (versionFolder: string) =>
        finishInstall({ versionFolder, facts: hostFacts, windows: windowsEntries }),
    };
  }

  test.runIf(windows)(
    "a reinstall that fails at its first entry leaves the working install's shortcut, PATH entry and Apps entry",
    async () => {
      const d = daily();
      const first = await d.finish(addVersion(d.root, "0.1.0", "launcher one", undefined, true));
      expect(first.record.created).toEqual(expect.arrayContaining(Object.values(WINDOWS_CREATED)));
      const working = readFileSync(d.shortcut, "utf8");
      d.failShortcutWrites();
      const failed = await refusal(
        d.finish(addVersion(d.root, "0.2.0", "launcher two", undefined, true)),
      );
      expect(failed.message).toMatch(/could not be written/);
      expect(readFileSync(d.shortcut, "utf8")).toBe(working);
      expect(d.pathOf()).toBe(d.bin);
      expect(d.registry.has(d.windowsEntries.places.appsKey)).toBe(true);
      expect(currentOf(d.root)).toBe("0.1.0");
    },
  );

  test.runIf(windows)(
    "a first install whose receipt cannot be written takes its new entries back",
    async () => {
      const d = daily();
      const folder = addVersion(d.root, "0.1.0", "launcher one", undefined, true);
      // The receipt's name is taken by a folder, so it fails after the entries were written.
      const state = installTarget(folder, d.hostFacts).layout.state;
      mkdirSync(join(state, "install.json", "taken"), { recursive: true });
      const failed = await refusal(d.finish(folder));
      expect(failed.message).toMatch(/were put back as they were/);
      expect(existsSync(d.shortcut)).toBe(false);
      expect(d.pathOf()).toBeUndefined();
      expect(d.registry.has(d.windowsEntries.places.appsKey)).toBe(false);
    },
  );
});

describe("[A2.3.12.6.update.way-back] an install cut off and run again keeps the way back", () => {
  // Windows: also after the first of its two launchers.
  const cuts: ("switch" | number)[] = windows ? [1, "switch"] : ["switch"];

  test.each(cuts)(
    "cut off at %s, then run again twice, the version before it stays the one --rollback goes back to",
    async (cut) => {
      const { root, folder } = install();
      await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
      const next = addVersion(root, "0.2.0", "launcher two");
      await cutFinish(root, next, cut);
      expect(currentOf(root)).toBe(windows ? "0.2.0" : "versions/0.2.0");
      for (const run of [1, 2]) {
        await finishInstall({ versionFolder: next, facts: facts(root) });
        expect(record(root).previous, `run ${String(run)}`).toBe("0.1.0");
      }
      expect(record(root).versions).toEqual(["0.1.0", "0.2.0"]);
      const back = await rollbackUpdate({
        facts: facts(root),
        keys: [],
        selfTest: () => Promise.resolve({ ok: true, failed: [] }),
      });
      expect(back).toMatchObject({ outcome: "updated", from: "0.2.0", to: "0.1.0" });
      expect(currentOf(root)).toBe(windows ? "0.1.0" : "versions/0.1.0");
    },
  );

  test("the version a service was seen working on stays the way back through an install cut off and another installed over it", async () => {
    const { root, folder } = install();
    await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
    // A's service, once ready, notes that A works.
    const state = join(root, "state");
    expect(await noteWorking({ root, state, platform: process.platform, version: "0.1.0" })).toBe(
      true,
    );
    // B's finish is cut off after its first launcher, or its switch; B never runs.
    const b = addVersion(root, "0.2.0", "launcher two");
    await cutFinish(root, b, windows ? 1 : "switch");
    // C is installed over it: the repair finishes B, then C switches.
    const c = addVersion(root, "0.3.0", "launcher three");
    await finishInstall({ versionFolder: c, facts: facts(root) });
    expect(currentOf(root)).toBe(windows ? "0.3.0" : "versions/0.3.0");
    expect(record(root).previous).toBe("0.1.0");
    const back = await rollbackUpdate({
      facts: facts(root),
      keys: [],
      selfTest: () => Promise.resolve({ ok: true, failed: [] }),
    });
    expect(back).toMatchObject({ outcome: "updated", from: "0.3.0", to: "0.1.0" });
    // And an install that found the service running notes that version too.
    const d = addVersion(root, "0.4.0", "launcher four");
    await finishInstall({ versionFolder: d, facts: facts(root), seen: "0.1.0" });
    expect(record(root).seen_working).toEqual(["0.1.0"]);
    expect(record(root).previous).toBe("0.1.0");
  });

  test("a note of a version seen working that could not be written is written at a later check", async () => {
    const { root, folder } = install();
    await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
    const b = addVersion(root, "0.2.0", "launcher two");
    await finishInstall({ versionFolder: b, facts: facts(root) });
    const state = join(root, "state");
    const receipt = join(state, "install.json");
    const failures: unknown[] = [];
    const note = noteWorkingUntilDone(
      { root, state, platform: process.platform, version: "0.2.0" },
      (error) => failures.push(error),
    );
    // B's service is ready while the receipt cannot be written.
    chmodSync(receipt, 0o444);
    if (!windows) chmodSync(state, 0o500);
    try {
      await note();
      await note();
    } finally {
      if (!windows) chmodSync(state, 0o700);
      chmodSync(receipt, 0o600);
    }
    expect(failures, "told of the first failure only").toHaveLength(1);
    expect(record(root).seen_working ?? []).not.toContain("0.2.0");
    // The next check, with the receipt writable again.
    await note();
    expect(record(root).seen_working).toContain("0.2.0");
    // So C installed over B keeps B, which worked, as the way back.
    const c = addVersion(root, "0.3.0", "launcher three");
    await finishInstall({ versionFolder: c, facts: facts(root) });
    expect(record(root).previous).toBe("0.2.0");
  });
});

describe("[A2.3.12.6.update.repair] an install's journal is finished by the next install", () => {
  test("an install cut off after its switch leaves its journal, and the next install finishes it and removes it", async () => {
    const { root, folder } = install();
    await finishInstall({ versionFolder: folder, facts: facts(root), created: ["."] });
    const b = addVersion(root, "0.2.0", "launcher two");
    await cutFinish(root, b, windows ? 1 : "switch");
    expect(existsSync(join(root, "state", "update.json"))).toBe(true);
    await finishInstall({ versionFolder: b, facts: facts(root) });
    expect(currentOf(root)).toBe(windows ? "0.2.0" : "versions/0.2.0");
    expect(record(root).previous).toBe("0.1.0");
    expect(readdirSync(join(root, "state")).filter((name) => name.endsWith(".json"))).toEqual([
      "install.json",
    ]);
  });
});
