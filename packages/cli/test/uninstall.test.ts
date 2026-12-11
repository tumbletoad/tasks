// `ttasks uninstall` on a separate install in a folder of the test's own (TTASKS_HOME): it names
// everything first, asks, takes the agent apps' entries back before anything else, then the window
// and the service, then the program's files; the data and what the install did not place stay. The
// agent apps, the window, the OS's service and on Windows the running programs and the Start
// menu, PATH and Apps entries are recorded stand-ins. A version folder with a file the install did
// not place stays, and so does all of it.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { PRODUCT_ID } from "@ttasks/brand";
import { newId } from "@ttasks/storage";
import { serviceEntry } from "@ttasks/service/install";
import {
  captureIO,
  fakeContext,
  MemoryRegistry,
  NOT_ELEVATED,
} from "@ttasks/service/test/install-fakes";
import { packageIdentity } from "../../service/src/hub/identity.ts";
import { macAppPath, placeCopy } from "../../service/src/install/mac-app.ts";
import { PATH_LINE } from "../../service/src/install/zprofile.ts";
import { writeVersionManifest } from "../../service/src/version/folder.ts";
import { currentFor, writeCurrent, writeInstallRecord } from "../../service/src/version/switch.ts";
import type { WindowsEntry } from "@ttasks/service/version-uninstall";
import type { HomesRemoved } from "../src/setup-agents.ts";
import type { AgentsTaken } from "../src/uninstall-message.ts";
import { agentsTaken, macSteps } from "../src/uninstall.ts";
import { runMain } from "./cli-harness.ts";

const ANSI = new RegExp(String.raw`\u001b\[[0-9;]*m`, "g");

/**
 * `ttasks <argv>` read for its words: how they look, colour and wrap at 80 columns included, is
 * uninstall-message.test.ts. A person's terminal is its input, so it still asks.
 */
async function run(argv: Parameters<typeof runMain>[0], options: Parameters<typeof runMain>[1]) {
  const ran = await runMain(
    argv,
    options.tty === true
      ? { ...options, tty: { stdin: true, stdout: false, stderr: false } }
      : options,
  );
  return { ...ran, stdout: ran.stdout.replace(ANSI, ""), stderr: ran.stderr.replace(ANSI, "") };
}

/** A path as it stands in a regular expression. */
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const linux = process.platform === "linux";
/** Linux and macOS: their installs are alike (a link for current and the command). */
const posix = linux || process.platform === "darwin";
/** macOS asks for the daily install's app and PATH line first; a separate install has neither. */
const MAC_FACTS = process.platform === "darwin" ? ["mac-facts"] : [];
/** The recorded steps that change something: not the ones that only look. */
const changes = (calls: readonly string[]) =>
  calls.filter((c) => c !== "elsewhere" && c !== "mac-facts");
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

/** The steps that reach outside the install, recorded; `agents` as the take-back's outcome. */
function steps(
  agents: AgentsTaken = { removed: [], kept: [], failed: [] },
  elsewhere: string[] = [],
) {
  const calls: string[] = [];
  const created: ReadonlySet<string>[] = [];
  return {
    calls,
    created,
    uninstallSteps: {
      elsewhere: () => {
        calls.push("elsewhere");
        return Promise.resolve(elsewhere);
      },
      end: () => {
        calls.push("end");
        return Promise.resolve({ ended: elsewhere, left: [], running: [] });
      },
      windowsEntries: (added: ReadonlySet<string>) => {
        calls.push("entries");
        created.push(added);
        // As the real step: only what the install record says this install added.
        const removed = [...added].filter((entry): entry is WindowsEntry =>
          entry.startsWith("windows:"),
        );
        return Promise.resolve({ removed, kept: [], failed: [] });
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
        return Promise.resolve({ code: 0, said: "", removed: true, stopped: true });
      },
      // As the real step for a separate install: it has no app and no PATH line.
      macFacts: () => {
        calls.push("mac-facts");
        return Promise.resolve(undefined);
      },
      macRemove: () => {
        calls.push("mac-remove");
        return Promise.resolve({ app: "absent" as const, pathLine: false, failed: [] });
      },
    },
  };
}

