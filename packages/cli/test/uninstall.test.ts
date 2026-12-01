// `ttasks uninstall` on a separate install in a folder of the test's own (TTASKS_HOME): it names
// everything first, asks, takes the agent apps' entries back before anything else, then the window
// and the service, then the program's files; the data and what the install did not place stay. The
// agent apps, the window and the OS's service are recorded stand-ins.
import {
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
import { runMain } from "./cli-harness.ts";

const windows = process.platform === "win32";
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
  writeFileSync(join(root, "home.marker"), "");
  mkdirSync(join(root, "bin"));
  const command = windows ? [`${PRODUCT_ID}.exe`, `${PRODUCT_ID}w.exe`] : [PRODUCT_ID];
  if (windows) {
    writeFileSync(join(root, "current"), "1.0.0");
    for (const exe of command) writeFileSync(join(root, "bin", exe), "launcher");
  } else {
    symlinkSync("versions/1.0.0", join(root, "current"));
    symlinkSync(`../current/bin/${PRODUCT_ID}`, join(root, "bin", PRODUCT_ID));
  }
  mkdirSync(join(root, "state"));
  const created = [".", "bin", ...command.map((c) => `bin/${c}`), "current", "home.marker"];
  writeFileSync(
    join(root, "state", "install.json"),
    `${JSON.stringify({ format: 1, method: "script", root, created: [...created, "versions", "versions/1.0.0"] })}\n`,
  );
  mkdirSync(join(root, "spaces", "mine"), { recursive: true });
  writeFileSync(join(root, "spaces", "mine", "space.db"), "tasks");
  writeFileSync(join(root, "notes.txt"), "mine");
  return { root, versionFolder };
}

function steps(agents = 0) {
  const calls: string[] = [];
  return {
    calls,
    uninstallSteps: {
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

describe("[A2.cli.uninstall] ttasks uninstall", () => {
  test("it names what goes and what stays before anything, and with no yes changes nothing", async () => {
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
  });

  test("--yes: the agent apps, the window, the service, then the files; the person's stay", async () => {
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
    for (const gone of ["versions", "current", "home.marker", join("state", "install.json")]) {
      expect(existsSync(join(root, gone)), gone).toBe(false);
    }
    expect(existsSync(join(root, "bin"))).toBe(false);
    expect(readFileSync(join(root, "notes.txt"), "utf8")).toBe("mine");
    expect(readFileSync(join(root, "spaces", "mine", "space.db"), "utf8")).toBe("tasks");
    expect(ran.stdout).toContain(`Kept ${root}: it holds files the install did not place.`);
  });

  test("when the agent apps' entries cannot be taken back, nothing else changes; a script is refused", async () => {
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
  });
});
