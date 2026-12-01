// The hand-over of the update from inside the app (hub/updates.ts osHandOver), for real: a
// detached process that outlives the call, and under systemd a transient user unit whose output
// stays out of the journal. Every test's PATH starts with the test kit's stand-in systemd-run
// (packages/testkit/src/setup.ts); the systemd case takes it off and reaches the real user manager
// only where that manager is CI's own (TTASKS_TEST_USER_UNITS, check.yml), never a person's.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { osHandOver } from "../../packages/service/src/hub/updates.ts";
import { managerEnv, userUnits } from "../../packages/runs/test/stand-ins/service.ts";
import { scratch } from "./fixture.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean();
});

function folder(label: string): string {
  const made = scratch(label);
  cleanups.push(made.remove);
  return made.dir;
}

/** Resolves once `ok` holds; fails after 20 s. */
async function until(ok: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 20_000;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const STAND_INS = join(import.meta.dirname, "..", "..", "packages", "testkit", "stand-ins");
const realSystemdRun =
  process.platform === "linux" &&
  ["/usr/bin/systemd-run", "/bin/systemd-run"].some((path) => existsSync(path));

/** Runs `body` with these variables and the real systemd-run on PATH, as the service has them. */
async function withEnv(env: NodeJS.ProcessEnv, body: () => Promise<void>): Promise<void> {
  const saved = { ...process.env };
  const path = (env["PATH"] ?? "").split(delimiter).filter((dir) => dir !== STAND_INS);
  Object.assign(process.env, env, { PATH: path.join(delimiter) });
  try {
    await body();
  } finally {
    for (const name of Object.keys(process.env)) {
      if (!(name in saved)) Reflect.deleteProperty(process.env, name);
    }
    Object.assign(process.env, saved);
  }
}

/** Node writing `file` and printing a line the journal must not get. */
const writer = (file: string): readonly string[] => [
  "-e",
  `require("fs").writeFileSync(${JSON.stringify(file)}, "started"); console.log("Work: no room on the drive"); console.error("Home: failed")`,
];

describe("[A2.3.12.6.update.hand-over] Update starts the updater outside the service, and its words stay out of the journal", () => {
  test("detached: the process starts and runs on by itself", async () => {
    const file = join(folder("hand-detached"), "started.txt");
    await osHandOver("manual", "0123456789abcdef")(process.execPath, writer(file));
    await until(() => existsSync(file), "the detached updater ran");
    expect(readFileSync(file, "utf8")).toBe("started");
  });

  test.runIf(userUnits().ok)(
    "under systemd: a transient user unit runs it, and the journal holds none of its output",
    async () => {
      const id = `${Date.now().toString(16).slice(-8)}deadbeef`.slice(0, 16);
      const file = join(folder("hand-systemd"), "started.txt");
      await withEnv(managerEnv(), () => osHandOver("systemd", id)(process.execPath, writer(file)));
      await until(() => existsSync(file), "the unit ran");
      expect(readFileSync(file, "utf8")).toBe("started");
      const journal = spawnSync(
        "journalctl",
        ["--user", "--no-pager", "-o", "cat", "-u", `ttasks-update-${id}`],
        { encoding: "utf8", env: managerEnv() },
      );
      expect(`${journal.stdout}${journal.stderr}`).not.toMatch(/Work: no room|Home: failed/);
    },
  );

  // The user bus and manager point into an empty folder, so this reaches no manager at all.
  test.runIf(realSystemdRun)(
    "a systemd-run that cannot start the unit rejects with its exit code and its own words, so the service says so",
    async () => {
      const nowhere = folder("hand-refused");
      const file = join(nowhere, "started.txt");
      let refused: unknown;
      await withEnv(
        {
          ...process.env,
          XDG_RUNTIME_DIR: nowhere,
          DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(nowhere, "bus")}`,
        },
        async () => {
          try {
            await osHandOver("systemd", "0123456789abcdef")(process.execPath, writer(file));
          } catch (error) {
            refused = error;
          }
        },
      );
      expect(refused).toBeInstanceOf(Error);
      expect((refused as Error).message).toMatch(/^systemd-run exited \d+: \S/);
      expect((refused as NodeJS.ErrnoException).code).toMatch(/^EXIT_\d+$/);
      expect(existsSync(file)).toBe(false);
    },
  );
});
