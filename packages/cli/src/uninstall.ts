// `ttasks uninstall [--yes]`: removes what the installer placed for this account, and nothing of
// the person's. A person at a terminal runs it; it names what it removes, ends and keeps, asks once
// (unless --yes), then, in this order:
//   1. takes back the agent apps' TTasks entries and instruction blocks, as `ttasks setup agents
//      --remove` does: with the service running, started for it when it was not, so their access
//      is turned off first. When that fails, nothing else is changed;
//   2. closes the window (`ttasks-app --ttasks-quit`, handed to an open one);
//   3. uninstalls the service, as `ttasks service uninstall --yes` does, and stops it the orderly
//      way, also one started by hand: it no longer starts when the person signs in;
//   4. on Windows, ends what still runs of the program (a command in another terminal, an agent
//      app's TTasks tools, the window after a while), then takes back the Start menu entry, the
//      PATH entry and the Settings > Apps entry that this install added
//      (install/windows-entries.ts);
//   5. removes the program's files (packages/service/src/version/uninstall.ts). On Windows a file
//      still in use (its own node.exe and launcher, a process that did not end yet) goes into a
//      temporary folder that a hidden helper removes once those processes ended.
// The data folder and the backups stay; it says where they are. Settings > Apps runs it as
// `uninstall --from-settings`: Settings has asked already, and its console stays open on what was
// removed and kept until the person presses Enter.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CLI_NAME, PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { terminalStyle } from "@ttasks/brand/terminal";
import { hostFacts, resolveLayout } from "@ttasks/service/paths";
import type { WindowsEntry } from "@ttasks/service/version-uninstall";
import type { Globals } from "./args.ts";
import type { ConnectOptions } from "./connect.ts";
import { personAtTerminal, type Io } from "./io.ts";
import { printUsage } from "./output.ts";
import {
  uninstalledMessage,
  uninstallPlanMessage,
  type UninstallFacts,
} from "./uninstall-message.ts";

export const UNINSTALL_USAGE = `${CLI_NAME} uninstall [--yes]`;

const FROM_SETTINGS = "--from-settings";

export interface UninstallOptions extends ConnectOptions {
  readonly versionFolder?: string;
  /** Tests stand in for the steps that reach the agent apps, the window and the OS's service. */
  readonly uninstallSteps?: Partial<UninstallSteps>;
}

/** A step's exit code and what it said, for the uninstall's own message. */
export interface StepSaid {
  readonly code: number;
  readonly said: string;
}

export interface UninstallSteps {
  /** The agent apps' entries and instruction blocks taken back, as `setup agents --remove`. */
  readonly agents: () => Promise<StepSaid>;
  /** The window closed, when one is open. */
  readonly closeWindow: () => Promise<void>;
  /** The service uninstalled and stopped; whether there was an entry to take back. */
  readonly service: () => Promise<StepSaid & { readonly removed: boolean }>;
  /** Windows, for the plan: what runs from the program that the uninstall ends without asking. */
  readonly elsewhere: () => Promise<string[]>;
  /** Windows: what still runs of the program ended, named; the IDs of those that run on. */
  readonly end: () => Promise<{ ended: string[]; left: number[] }>;
  /** Windows: the Start menu, PATH and Apps entries this install added, taken back. */
  readonly windowsEntries: (
    created: ReadonlySet<string>,
  ) => Promise<{ removed: WindowsEntry[]; kept: string[] }>;
}

