// `ttasks uninstall [--yes] [--delete-settings | --delete-data]`: removes what the installer placed
// for this account, and nothing of the person's unless a flag asks for it. A person at a terminal
// runs it; it names what it removes, ends, deletes and keeps, asks once (unless --yes), then, in
// this order:
//   1. takes back the agent apps' TTasks entries and instruction blocks, as `ttasks setup agents
//      --remove` does: their access first, through the service when it runs. One the person
//      changed stays, and is named. When one cannot be taken back, nothing else is changed;
//   2. closes the window (the app's program with `--ttasks-quit`, handed to an open one);
//   3. stops the service the orderly way, also one started by hand, then uninstalls it as `ttasks
//      service uninstall --yes` does: it no longer starts when the person signs in;
//   4. on Windows, ends what still runs of the program (a command in another terminal, an agent
//      app's TTasks tools, the window after a while), then takes back the Start menu entry, the
//      PATH entry and the Settings > Apps entry that this install added
//      (install/windows-entries.ts);
//   5. with a flag, deletes what it named of the data folder (version/delete.ts), only once the
//      service is known to have stopped, and stops at the first failure with the program still
//      there, so running it again goes on;
//   6. removes the program's files (packages/service/src/version/uninstall.ts). On Windows a file
//      still in use (its own node.exe and launcher, a process that did not end yet) goes into a
//      temporary folder that a hidden helper removes once those processes ended. On macOS the app
//      in ~/Applications goes too while it is exactly what the install put there, and the PATH
//      line in ~/.zprofile (the service's mac-app.ts and zprofile.ts);
//   7. with a flag, what is left of the state folder and, with --delete-data, the data folder,
//      each when empty.
// Without a flag the data folder and the backups stay; it says where they are. Settings > Apps
// runs it as `uninstall --from-settings`, which takes no flag: Settings has asked already, and its
// console stays open on what was removed and kept until the person presses Enter.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CLI_NAME, PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { terminalStyle } from "@ttasks/brand/terminal";
import { homeFolder, hostFacts, resolveLayout, type Layout } from "@ttasks/service/paths";
import { appLabel, type AgentApp } from "@ttasks/service/setup";
import type {
  Deleted,
  Deletion,
  DeletionPlan,
  WindowsEntry,
} from "@ttasks/service/version-uninstall";
import type { Globals } from "./args.ts";
import type { ConnectOptions } from "./connect.ts";
import { homeOf, personAtTerminal, type Io } from "./io.ts";
import { laidOut, printUsage } from "./output.ts";
import { macProgram, windowApp } from "./window.ts";
import type { HomesRemoved } from "./setup-agents.ts";
import {
  deletionStoppedMessage,
  uninstalledMessage,
  uninstallPlanMessage,
  type AgentsTaken,
  type UninstallFacts,
} from "./uninstall-message.ts";

const UNINSTALL_USAGE = `${CLI_NAME} uninstall [--yes] [--delete-settings | --delete-data]`;

const FROM_SETTINGS = "--from-settings";
const DELETE_SETTINGS = "--delete-settings";
const DELETE_DATA = "--delete-data";

export interface UninstallOptions extends ConnectOptions {
  readonly versionFolder?: string;
  /** Tests stand in for the steps that reach the agent apps, the window and the OS's service. */
  readonly uninstallSteps?: Partial<UninstallSteps>;
}

/** A step's exit code and what it said, for the uninstall's own message. */
interface StepSaid {
  readonly code: number;
  readonly said: string;
}

