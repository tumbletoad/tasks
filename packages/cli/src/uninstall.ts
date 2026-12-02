// `ttasks uninstall [--yes]`: removes what the installer placed for this account, and nothing of
// the person's. A person at a terminal runs it; it names what it removes, ends and keeps, asks once
// (unless --yes), then, in this order:
//   1. takes back the agent apps' TTasks entries and instruction blocks, as `ttasks setup agents
//      --remove` does: their access first, through the service when it runs. One the person
//      changed stays, and is named. When one cannot be taken back, nothing else is changed;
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
import { appLabel, type AgentApp } from "@ttasks/service/setup";
import type { WindowsEntry } from "@ttasks/service/version-uninstall";
import type { Globals } from "./args.ts";
import type { ConnectOptions } from "./connect.ts";
import { personAtTerminal, type Io } from "./io.ts";
import { printUsage } from "./output.ts";
import type { HomesRemoved } from "./setup-agents.ts";
import {
  uninstalledMessage,
  uninstallPlanMessage,
  type AgentsTaken,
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
  readonly agents: () => Promise<AgentsTaken>;
  /** The window closed, when one is open. */
  readonly closeWindow: () => Promise<void>;
  /** The service uninstalled and stopped; whether there was an entry to take back. */
  readonly service: () => Promise<StepSaid & { readonly removed: boolean }>;
  /** Windows, for the plan: what runs from the program that the uninstall ends without asking. */
  readonly elsewhere: () => Promise<string[]>;
  /** Windows: what still runs of the program ended, named; those that run on, by ID and named. */
  readonly end: () => Promise<{ ended: string[]; left: number[]; running: string[] }>;
  /** Windows: the Start menu, PATH and Apps entries this install added, taken back. */
  readonly windowsEntries: (
    created: ReadonlySet<string>,
  ) => Promise<{ removed: WindowsEntry[]; kept: string[]; failed: WindowsEntry[] }>;
}

/** Why an entry or a block stays, in a few words. */
function keptWhy(reason: string | undefined, kept?: string): string {
  if (kept === "edited" || reason === "edited") return "you changed it";
  if (kept === "unrecorded" || reason === "foreign_entry" || reason === "foreign") {
    return "setup did not write it";
  }
  if (reason === "record_unreadable") return "setup's record of it cannot be read";
  return "setup could not change it safely";
}

/** Why an entry or a block could not be taken back, in a few words. */
function failedWhy(reason: string | undefined): string {
  if (reason === "revoke_failed") return "the service did not confirm that its access is off";
  if (reason === "changed_meanwhile") return "the file changed while it was read";
  if (reason === "state_unwritable") return "setup could not write its own record of it";
  return "the file could not be written";
}

/**
 * The take-back as the uninstall says it: each home that lost an entry or a block, what stays with
 * why, and what could not be taken back. The instance is named only where one app has two homes.
 */
export function agentsTaken(done: HomesRemoved): AgentsTaken {
  const homes = new Map<string, { app: AgentApp; home: string; instance: string }>();
  const went = (home: { app: AgentApp; home: string; instance: string }) =>
    homes.set(`${home.app}|${home.home}`, home);
  for (const o of done.outcomes) if (o.result === "removed") went(o.home);
  for (const b of done.blocks) if (b.result === "removed") went(b.view.home);
  const all = [...homes.values()];
  const removed = all.map((h) => ({
    app: appLabel(h.app),
    home: h.home,
    ...(all.filter((o) => o.app === h.app).length > 1 ? { instance: h.instance } : {}),
  }));
  const kept = [
    ...done.outcomes
      .filter((o) => o.result === "left")
      .map((o) => ({
        what: `its entry in ${appLabel(o.home.app)}`,
        file: o.home.file,
        why: keptWhy(o.reason, o.kept),
      })),
    ...done.blocks
      .filter((b) => b.result === "left")
      .map((b) => ({ what: "its instruction block", file: b.view.file, why: keptWhy(b.reason) })),
  ];
  const failed = [
    ...done.outcomes
      .filter((o) => o.result === "failed")
      .map((o) => `its entry in ${appLabel(o.home.app)}, ${o.home.file}: ${failedWhy(o.reason)}`),
    ...done.blocks
      .filter((b) => b.result === "failed")
      .map((b) => `its instruction block in ${b.view.file}: ${failedWhy(b.reason)}`),
  ];
  return { removed, kept, failed };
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

function defaultSteps(io: Io, globals: Globals, options: UninstallOptions): UninstallSteps {
  return {
    agents: async () => {
      const done = await (await import("./setup-agents.ts")).takeBackAll(io, globals, options);
      if ("error" in done) {
        const hint = done.error.hint === undefined ? "" : ` ${done.error.hint}`;
        return { removed: [], kept: [], failed: [`${done.error.message}${hint}`] };
      }
      return agentsTaken(done);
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
  try {
    return await uninstall(io, globals, args, options);
  } finally {
    // From Settings the console is the uninstall's own, and closes when it ends.
    if (args.includes(FROM_SETTINGS)) await io.ask?.("Press Enter to close this window. ");
  }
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
  if (agents.failed.length > 0) {
    const changed =
      agents.removed.length === 0
        ? "nothing was changed"
        : "only the others went; the program, its service and its files stay";
    return stopped(
      io,
      agents.failed.join("\n"),
      `not every agent app's entry could be taken back, so ${changed}. Fix what is named above, then run ${CLI_NAME} uninstall again.`,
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
  let ended: { ended: string[]; left: number[]; running: string[] } = {
    ended: [],
    left: [],
    running: [],
  };
  let entries: { removed: WindowsEntry[]; kept: string[]; failed: WindowsEntry[] } = {
    removed: [],
    kept: [],
    failed: [],
  };
  if (windows) {
    // The window and the service were asked to end first. A file a process still holds is moved
    // aside, and goes once it ended.
    ended = await steps.end();
    try {
      entries = await steps.windowsEntries(plan.created);
    } catch {
      entries = { removed: [], kept: [], failed: windowsAdded(plan.windowsEntries) };
    }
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
  io.stdout(
    uninstalledMessage(
      facts,
      {
        agents,
        service: service.removed,
        windowsEntries: {
          startMenu: entries.removed.includes("windows:start-menu"),
          path: entries.removed.includes("windows:path"),
          apps: entries.removed.includes("windows:apps"),
          kept: entries.kept,
          failed: entries.failed,
        },
        ended: ended.ended,
        running: ended.running,
        removed: done.removed,
        kept: done.kept,
        failed: done.failed,
      },
      style,
    ),
  );
  return done.failed.length === 0 && entries.failed.length === 0 ? 0 : 1;
}

/** The Windows entries the install record says this install added. */
function windowsAdded(added: UninstallFacts["windowsEntries"]): WindowsEntry[] {
  return [
    ...(added.startMenu ? (["windows:start-menu"] as const) : []),
    ...(added.path ? (["windows:path"] as const) : []),
    ...(added.apps ? (["windows:apps"] as const) : []),
  ];
}
