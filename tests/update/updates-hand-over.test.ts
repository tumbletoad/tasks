// The hand-over of the update from inside the app (hub/updates.ts osHandOver), for real: a
// detached process that outlives the call, and under a user systemd a transient unit whose output
// stays out of the journal. The systemd case needs a running user manager: build.yml's Linux job
// starts one and sets TTASKS_REQUIRE_SYSTEMD_USER, so there a missing one fails instead of skipping.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { osHandOver } from "../../packages/service/src/hub/updates.ts";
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

const userSystemd =
  process.platform === "linux" &&
  ["running", "degraded"].includes(
    spawnSync("systemctl", ["--user", "is-system-running"], { encoding: "utf8" }).stdout.trim(),
  );
if (process.env["TTASKS_REQUIRE_SYSTEMD_USER"] === "1" && !userSystemd) {
  throw new Error("TTASKS_REQUIRE_SYSTEMD_USER is set, but no user systemd manager runs here");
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

  test.runIf(userSystemd)(
    "under systemd: a transient user unit runs it, and the journal holds none of its output",
    async () => {
      const id = `${Date.now().toString(16).slice(-8)}deadbeef`.slice(0, 16);
      const file = join(folder("hand-systemd"), "started.txt");
      await osHandOver("systemd", id)(process.execPath, writer(file));
      await until(() => existsSync(file), "the unit ran");
      expect(readFileSync(file, "utf8")).toBe("started");
      const journal = spawnSync(
        "journalctl",
        ["--user", "--no-pager", "-o", "cat", "-u", `ttasks-update-${id}`],
        { encoding: "utf8" },
      );
      expect(`${journal.stdout}${journal.stderr}`).not.toMatch(/Work: no room|Home: failed/);
    },
  );

  test.runIf(
    process.platform === "linux" &&
      !userSystemd &&
      spawnSync("systemd-run", ["--version"]).status === 0,
  )(
    "a systemd-run that cannot start the unit rejects with its exit code and its own words, so the service says so",
    async () => {
      const file = join(folder("hand-refused"), "started.txt");
      let refused: unknown;
      try {
        await osHandOver("systemd", "0123456789abcdef")(process.execPath, writer(file));
      } catch (error) {
        refused = error;
      }
      expect(refused).toBeInstanceOf(Error);
      expect((refused as Error).message).toMatch(/^systemd-run exited \d+: \S/);
      expect((refused as NodeJS.ErrnoException).code).toMatch(/^EXIT_\d+$/);
      expect(existsSync(file)).toBe(false);
    },
  );
});