export interface UninstallSteps {
  /**
   * For the plan: whether this install has a service entry of its own, and whether setup wrote an
   * entry or a block into an agent app. What cannot be read counts as there.
   */
  readonly present: () => Promise<{ readonly service: boolean; readonly agents: boolean }>;
  /** The agent apps' entries and instruction blocks taken back, as `setup agents --remove`. */
  readonly agents: () => Promise<AgentsTaken>;
  /** The window closed, when one is open. */
  readonly closeWindow: () => Promise<void>;
  /**
   * The service uninstalled and stopped; whether there was an entry to take back, and whether it
   * is known to have stopped.
   */
  readonly service: () => Promise<
    StepSaid & { readonly removed: boolean; readonly stopped: boolean }
  >;
  /** Windows, for the plan: what runs from the program that the uninstall ends without asking. */
  readonly elsewhere: () => Promise<string[]>;
  /** Windows: what still runs of the program ended, named; those that run on, by ID and named. */
  readonly end: () => Promise<{ ended: string[]; left: number[]; running: string[] }>;
  /** Windows: the Start menu, PATH and Apps entries this install added, taken back. */
  readonly windowsEntries: (
    created: ReadonlySet<string>,
  ) => Promise<{ removed: WindowsEntry[]; kept: string[]; failed: WindowsEntry[] }>;
  /** `--delete-settings` or `--delete-data`: what the plan names deleted, up to a first failure. */
  readonly deleteData: (plan: DeletionPlan, layout: Layout) => Promise<Deleted>;
  /**
   * macOS, for the plan: the daily install's app in ~/Applications, whether it is this install's,
   * and the PATH line; undefined for a separate install, which has neither.
   */
  readonly macFacts: () => Promise<MacFacts | undefined>;
  /** macOS: the app removed when it is this install's own, and the PATH line. */
  readonly macRemove: () => Promise<MacRemoved>;
}

/** The daily macOS install's own entries, as the uninstall names them. */
export interface MacFacts {
  readonly app: string;
  /** The app is there and is exactly what this install put there. */
  readonly own: boolean;
  /** Something is at the app's path. */
  readonly present: boolean;
  /** ~/.zprofile holds the install's PATH line. */
  readonly pathLine: boolean;
}

/** What the uninstall did with the daily macOS install's app and PATH line. */
export interface MacRemoved {
  readonly app: "removed" | "absent" | "foreign";
  readonly pathLine: boolean;
  /** What could not be removed: the app, or ~/.zprofile for its line. */
  readonly failed: readonly { readonly path: string; readonly code: string | undefined }[];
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

/**
 * Asks the open window to quit through the app's single-instance hand-over, and waits for it. Any
 * TTasks window takes it, the macOS copy in ~/Applications too: they share one profile.
 */
function closeWindow(versionFolder: string | undefined, io: Io): Promise<void> {
  const found = windowApp(versionFolder, io);
  const app = found === undefined || io.platform !== "darwin" ? found : macProgram(found);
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
    present: async () => {
      const install = await import("@ttasks/service/install");
      const setup = await import("@ttasks/service/setup");
      const state = resolveLayout(hostFacts(io.env, io.platform)).state;
      let service = true;
      try {
        service = await install.entryIsOurs(install.defaultServiceContext({ env: io.env }));
      } catch {
        // The service step says what is wrong.
      }
      let agents = true;
      try {
        const records = setup.setupRecords(state);
        agents =
          records.blind || records.all.length > 0 || setup.readBlockRecords(state).length > 0;
      } catch {
        // The agents step says what is wrong.
      }
      return { service, agents };
    },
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
      const context = () => install.defaultServiceContext({ env: io.env });
      // Stopped first, through its manager where one runs it, until its process has ended, also one
      // started by hand: removing a launch agent returns while its service still drains, and a stop
      // after it would find a service it cannot reach.
      const stopped = await install.stopService(context()).then(
        () => true,
        () => false,
      );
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
        context,
      );
      return { code, said, removed, stopped };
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
    // A marker's folder is recorded with `~` for the person's home; without one, those stay.
    deleteData: async (plan, layout) =>
      (await import("@ttasks/service/version-uninstall")).deleteData(plan, layout, homeOf(io)),
    macFacts: () => {
      const facts = hostFacts(io.env, io.platform);
      const layout = resolveLayout(facts);
      return layout.home === undefined
        ? macSteps(homeFolder(facts), layout.state).facts()
        : Promise.resolve(undefined);
    },
    macRemove: () => {
      const facts = hostFacts(io.env, io.platform);
      return macSteps(homeFolder(facts), resolveLayout(facts).state).remove();
    },
  };
}

/**
 * The daily macOS install's app in `<home>/Applications` and PATH line in `<home>/.zprofile`, with
 * the copy's record in `state`: what the plan names, and their removal.
 */