const installHere = () => (process.platform === "win32" ? windowsInstall() : separateInstall());

describe("[A2.cli.uninstall] ttasks uninstall", () => {
  test.runIf(posix)(
    "it names what goes and what stays before anything, and with no yes changes nothing",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps();
      const ran = await run(["uninstall"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code).toBe(0);
      expect(ran.stdout).toContain("This removes TTasks's program from this account.");
      expect(ran.stdout).toMatch(/Removes +the program \(1\.0\.0\), in /);
      expect(ran.stdout).toContain(`the ttasks command, in ${join(root, "bin")}`);
      expect(ran.stdout).toMatch(new RegExp(`Keeps +your data, in ${escaped(root)}\\n`));
      expect(ran.stdout).toContain("Nothing was changed.");
      expect(changes(s.calls)).toEqual([]);
      expect(existsSync(join(root, "versions", "1.0.0"))).toBe(true);
    },
  );

  test.runIf(posix)(
    "--yes: the agent apps, the window, the service, then the files; the person's stay",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps();
      const ran = await run(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(s.calls).toEqual([...MAC_FACTS, "agents", "window", "service"]);
      expect(ran.stdout.indexOf("This removes")).toBeLessThan(ran.stdout.indexOf("Removed "));
      // A step with nothing to do says nothing.
      expect(ran.stdout).not.toContain("Nothing to do.");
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
      expect(ran.stdout).toContain(`${root}, which holds files the install did not place`);
      expect(ran.stdout).toContain("TTasks's program is uninstalled.");
      expect(ran.stdout).toMatch(/Reinstall +install TTasks again, and your spaces are there/);
    },
  );

  test.runIf(posix)(
    "when an agent app's entry cannot be taken back, nothing else changes; a script is refused",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps({
        removed: [],
        kept: [],
        failed: [
          "its entry in Codex, /home/mira/.codex/config.toml: the file could not be written",
        ],
      });
      const ran = await run(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code).toBe(1);
      expect(changes(s.calls)).toEqual(["agents"]);
      // What failed, then why the uninstall stopped there and what it changed.
      expect(ran.stderr).toContain(
        "config.toml: the file could not be written\nttasks uninstall: not every agent app's entry could be taken back, so nothing was changed.",
      );
      expect(existsSync(join(root, "versions", "1.0.0"))).toBe(true);
      const script = await run(["uninstall", "--yes"], {
        home: root,
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(script.code).toBe(5);
      expect(existsSync(join(root, "versions", "1.0.0"))).toBe(true);
    },
  );

  test.runIf(posix)(
    "what the person changed in an agent app never stops the uninstall: it is kept and named, and each app's home is one line",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps({
        removed: [
          { app: "Claude Code", home: "/home/mira/.claude" },
          { app: "Codex", home: "/home/mira/.codex" },
        ],
        kept: [
          {
            what: "its instruction block",
            file: "/home/mira/.claude/CLAUDE.md",
            why: "you changed it",
          },
        ],
        failed: [],
      });
      const ran = await run(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(s.calls).toEqual([...MAC_FACTS, "agents", "window", "service"]);
      expect(ran.stdout).toContain(
        "its entries in your agent apps\n               Claude Code, in /home/mira/.claude\n               Codex, in /home/mira/.codex\n",
      );
      expect(ran.stdout).toContain(
        "its instruction block, in /home/mira/.claude/CLAUDE.md: you changed it",
      );
      expect(ran.stdout).toContain("TTasks's program is uninstalled.");
    },
  );

  test.runIf(posix && process.getuid?.() !== 0)(
    "a removal that fails names what is left to remove by hand, in words, and says the data is untouched",
    async () => {
      const { root, versionFolder } = separateInstall();
      chmodSync(join(root, "versions"), 0o500);
      try {
        const ran = await run(["uninstall", "--yes"], {
          home: root,
          tty: true,
          main: { versionFolder, uninstallSteps: steps().uninstallSteps },
        });
        expect(ran.code).toBe(1);
        expect(ran.stdout).toMatch(
          new RegExp(`Left +${escaped(join(root, "versions", "1.0.0"))}: no permission\\n`),
        );
        // What stays is not called the program's removal, nor a folder of the person's.
        expect(ran.stdout).not.toMatch(/Removed +the program/);
        expect(ran.stdout).not.toContain(`${join(root, "versions")}, which holds`);
        expect(ran.stdout).toContain(
          "TTasks's program is not fully uninstalled: remove what is left by hand.",
        );
        expect(ran.stdout).toMatch(new RegExp(`Kept +your data, in ${escaped(root)}\\n`));
        expect(ran.stdout).not.toContain("is uninstalled.");
        expect(existsSync(join(root, "state", "install.json"))).toBe(true);
        expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
      } finally {
        chmodSync(join(root, "versions"), 0o700);
      }
    },
  );

  test.runIf(process.platform === "darwin")(
    "on macOS a separate install has no app in ~/Applications and no PATH line: the uninstall names neither",
    async () => {
      const { root, versionFolder } = separateInstall();
      const s = steps();
      const ran = await run(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(s.calls).toEqual(["mac-facts", "agents", "window", "service"]);
      expect(ran.stdout).not.toContain("Applications");
      expect(ran.stdout).not.toContain(".zprofile");
    },
  );

  test.runIf(process.platform === "win32")(
    "on Windows a command of the program that still runs is named in the plan and ended after the service, never a refusal; it takes back the entries and removes only the program",
    async () => {
      const { root, versionFolder } = windowsInstall();
      const s = steps(undefined, ["ttasks.exe (process 4242, started by pwsh.exe)"]);
      const ran = await run(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      // Named before it is ended, and said once it was.
      expect(ran.stdout).toMatch(
        /\n {2}Ends +ttasks\.exe \(process 4242, started by pwsh\.exe\)\n/,
      );
      expect(ran.stdout).toMatch(
        /\n {2}Ended +ttasks\.exe \(process 4242, started by pwsh\.exe\)\n/,
      );
      // A separate install added no account entries, so it names none and takes back none.
      expect(ran.stdout).not.toMatch(/Start menu|Settings > Apps|your Path/);
      expect([...(s.created[0] ?? [])].filter((e) => e.startsWith("windows:"))).toEqual([]);
      // Ended only once the agent apps' access is off, the window asked to close and the service
      // stopped.
      expect(s.calls).toEqual(["elsewhere", "agents", "window", "service", "end", "entries"]);
      expect(existsSync(join(root, "versions"))).toBe(false);
      expect(existsSync(join(root, "bin", `${PRODUCT_ID}.exe`))).toBe(false);
      expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
      expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("mine");
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "a file the person saved in a version folder keeps that folder, all of it, and the uninstall says which and why",
    async () => {
      const { root, versionFolder } = installHere();
      writeFileSync(join(versionFolder, "bin", "my-notes.txt"), "mine");
      const ran = await run(["uninstall", "--yes"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(ran.stdout).toContain(
        `${versionFolder}, which it cannot prove it installed: not in manifest.json: bin/my-notes.txt`,
      );
      expect(ran.stdout).not.toContain("1.0.0)");
      expect(readFileSync(join(versionFolder, "bin", "my-notes.txt"), "utf8")).toBe("mine");
      expect(existsSync(join(versionFolder, "manifest.json"))).toBe(true);
      expect(existsSync(join(root, "current"))).toBe(false);
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "from Settings > Apps it does not ask again, and its window stays on what it did until Enter",
    async () => {
      const { root, versionFolder } = installHere();
      const asked: string[] = [];
      const ran = await run(["uninstall", "--from-settings"], {
        home: root,
        tty: true,
        ask: (question) => {
          asked.push(question);
          return Promise.resolve(true);
        },
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(ran.code, ran.stderr).toBe(0);
      expect(asked).toEqual(["Press Enter to close this window. "]);
      expect(ran.stdout).toContain("program is uninstalled.");
      expect(existsSync(join(root, "versions"))).toBe(false);
    },
  );

  test.runIf(process.platform === "win32")(
    "an entry that cannot be taken back is named in Left, and from Settings the summary and the Enter wait still come",
    async () => {
      const { root, versionFolder } = windowsInstall();
      const s = steps();
      const asked: string[] = [];
      const ran = await run(["uninstall", "--from-settings"], {
        home: root,
        tty: true,
        ask: (question) => {
          asked.push(question);
          return Promise.resolve(true);
        },
        main: {
          versionFolder,
          uninstallSteps: {
            ...s.uninstallSteps,
            end: () =>
              Promise.resolve({
                ended: [],
                left: [70],
                running: ["node.exe (process 70, started by pwsh.exe)"],
              }),
            windowsEntries: () => Promise.reject(new Error("reg.exe failed")),
          },
        },
      });
      expect(ran.code).toBe(0);
      expect(ran.stdout).toMatch(
        /Left +node\.exe \(process 70, started by pwsh\.exe\): its files go once it ends\n/,
      );
      expect(ran.stdout).not.toContain("Ended");
      expect(ran.stdout).toContain("program is uninstalled.");
      expect(asked).toEqual(["Press Enter to close this window. "]);
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "from Settings > Apps the Enter wait comes also when a step throws",
    async () => {
      const { root, versionFolder } = installHere();
      const asked: string[] = [];
      await expect(
        run(["uninstall", "--from-settings"], {
          home: root,
          tty: true,
          ask: (question) => {
            asked.push(question);
            return Promise.resolve(true);
          },
          main: {
            versionFolder,
            uninstallSteps: {
              ...steps().uninstallSteps,
              service: () => Promise.reject(new Error("the service step broke")),
            },
          },
        }),
      ).resolves.toBeDefined();
      expect(asked).toEqual(["Press Enter to close this window. "]);
    },
  );

  test.runIf(posix || process.platform === "win32")(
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
        const ran = await run(["uninstall", "--from-settings"], {
          home: root,
          tty: true,
          env: { TTASKS_PACKAGE: pkg },
          ask: () => Promise.resolve(true),
          main: {
            versionFolder,
            uninstallSteps: {
              ...s.uninstallSteps,
              service: async () => {
                const heard = captureIO();
                const code = await serviceEntry(
                  "uninstall",
                  { yes: true },
                  heard.io,
                  () => fake.ctx,
                );
                return {
                  code,
                  said: heard.text() + heard.errors(),
                  removed: code === 0,
                  stopped: code === 0,
                };
              },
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

/**
 * The install's space `spaces/mine` registered as TTasks registers it, with a backup beside the
 * home; the backups folder is the test's to clean up.
 */
function registered(root: string): { id: string; backups: string } {
  const id = newId("sp");
  const config = join(root, "config");
  mkdirSync(config, { recursive: true, mode: 0o700 });
  writeFileSync(
    join(config, "machine.toml"),
    `[[spaces]]\nid = "${id}"\npath = '${join(root, "spaces", "mine")}'\n`,
    { mode: 0o600 },
  );
  // What makes the folder a space: a space.json that names it.
  writeFileSync(
    join(root, "spaces", "mine", "space.json"),
    JSON.stringify({ tasks_space: 1, space_id: id }),
  );
  const backups = `${root}-backups`;
  work.push(backups);
  mkdirSync(join(backups, id), { recursive: true });
  writeFileSync(join(backups, id, "backup-1.db"), "backup");
  mkdirSync(join(root, "cache"));
  writeFileSync(join(root, "cache", "latest.json"), "{}");
  mkdirSync(join(root, "skills", "mine"), { recursive: true });
  writeFileSync(join(root, "skills", "mine", "SKILL.md"), "my skill");
  writeFileSync(join(root, "state", "machine.json"), "{}");
  return { id, backups };
}

const QUESTION = "Uninstall TTasks and permanently delete what is listed above? [y/N] ";

/**
 * The daily macOS install's own app in a home of the test's own, recorded in the install's state as
 * the install records it, and its PATH line among the person's own lines.
 */
function macApp(root: string): { home: string; app: string } {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "ttasks-uninstall-home-")));
  work.push(home);
  const source = join(home, "source", "TTasks.app");
  mkdirSync(join(source, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(source, "Contents", "MacOS", "TTasks"), "program", { mode: 0o755 });
  const app = macAppPath(home);
  placeCopy(source, app, join(root, "state"));
  writeFileSync(join(home, ".zprofile"), `eval mine\n${PATH_LINE}\n`);
  return { home, app };
}

describe("[A2.cli.uninstall.mac] ttasks uninstall and the daily macOS install's app and PATH line", () => {
  for (const flags of [[], ["--delete-settings"], ["--delete-data"]]) {
    test.runIf(process.platform === "darwin")(
      `${["uninstall", ...flags].join(" ")}: the app it put in ~/Applications goes, and only its PATH line`,
      async () => {
        const { root, versionFolder } = separateInstall();
        registered(root);
        const { home, app } = macApp(root);
        const mac = macSteps(home, join(root, "state"));
        const ran = await run(["uninstall", "--yes", ...flags], {
          home: root,
          tty: true,
          main: {
            versionFolder,
            uninstallSteps: {
              ...steps().uninstallSteps,
              macFacts: mac.facts,
              macRemove: mac.remove,
            },
          },
        });
        expect(ran.code, ran.stdout + ran.stderr).toBe(0);
        expect(ran.stdout).toContain(`the TTasks app, in ${app}`);
        expect(ran.stdout).toContain("the PATH line it added to ~/.zprofile");
        expect(existsSync(app)).toBe(false);
        expect(existsSync(join(home, "Applications"))).toBe(false);
        expect(readFileSync(join(home, ".zprofile"), "utf8")).toBe("eval mine\n");
      },
    );
  }

  test.runIf(process.platform === "darwin")(
    "an app that cannot be removed is left, named, and the uninstall exits 1",
    async () => {
      const { root, versionFolder } = separateInstall();
      const { home, app } = macApp(root);
      const mac = macSteps(home, join(root, "state"));
      chmodSync(join(home, "Applications"), 0o500);
      try {
        const ran = await run(["uninstall", "--yes"], {
          home: root,
          tty: true,
          main: {
            versionFolder,
            uninstallSteps: {
              ...steps().uninstallSteps,
              macFacts: mac.facts,
              macRemove: mac.remove,
            },
          },
        });
        expect(ran.code).toBe(1);
        expect(ran.stdout).toContain("TTasks's program is not fully uninstalled");
        expect(ran.stdout).toMatch(new RegExp(`Left +${escaped(app)}: no permission`));
        expect(existsSync(app)).toBe(true);
      } finally {
        chmodSync(join(home, "Applications"), 0o700);
      }
    },
  );
});

describe("[A2.cli.uninstall.delete] ttasks uninstall --delete-data and --delete-settings", () => {
  test.runIf(posix || process.platform === "win32")(
    "it names what it deletes and asks the one question; no changes nothing",
    async () => {
      const { root, versionFolder } = installHere();
      registered(root);
      const s = steps();
      const asked: string[] = [];
      const ran = await run(["uninstall", "--delete-data"], {
        home: root,
        tty: true,
        ask: (question) => {
          asked.push(question);
          return Promise.resolve(false);
        },
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code).toBe(0);
      expect(asked).toEqual([QUESTION]);
      expect(ran.stdout).toMatch(
        new RegExp(`Deletes +the space mine, in ${escaped(join(root, "spaces", "mine"))}\\n`),
      );
      expect(ran.stdout).toContain(`${join(root, "notes.txt")}, which is not TTasks's`);
      expect(ran.stdout).toContain("Nothing was changed.");
      expect(changes(s.calls)).toEqual([]);
      expect(existsSync(join(root, "config", "machine.toml"))).toBe(true);
      expect(existsSync(join(root, "versions"))).toBe(true);
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "--yes --delete-data: the program, the spaces, their backups and the settings go; what is not TTasks's stays, named",
    async () => {
      const { root, versionFolder } = installHere();
      const { backups } = registered(root);
      const s = steps();
      const ran = await run(["uninstall", "--yes", "--delete-data"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: s.uninstallSteps },
      });
      expect(ran.code, ran.stderr + ran.stdout).toBe(0);
      expect(ran.stdout).toContain("TTasks's program is uninstalled, and your data is deleted.");
      expect(ran.stdout).toMatch(/Leaves +.*notes\.txt, which is not TTasks's\n/);
      expect(readdirSync(root)).toEqual(["notes.txt"]);
      expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("mine");
      expect(existsSync(backups)).toBe(false);
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "--delete-settings: the spaces, their backups, this computer's identity, the skills and an agent's report stay as they were; the rest goes",
    async () => {
      const { root, versionFolder } = installHere();
      const { id, backups } = registered(root);
      const report = join(root, "state", "workdirs", `space-${id}`, "report.md");
      mkdirSync(dirname(report), { recursive: true });
      writeFileSync(report, "what the agent found");
      const ran = await run(["uninstall", "--yes", "--delete-settings"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(ran.code, ran.stderr + ran.stdout).toBe(0);
      expect(ran.stdout).toContain("its settings are deleted.");
      expect(ran.stdout).toContain(`${dirname(report)}: what an agent made there`);
      expect(readdirSync(root).sort()).toEqual(["notes.txt", "skills", "spaces", "state"]);
      expect(readFileSync(report, "utf8")).toBe("what the agent found");
      expect(readFileSync(join(root, "state", "machine.json"), "utf8")).toBe("{}");
      expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
      expect(readFileSync(join(root, "skills", "mine", "SKILL.md"), "utf8")).toBe("my skill");
      expect(readFileSync(join(backups, id, "backup-1.db"), "utf8")).toBe("backup");
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "from Settings > Apps a deletion is refused, and nothing changes",
    async () => {
      const { root, versionFolder } = installHere();
      registered(root);
      const s = steps();
      for (const flag of ["--delete-data", "--delete-settings"]) {
        const ran = await run(["uninstall", "--from-settings", flag], {
          home: root,
          tty: true,
          ask: () => Promise.resolve(true),
          main: { versionFolder, uninstallSteps: s.uninstallSteps },
        });
        expect(ran.code).not.toBe(0);
        expect(ran.stderr).toContain("not from Settings > Apps");
      }
      expect(s.calls).toEqual([]);
      expect(existsSync(join(root, "config", "machine.toml"))).toBe(true);
      expect(existsSync(join(root, "versions"))).toBe(true);
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "a service that did not stop: nothing is deleted and the program stays",
    async () => {
      const { root, versionFolder } = installHere();
      registered(root);
      const s = steps();
      const ran = await run(["uninstall", "--yes", "--delete-data"], {
        home: root,
        tty: true,
        main: {
          versionFolder,
          uninstallSteps: {
            ...s.uninstallSteps,
            service: () => Promise.resolve({ code: 0, said: "", removed: true, stopped: false }),
          },
        },
      });
      expect(ran.code).toBe(1);
      expect(ran.stderr).toContain("the service did not stop, so nothing was deleted");
      expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
      expect(existsSync(join(root, "config", "machine.toml"))).toBe(true);
      expect(existsSync(join(root, "versions"))).toBe(true);
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "a deletion that stops half-way leaves the program, and the same command run again finishes",
    async () => {
      const { root, versionFolder } = installHere();
      const { backups } = registered(root);
      const first = await run(["uninstall", "--yes", "--delete-data"], {
        home: root,
        tty: true,
        main: {
          versionFolder,
          uninstallSteps: {
            ...steps().uninstallSteps,
            deleteData: () =>
              Promise.resolve({
                deleted: [join(root, "spaces", "mine")],
                failed: { path: join(root, "cache"), code: "EBUSY" },
              }),
          },
        },
      });
      expect(first.code).toBe(1);
      expect(first.stdout).toContain("TTasks is not uninstalled: deleting stopped");
      expect(first.stdout).toContain("run ttasks uninstall --delete-data again");
      expect(existsSync(join(root, "versions"))).toBe(true);
      expect(existsSync(join(root, "state", "install.json"))).toBe(true);
      const again = await run(["uninstall", "--yes", "--delete-data"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(again.code, again.stderr + again.stdout).toBe(0);
      expect(readdirSync(root)).toEqual(["notes.txt"]);
      expect(existsSync(backups)).toBe(false);
    },
  );

  test.runIf(posix || process.platform === "win32")(
    "a registration that cannot be read is named in one line, and the uninstall goes on",
    async () => {
      const { root, versionFolder } = installHere();
      const { backups } = registered(root);
      writeFileSync(join(root, "config", "machine.toml"), "[[spaces]\nid = ");
      const ran = await run(["uninstall", "--yes", "--delete-data"], {
        home: root,
        tty: true,
        main: { versionFolder, uninstallSteps: steps().uninstallSteps },
      });
      expect(ran.code, ran.stderr + ran.stdout).toBe(0);
      expect(ran.stdout).toContain(
        `${join(root, "config", "machine.toml")} cannot be read, so a space outside`,
      );
      expect(readdirSync(root)).toEqual(["notes.txt"]);
      expect(existsSync(backups)).toBe(false);
    },
  );

  test.runIf(posix && process.getuid?.() !== 0)(
    "a file in state/tmp that cannot go stops the uninstall with the program still there",
    async () => {
      const { root, versionFolder } = separateInstall();
      registered(root);
      const tmp = join(root, "state", "tmp");
      mkdirSync(tmp);
      writeFileSync(join(tmp, "held.tmp"), "");
      chmodSync(tmp, 0o500);
      try {
        const ran = await run(["uninstall", "--yes", "--delete-settings"], {
          home: root,
          tty: true,
          main: { versionFolder, uninstallSteps: steps().uninstallSteps },
        });
        expect(ran.code).toBe(1);
        expect(ran.stdout).toMatch(/Stopped +.*held\.tmp: no permission; it may be partly gone/);
        expect(existsSync(join(root, "versions", "1.0.0"))).toBe(true);
        expect(existsSync(join(root, "state", "install.json"))).toBe(true);
      } finally {
        chmodSync(tmp, 0o700);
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

describe("[A2.cli.uninstall] the agent apps' step as the uninstall says it", () => {
  const home = (app: string, path: string, instance = "default") => ({
    app,
    home: path,
    instance,
    file: `${path}/settings.json`,
  });
  test("each home once; what was changed by the person is kept with why; only a real failure fails", () => {
    const claude = home("claude-code", "/h/.claude");
    const work = home("claude-code", "/h/.claude-work", "work");
    const codex = home("codex", "/h/.codex");
    const taken = agentsTaken({
      outcomes: [
        { home: claude, result: "removed" },
        { home: work, result: "removed" },
        { home: codex, result: "left", reason: "edited", kept: "edited" },
      ],
      blocks: [
        { view: { home: claude, file: "/h/.claude/CLAUDE.md" }, result: "removed" },
        { view: { home: codex, file: "/h/.codex/AGENTS.md" }, result: "left", reason: "edited" },
        {
          view: { home: work, file: "/h/.claude-work/CLAUDE.md" },
          result: "failed",
          reason: "changed_meanwhile",
        },
      ],
      notes: [],
      rowsStay: true,
    } as unknown as HomesRemoved);
    expect(taken.removed).toEqual([
      { app: "Claude Code", home: "/h/.claude", instance: "default" },
      { app: "Claude Code", home: "/h/.claude-work", instance: "work" },
    ]);
    expect(taken.kept).toEqual([
      { what: "its entry in Codex", file: "/h/.codex/settings.json", why: "you changed it" },
      { what: "its instruction block", file: "/h/.codex/AGENTS.md", why: "you changed it" },
    ]);
    expect(taken.failed).toEqual([
      "its instruction block in /h/.claude-work/CLAUDE.md: the file changed while it was read",
    ]);
  });
});
