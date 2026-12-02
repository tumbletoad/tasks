// A command run from a folder that was removed meanwhile, against a real service. Linux and macOS
// only: Windows cannot remove a folder a process runs in.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BIN, CLI_MS, cliEnv, startWorld, type CliWorld, type Ran } from "./cli-harness.ts";

let world: CliWorld;
let gone = 0;

/** Runs `ttasks <args>` from a folder that is removed just before the command starts. */
function fromRemovedFolder(args: readonly string[]): Promise<Ran> {
  const folder = join(world.root, `gone-${String((gone += 1))}`);
  mkdirSync(folder);
  const command = world.install === undefined ? [process.execPath, BIN] : [world.install.launcher];
  const child = spawn(
    "/bin/sh",
    ["-c", 'cd "$0" && rmdir "$0" && exec "$@"', folder, ...command, ...args],
    { env: cliEnv(world.home), stdio: ["ignore", "pipe", "pipe"], cwd: world.root },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  return new Promise((resolve) => {
    child.once("close", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

const noStack = (ran: Ran): void => {
  expect(ran.stderr).not.toMatch(/uv_cwd|\n\s+at |Error:/);
};

describe.skipIf(process.platform === "win32")(
  "[A2.cli.cwd-removed] a removed current folder",
  () => {
    beforeAll(async () => {
      world = await startWorld("cwd-removed");
    }, 180_000);

    afterAll(async () => {
      await world.close();
    }, 120_000);

    test(
      "a command that needs no folder runs as from any other",
      async () => {
        const version = await fromRemovedFolder(["version"]);
        noStack(version);
        expect(version.code).toBe(0);

        const added = await fromRemovedFolder(["add", "Fixture task from nowhere", "--json"]);
        noStack(added);
        expect(added.code).toBe(0);
        const listed = await fromRemovedFolder(["find", "nowhere"]);
        noStack(listed);
        expect(listed.code).toBe(0);
        expect(listed.stdout).toContain("Fixture task from nowhere");

        // No one is at a terminal here, and the uninstall says so in its own words.
        const uninstall = await fromRemovedFolder(["uninstall"]);
        noStack(uninstall);
        expect(uninstall.code).not.toBe(0);
      },
      CLI_MS * 4,
    );

    test(
      "a command that needs the folder says so in one sentence",
      async () => {
        const relative = await fromRemovedFolder(["find", "--space", "./here"]);
        noStack(relative);
        expect(relative.code).toBe(3);
        expect(relative.stderr).toContain("The folder you are in no longer exists.");
        expect(relative.stderr).toContain("Go to another folder and run the command again.");
      },
      CLI_MS,
    );
  },
);