export function macSteps(home: string, state: string) {
  return {
    facts: async (): Promise<MacFacts> => {
      const mac = await import("@ttasks/service/mac-app");
      const { hasPathLine } = await import("@ttasks/service/zprofile");
      const app = mac.macAppPath(home);
      const present = existsSync(app);
      return {
        app,
        present,
        own: present && mac.isOwnCopy(state, app),
        pathLine: hasPathLine(home),
      };
    },
    remove: async (): Promise<MacRemoved> => {
      const mac = await import("@ttasks/service/mac-app");
      const { removePathLine, zprofilePath } = await import("@ttasks/service/zprofile");
      const failed: MacRemoved["failed"][number][] = [];
      const code = (error: unknown) => (error as NodeJS.ErrnoException).code;
      const path = mac.macAppPath(home);
      let app: MacRemoved["app"] = "absent";
      try {
        app = mac.removeCopy(path, state);
      } catch (error) {
        failed.push({ path, code: code(error) });
      }
      let pathLine = false;
      try {
        pathLine = removePathLine(home);
      } catch (error) {
        failed.push({ path: zprofilePath(home), code: code(error) });
      }
      return { app, pathLine, failed };
    },
  };
}

export async function uninstallCommand(
  io: Io,
  globals: Globals,
  args: readonly string[],
  options: UninstallOptions,
): Promise<number> {
  const known = ["--yes", "-y", FROM_SETTINGS, DELETE_SETTINGS, DELETE_DATA];
  if (args.some((a) => !known.includes(a)))
    return printUsage(io, globals.json, UNINSTALL_USAGE, "uninstall");
  // Settings > Apps asks one question of its own, which is not this one.
  if (
    args.includes(FROM_SETTINGS) &&
    (args.includes(DELETE_SETTINGS) || args.includes(DELETE_DATA))
  ) {
    return printUsage(
      io,
      globals.json,
      `${DELETE_SETTINGS} and ${DELETE_DATA} are for ${CLI_NAME} uninstall in a terminal, not from Settings > Apps`,
      "uninstall",
    );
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
  const style = terminalStyle(io.tty.stderr, io.env, io.columns);
  io.stderr(`${said.trimEnd()}${said.trim() === "" ? "" : "\n"}`);
  io.stderr(laidOut(io, "stderr", `${style.fail(`${CLI_NAME} uninstall:`)} ${why}\n`));
  return 1;
}

async function uninstall(
  io: Io,
  globals: Globals,
  args: readonly string[],
  options: UninstallOptions,
): Promise<number> {
  const yes = args.includes("--yes") || args.includes("-y") || args.includes(FROM_SETTINGS);
  // --delete-data takes the settings too.
  const deletion: Deletion | undefined = args.includes(DELETE_DATA)
    ? "data"
    : args.includes(DELETE_SETTINGS)
      ? "settings"
      : undefined;
  const flag = deletion === "data" ? DELETE_DATA : DELETE_SETTINGS;
  if (io.platform !== "linux" && io.platform !== "win32" && io.platform !== "darwin") {
    io.stderr(
      laidOut(
        io,
        "stderr",
        `${PRODUCT_NAME}'s installer is for Linux, macOS and Windows, so on this system there is nothing of an installer's for this command to remove.\n`,
      ),
    );
    return 2;
  }
  const windows = io.platform === "win32";
  if (!personAtTerminal(io)) {
    io.stderr(
      laidOut(
        io,
        "stderr",
        `Only a person at a terminal uninstalls ${PRODUCT_NAME}: run ${CLI_NAME} uninstall there.\n`,
      ),
    );
    return 5;
  }
  if (options.versionFolder === undefined) {
    return printUsage(
      io,
      globals.json,
      `${CLI_NAME} uninstall runs in an install. From source there is nothing to uninstall.`,
      "uninstall",
    );
  }
  const files = await import("@ttasks/service/version-uninstall");
  const install = await import("@ttasks/service/version-install");
  const layout = resolveLayout(hostFacts(io.env, io.platform));
  let plan: ReturnType<typeof files.planUninstall>;
  try {
    plan = files.planUninstall(layout, io.platform);
  } catch (error) {
    if (error instanceof install.InstallError) {
      io.stderr(laidOut(io, "stderr", `${error.message}\n`));
      return error.exitCode;
    }
    throw error;
  }
  const deletionPlan: DeletionPlan | undefined =
    deletion === undefined
      ? undefined
      : files.planDeletion(
          layout,
          deletion,
          plan.created,
          plan.removals.map((r) => r.path),
        );
  let facts: UninstallFacts = {
    platform: io.platform,
    root: plan.root,
    bin: plan.bin,
    desktopEntry: plan.desktopEntry,
    removals: plan.removals,
    unproven: plan.unproven,
    windowsEntries: windows ? plan.windowsEntries : { startMenu: false, path: false, apps: false },
    data: plan.kept[0] ?? "",
    backups: plan.kept[1] !== undefined && existsSync(plan.kept[1]) ? plan.kept[1] : undefined,
    home: homeOf(io),
    service: false,
    agents: false,
    ...(deletionPlan === undefined ? {} : { deletion: deletionPlan }),
  };
  const deleting = deletionPlan?.own === true ? deletionPlan : undefined;
  const style = terminalStyle(io.tty.stdout, io.env, io.columns);
  const steps = { ...defaultSteps(io, globals, options), ...options.uninstallSteps };
  facts = { ...facts, ...(await steps.present()) };
  const mac = io.platform === "darwin" ? await steps.macFacts() : undefined;
  if (mac !== undefined) facts = { ...facts, mac };
  io.stdout(uninstallPlanMessage(facts, windows ? await steps.elsewhere() : [], style));
  const question =
    deleting === undefined
      ? "Uninstall? [y/N] "
      : `Uninstall ${PRODUCT_NAME} and permanently delete what is listed above? [y/N] `;
  if (!yes && !(await (io.ask?.(question) ?? Promise.resolve(false)))) {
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
  // Nothing of the person's goes while the service may still write it.
  if (deleting !== undefined && !service.stopped) {
    return stopped(
      io,
      service.said,
      `the service did not stop, so nothing was deleted and the program stays. Run ${CLI_NAME} service stop, then ${CLI_NAME} uninstall ${flag} again.`,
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
    holding = join(layout.tmp, `${PRODUCT_ID}-uninstall-${randomBytes(6).toString("hex")}`);
  }
  // Before the deletion, which takes the copy's record with the rest of `state`: without it, the
  // app would no longer be this install's.
  const macDone = mac === undefined ? undefined : await steps.macRemove();
  let went: Deleted = { deleted: [] };
  if (deleting !== undefined) {
    went = await steps.deleteData(deleting, layout);
    if (went.failed !== undefined) {
      io.stdout(
        deletionStoppedMessage(
          deleting,
          { ...went, failed: went.failed },
          flag,
          io.platform,
          facts.home,
          style,
        ),
      );
      return 1;
    }
  }
  // With --delete-data the data folder goes last, once the program's bookkeeping in it went.
  const done = files.applyUninstall(
    deleting?.what === "data"
      ? { ...plan, removals: plan.removals.filter((r) => r.path !== deleting.home) }
      : plan,
    holding,
  );
  const aside = holding !== undefined && done.aside.length > 0 ? holding : undefined;
  const after: Deleted & { readonly later: readonly string[] } =
    deleting !== undefined && done.failed.length === 0
      ? files.deleteBookkeeping(deleting, layout)
      : { deleted: [], later: [] };
  // Its own node.exe and launcher still run, and maybe another of its processes: a hidden helper
  // removes their files once they ended, then the folders around them that are empty then.
  if (aside !== undefined) {
    files.removeWhenEnded(aside, [process.pid, process.ppid, ...ended.left], after.later);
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
        failed: [
          ...done.failed,
          ...(macDone?.failed ?? []),
          ...(after.failed === undefined ? [] : [after.failed]),
        ],
        deleted: [...went.deleted, ...after.deleted],
        ...(macDone === undefined ? {} : { mac: macDone }),
      },
      style,
    ),
  );
  const whole =
    done.failed.length === 0 && entries.failed.length === 0 && (macDone?.failed ?? []).length === 0;
  return whole && after.failed === undefined ? 0 : 1;
}

/** The Windows entries the install record says this install added. */
function windowsAdded(added: UninstallFacts["windowsEntries"]): WindowsEntry[] {
  return [
    ...(added.startMenu ? (["windows:start-menu"] as const) : []),
    ...(added.path ? (["windows:path"] as const) : []),
    ...(added.apps ? (["windows:apps"] as const) : []),
  ];
}
