// `ttasks uninstall` on a separate install in a folder of the test's own (TTASKS_HOME): it names
// everything first, asks, takes the agent apps' entries back before anything else, then the window
// and the service, then the program's files; the data and what the install did not place stay. The
// agent apps, the window, the OS's service and on Windows the running programs and the Start
// menu, PATH and Apps entries are recorded stand-ins. A version folder with a file the install did
// not place stays, and so does all of it. On macOS it says so in one sentence and removes nothing.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { PRODUCT_ID } from "@ttasks/brand";
import { serviceEntry } from "@ttasks/service/install";
import {
  captureIO,
  fakeContext,
  MemoryRegistry,
  NOT_ELEVATED,
} from "@ttasks/service/test/install-fakes";
import { packageIdentity } from "../../service/src/hub/identity.ts";
import { writeVersionManifest } from "../../service/src/version/folder.ts";
import { currentFor, writeCurrent, writeInstallRecord } from "../../service/src/version/switch.ts";
import { runMain } from "./cli-harness.ts";

const linux = process.platform === "linux";
const work: string[] = [];
afterEach(() => {
  for (const dir of work.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A separate install as its installer leaves it, with a space of the person's and their notes. */
function separateInstall(): { root: string; versionFolder: string } {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-uninstall-cli-")));
  work.push(root);
  const versionFolder = join(root, "versions", "1.0.0");
  mkdirSync(join(versionFolder, "bin"), { recursive: true });
  writeFileSync(join(versionFolder, "bin", PRODUCT_ID), "launcher");
  writeVersionManifest(versionFolder, {
    version: "1.0.0",
    build: "fixture",
    platform: "linux-x64",
    node: "26.13.1",
    sqlite: "3.54.1",
    protocol: { min: 1, max: 1 },
  });
  writeFileSync(join(root, "home.marker"), "");
  mkdirSync(join(root, "bin"));
  symlinkSync("versions/1.0.0", join(root, "current"));
  symlinkSync(`../current/bin/${PRODUCT_ID}`, join(root, "bin", PRODUCT_ID));
  mkdirSync(join(root, "state"));
  writeInstallRecord(join(root, "state"), root, "linux", {
    installed: "1.0.0",
    created: [
      ".",
      "bin",
      `bin/${PRODUCT_ID}`,
      "current",
      "home.marker",
      "versions",
      "versions/1.0.0",
    ],
  });
  mkdirSync(join(root, "spaces", "mine"), { recursive: true });
  writeFileSync(join(root, "spaces", "mine", "space.db"), "tasks");
  writeFileSync(join(root, "notes.txt"), "mine");
  return { root, versionFolder };
}

function steps(agents = 0, blocking: string[] = []) {
  const calls: string[] = [];
  const created: ReadonlySet<string>[] = [];
  return {
    calls,
    created,
    uninstallSteps: {
      blocking: () => {
        calls.push("blocking");
        return Promise.resolve(blocking);
      },
      running: () => {
        calls.push("running");
        return Promise.resolve([]);
      },
      windowsEntries: (added: ReadonlySet<string>) => {
        calls.push("entries");
        created.push(added);
        // As the real step: only what the install record says this install added.
        const removed = [...added].filter((entry) => entry.startsWith("windows:"));
        return Promise.resolve({ removed, kept: [] });
      },
      agents: () => {
        calls.push("agents");
        return Promise.resolve(agents);
      },
      closeWindow: () => {
        calls.push("window");
        return Promise.resolve();
      },
      service: () => {
        calls.push("service");
        return Promise.resolve(0);
      },
    },
  };
}

const installHere = () => (process.platform === "win32" ? windowsInstall() : separateInstall());

describe("[A2.cli.uninstall] ttasks uninstall", () => {
  test.runIf(linux)(
    "it names what goes and what stays before anything, and with no yes changes nothing",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps();
      const ran = await runMain(["uninstall"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code).toBe(0);
      expect(ran.stdout).toContain("This removes TTasks's program from this account:");
      expect(ran.stdout).toContain(`  - ${join(root, "versions", "1.0.0")}\n`);
      expect(ran.stdout).toContain(`  - ${join(root, "current")}\n`);
      expect(ran.stdout).toContain(`It keeps your data in ${root}`);
      expect(ran.stdout).toContain("Nothing was changed.");
      expect(s.calls).toEqual([]);
      expect(existsSync(join(root, "versions", "1.0.0"))).toBe(true);
    },
  );

  test.runIf(linux)(
    "--yes: the agent apps, the window, the service, then the files; the person's stay",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps();
      const ran = await runMain(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(s.calls).toEqual(["agents", "window", "service"]);
      expect(ran.stdout.indexOf("This removes")).toBeLessThan(ran.stdout.indexOf("Removed "));
      for (const gone of [
        "versions",
        "current",
        "home.marker",
        "bin",
        join("state", "install.json"),
      ]) {
        expect(existsSync(join(root, gone)), gone).toBe(false);
      }
      expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("mine");
      expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
      expect(ran.stdout).toContain(`Kept ${root}: it holds files the install did not place.`);
      expect(ran.stdout).toContain("TTasks's program is uninstalled.");
    },
  );

  test.runIf(linux)(
    "when the agent apps' entries cannot be taken back, nothing else changes; a script is refused",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps(1);
      const ran = await runMain(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code).toBe(1);
      expect(s.calls).toEqual(["agents"]);
      expect(existsSync(join(root, "versions", "1.0.0"))).toBe(true);
      const script = await runMain(["uninstall", "--yes"], {
        home: root,
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(script.code).toBe(5);
      expect(existsSync(join(root, "versions", "1.0.0"))).toBe(true);
    },
  );

  test.runIf(linux && process.getuid?.() !== 0)(
    "a removal that fails names what is left to remove by hand and says the data is untouched",
    async () => {
      const { root, versionFolder } = separateInstall();
      chmodSync(join(root, "versions"), 0o500);
      try {
        const ran = await runMain(["uninstall", "--yes"], {
          home: root,
          tty: true,
          main: { versionFolder, uninstallSteps: steps().uninstallSteps },
        });
        expect(ran.code).toBe(1);
        expect(ran.stderr).toContain(`Left ${join(root, "versions", "1.0.0")}`);
        expect(ran.stderr).toContain(
          `TTasks's program is not fully uninstalled: remove the paths above by hand. Your data in ${root} is untouched.`,
        );
        expect(ran.stdout).not.toContain("is uninstalled.");
        expect(existsSync(join(root, "state", "install.json"))).toBe(true);
        expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
      } finally {
        chmodSync(join(root, "versions"), 0o700);
      }
    },
  );

  test.runIf(process.platform === "darwin")(
    "on macOS it says why in one sentence and removes nothing",
    async () => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-uninstall-cli-")));
      work.push(root);
      const s = steps();
      const ran = await runMain(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder: join(root, "versions", "1.0.0"), uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code).toBe(2);
      expect(ran.stderr.trim().split("\n")).toHaveLength(1);
      expect(ran.stderr).toMatch(/nothing of an installer's/);
      expect(s.calls).toEqual([]);
    },
  );

  test.runIf(process.platform === "win32")(
    "on Windows a process of the program it would not end itself stops it before anything changes; then it takes back the entries and removes only the program",
    async () => {
      const { root, versionFolder } = windowsInstall();
      const busy = steps(0, [String.raw`C:\Users\mira\.local\bin\ttasks.exe (process 4242)`]);
      const stopped = await runMain(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: busy.uninstallSteps },
      });
      expect(stopped.code).toBe(1);
      expect(stopped.stderr).toMatch(/Still running: .*ttasks\.exe \(process 4242\)/);
      expect(stopped.stderr).toMatch(/Nothing was changed/);
      expect(busy.calls).toEqual(["blocking"]);
      expect(existsSync(versionFolder)).toBe(true);

      const s = steps();
      const ran = await runMain(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code).toBe(0);
      // A separate install added no account entries, so it names none and takes back none.
      expect(ran.stdout).not.toMatch(/Start menu|Settings > Apps|your Path/);
      expect([...(s.created[0] ?? [])].filter((e) => e.startsWith("windows:"))).toEqual([]);
      expect(s.calls).toEqual(["blocking", "agents", "window", "service", "running", "entries"]);
      expect(existsSync(join(root, "versions"))).toBe(false);
      expect(existsSync(join(root, "bin", `${PRODUCT_ID}.exe`))).toBe(false);
      expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
      expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("mine");
    },
  );

  test.runIf(linux || process.platform === "win32")(
    "a file the person saved in a version folder keeps that folder, all of it, and the uninstall says which and why",
    async () => {
      const { root, versionFolder } = installHere();
      writeFileSync(join(versionFolder, "bin", "my-notes.txt"), "mine");
      const ran = await runMain(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(ran.stdout).toContain(`  - ${versionFolder}: not in manifest.json: bin/my-notes.txt`);
      expect(ran.stdout).not.toContain(`Removed ${versionFolder}\n`);
      expect(readFileSync(join(versionFolder, "bin", "my-notes.txt"), "utf8")).toBe("mine");
      expect(existsSync(join(versionFolder, "manifest.json"))).toBe(true);
      expect(existsSync(join(root, "current"))).toBe(false);
    },
  );

  test.runIf(linux || process.platform === "win32")(
    "from Settings > Apps it does not ask again, and its window stays on what it did until Enter",
    async () => {
      const { root, versionFolder } = installHere();
      const asked: string[] = [];
      const ran = await runMain(["uninstall", "--from-settings"], {
        home: root,
        tty: true,
        ask: (question) => {
          asked.push(question);
          return Promise.resolve(true);
        },
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(asked).toEqual(["\nPress Enter to close this window. "]);
      expect(ran.stdout).toContain("program is uninstalled.");
      expect(existsSync(join(root, "versions"))).toBe(false);
    },
  );

  test.runIf(linux || process.platform === "win32")(
    "from Settings > Apps it runs inside Windows' Settings package and goes through; inside another app's package the service refuses and the program stays",
    async () => {
      const settings = "windows.immersivecontrolpanel_10.0.8.1000_neutral_neutral_cw5n1h2txyewy";
      for (const [pkg, code] of [
        [settings, 0],
        ["OpenAI.Codex_1.0.0.0_x64__2p2nqsd0c76g0", 1],
      ] as const) {
        const { root, versionFolder } = installHere();
        // The service step as the real one runs it, against a stand-in registry and service, with
        // the identity the launcher passes from the package. Its entry was installed at a terminal.
        const registry = new MemoryRegistry();
        const before = registry.dump();
        const terminal = fakeContext({ platform: "win32", dir: join(root, "service"), registry });
        expect(
          await serviceEntry("install", { yes: true }, captureIO().io, () => terminal.ctx),
        ).toBe(0);
        const fake = fakeContext({
          platform: "win32",
          dir: join(root, "service"),
          registry,
          identity: { ...NOT_ELEVATED, package: packageIdentity({ TTASKS_PACKAGE: pkg }) },
        });
        const s = steps();
        const ran = await runMain(["uninstall", "--from-settings"], {
          home: root,
          tty: true,
          env: { TTASKS_PACKAGE: pkg },
          ask: () => Promise.resolve(true),
          main: {
            versionFolder,
            uninstallSteps: {
              ...s.uninstallSteps,
              service: () =>
                serviceEntry("uninstall", { yes: true }, captureIO().io, () => fake.ctx),
            },
          },
        });
        expect(ran.code, ran.stderr).toBe(code);
        if (code === 0) {
          expect(ran.stdout).toContain("program is uninstalled.");
          expect(registry.dump()).toEqual(before);
          expect(existsSync(join(root, "versions"))).toBe(false);
        } else {
          expect(ran.stderr).toContain("so the program stays");
          expect(registry.dump()).not.toEqual(before);
          expect(existsSync(join(root, "versions"))).toBe(true);
        }
      }
    },
  );
});

/** A separate Windows install: copies of the version's launchers in bin, current a file. */
function windowsInstall(): { root: string; versionFolder: string } {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-uninstall-cli-")));
  work.push(root);
  const versionFolder = join(root, "versions", "1.0.0");
  mkdirSync(join(versionFolder, "bin"), { recursive: true });
  mkdirSync(join(root, "bin"));
  for (const exe of [`${PRODUCT_ID}.exe`, `${PRODUCT_ID}w.exe`]) {
    writeFileSync(join(versionFolder, "bin", exe), `launcher ${exe}`);
    writeFileSync(join(root, "bin", exe), `launcher ${exe}`);
  }
  writeVersionManifest(versionFolder, {
    version: "1.0.0",
    build: "fixture",
    platform: "win-x64",
    node: "26.13.1",
    sqlite: "3.54.1",
    protocol: { min: 1, max: 1 },
  });
  writeFileSync(join(root, "home.marker"), "");
  writeCurrent(root, currentFor("1.0.0", "win32"), "win32");
  mkdirSync(join(root, "state"));
  writeInstallRecord(join(root, "state"), root, "win32", {
    installed: "1.0.0",
    created: [
      ".",
      "bin",
      `bin/${PRODUCT_ID}.exe`,
      `bin/${PRODUCT_ID}w.exe`,
      "current",
      "home.marker",
      "versions",
      "versions/1.0.0",
    ],
  });
  mkdirSync(join(root, "spaces", "mine"), { recursive: true });
  writeFileSync(join(root, "spaces", "mine", "space.db"), "tasks");
  writeFileSync(join(root, "notes.txt"), "mine");
  return { root, versionFolder };
}