/** Asks the open window to quit through the app's single-instance hand-over, and waits for it. */
function closeWindow(versionFolder: string | undefined, io: Io): Promise<void> {
  const app =
    versionFolder === undefined
      ? undefined
      : join(versionFolder, "app", `${PRODUCT_ID}-app${io.platform === "win32" ? ".exe" : ""}`);
  if (app === undefined || !existsSync(app)) return Promise.resolve();
  return new Promise((resolve) => {
    const child = spawn(app, ["--ttasks-quit"], { stdio: "ignore", shell: false });
    const timer = setTimeout(() => {
      child.kill();
      resolve();
    }, 15_000);
    child.once("error", () => {
      clearTimeout(timer);
      resolve();
    });
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** An Io whose output is kept for the uninstall's own message. */
function heard(io: Io): { io: Io; said: () => string } {
  let said = "";
  const keep = (text: string) => {
    said += text;
  };
  return { io: { ...io, stdout: keep, stderr: keep }, said: () => said };
}

function defaultSteps(io: Io, globals: Globals, options: UninstallOptions): UninstallSteps {
  return {
    agents: async () => {
      // Their access is turned off through the service, so it runs for this; the uninstall goes
      // on when it cannot start, and the remove names the rows that stay.
      const install = await import("@ttasks/service/install");
      await install.startService(install.defaultServiceContext({ env: io.env })).catch(() => {});
      const quiet = heard(io);
      const code = await (
        await import("./setup-agents.ts")
      ).agentsCommand(quiet.io, globals, ["--remove", "--parts", "mcp,block"], options);
      return { code, said: quiet.said() };
    },
    closeWindow: () => closeWindow(options.versionFolder, io),
    service: async () => {
      const install = await import("@ttasks/service/install");
      let said = "";
      let removed = false;
      const keep = (text: string) => {
        said += text;
      };
      const code = await install.serviceEntry(
        "uninstall",
        { yes: true },
        {
          out: keep,
          err: keep,
          ask: undefined,
          uninstalled: (changed) => {
            removed = changed;
          },
        },
        () => install.defaultServiceContext({ env: io.env }),
      );
      // Its entry's stop ends only a service the entry starts; one started by hand stops here.
      if (code === 0) {
        await install.stopService(install.defaultServiceContext({ env: io.env })).catch(() => {});
      }
      return { code, said, removed };
    },
    elsewhere: async () =>
      (await import("@ttasks/service/version-uninstall")).runningElsewhere(
        resolveLayout(hostFacts(io.env, io.platform)),
      ),
    end: async () =>
      (await import("@ttasks/service/version-uninstall")).endRunning(
        resolveLayout(hostFacts(io.env, io.platform)),
      ),
    windowsEntries: async (created) =>
      (await import("@ttasks/service/version-uninstall")).removeOwnWindowsEntries(
        resolveLayout(hostFacts(io.env, io.platform)),
        created,
      ),
  };
}

export async function uninstallCommand(
  io: Io,
  globals: Globals,
  args: readonly string[],
  options: UninstallOptions,
): Promise<number> {
  if (args.some((a) => a !== "--yes" && a !== "-y" && a !== FROM_SETTINGS)) {
    return printUsage(io, globals.json, UNINSTALL_USAGE);
  }
  const code = await uninstall(io, globals, args, options);
  // From Settings the console is the uninstall's own, and closes when it ends.
  if (args.includes(FROM_SETTINGS)) await io.ask?.("Press Enter to close this window. ");
  return code;
}

/** A step that failed: what it said, then why the uninstall stopped there. */
function stopped(io: Io, said: string, why: string): number {
  const style = terminalStyle(io.tty.stderr, io.env);
  io.stderr(`${said.trimEnd()}${said.trim() === "" ? "" : "\n"}`);
  io.stderr(`${style.fail(`${CLI_NAME} uninstall:`)} ${why}\n`);
  return 1;
}

async function uninstall(
  io: Io,
  globals: Globals,
  args: readonly string[],
  options: UninstallOptions,
): Promise<number> {
  const yes = args.includes("--yes") || args.includes("-y") || args.includes(FROM_SETTINGS);
  // macOS has no installer yet, so nothing there is an installer's.
  if (io.platform !== "linux" && io.platform !== "win32") {
    io.stderr(
      `${PRODUCT_NAME}'s installer is for Linux and Windows so far, so on this system there is nothing of an installer's for this command to remove.\n`,
    );
    return 2;
  }
  const windows = io.platform === "win32";
  if (!personAtTerminal(io)) {
    io.stderr(
      `Only a person at a terminal uninstalls ${PRODUCT_NAME}: run ${CLI_NAME} uninstall there.\n`,
    );
    return 5;
  }
  if (options.versionFolder === undefined) {
    return printUsage(
      io,
      globals.json,
      `${CLI_NAME} uninstall runs in an install. From source there is nothing to uninstall.`,
    );
  }
  const files = await import("@ttasks/service/version-uninstall");
  const install = await import("@ttasks/service/version-install");
  let plan: ReturnType<typeof files.planUninstall>;
  try {
    plan = files.planUninstall(resolveLayout(hostFacts(io.env, io.platform)), io.platform);
  } catch (error) {
    if (error instanceof install.InstallError) {
      io.stderr(`${error.message}\n`);
      return error.exitCode;
    }
    throw error;
  }
  const facts: UninstallFacts = {
    platform: io.platform,
    root: plan.root,
    bin: plan.bin,
    desktopEntry: plan.desktopEntry,
    removals: plan.removals,
    unproven: plan.unproven,
    windowsEntries: windows ? plan.windowsEntries : { startMenu: false, path: false, apps: false },
    data: plan.kept[0] ?? "",
    backups: plan.kept[1] ?? "",
  };
  const style = terminalStyle(io.tty.stdout, io.env);
  const steps = { ...defaultSteps(io, globals, options), ...options.uninstallSteps };
  io.stdout(uninstallPlanMessage(facts, windows ? await steps.elsewhere() : [], style));
  if (!yes && !(await (io.ask?.("Uninstall? [y/N] ") ?? Promise.resolve(false)))) {
    io.stdout("Nothing was changed.\n");
    return 0;
  }
  // A blank line after the answer; with no question, the plan's own ends it.
  if (!yes) io.stdout("\n");
  const agents = await steps.agents();
  if (agents.code !== 0) {
    return stopped(
      io,
      agents.said,
      `the agent apps' entries could not all be taken back, so nothing else was changed. Fix what it names, then run ${CLI_NAME} uninstall again.`,
    );
  }
  await steps.closeWindow();
  const service = await steps.service();
  if (service.code !== 0) {
    return stopped(
      io,
      service.said,
      `the service could not be uninstalled, so the program stays. Fix what it names, then run ${CLI_NAME} uninstall again.`,
    );
  }
  let holding: string | undefined;
  let ended: { ended: string[]; left: number[] } = { ended: [], left: [] };
  let entries: { removed: WindowsEntry[]; kept: string[] } = { removed: [], kept: [] };
  if (windows) {
    // The window and the service were asked to end first. A file a process still holds is moved
    // aside, and goes once it ended.
    ended = await steps.end();
    entries = await steps.windowsEntries(plan.created);
    // In the state folder, which stays: on the same drive as the program, so a file in use can
    // be moved there.
    holding = join(
      resolveLayout(hostFacts(io.env, io.platform)).tmp,
      `${PRODUCT_ID}-uninstall-${randomBytes(6).toString("hex")}`,
    );
  }
  const done = files.applyUninstall(plan, holding);
  // Its own node.exe and launcher still run, and maybe another of its processes: a hidden helper
  // removes their files once they ended.
  if (holding !== undefined && done.aside.length > 0) {
    files.removeWhenEnded(holding, [process.pid, process.ppid, ...ended.left]);
  }
  const lines = agents.said
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "");
  io.stdout(
    uninstalledMessage(
      facts,
      {
        agents: {
          changed: !lines.includes("Nothing to do."),
          lines: lines.filter((line) => line !== "Nothing to do."),
        },
        service: service.removed,
        windowsEntries: {
          startMenu: entries.removed.includes("windows:start-menu"),
          path: entries.removed.includes("windows:path"),
          apps: entries.removed.includes("windows:apps"),
          kept: entries.kept,
        },
        ended: ended.ended,
        removed: done.removed,
        kept: done.kept,
        failed: done.failed,
      },
      style,
    ),
  );
  return done.failed.length === 0 ? 0 : 1;
}
