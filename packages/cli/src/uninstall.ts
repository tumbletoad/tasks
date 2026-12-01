// `ttasks uninstall [--yes]`: removes what the installer placed for this account, and nothing of
// the person's. A person at a terminal runs it; it names everything it removes and keeps, asks once
// (unless --yes), then, in this order:
//   1. takes back the agent apps' TTasks entries, as `ttasks setup agents --remove` does: with the
//      service still running, so their access is turned off first. When that fails, nothing else
//      is changed;
//   2. closes the window (`ttasks-app --ttasks-quit`, handed to an open one);
//   3. uninstalls the service, as `ttasks service uninstall --yes` does: it stops, and no longer
//      starts when the person signs in;
//   4. removes the program's files (packages/service/src/version/uninstall.ts).
// The data folder and the backups stay; it says where they are.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CLI_NAME, PRODUCT_ID, PRODUCT_NAME } from "@ttasks/brand";
import { hostFacts, resolveLayout } from "@ttasks/service/paths";
import type { Globals } from "./args.ts";
import type { ConnectOptions } from "./connect.ts";
import { personAtTerminal, type Io } from "./io.ts";
import { printUsage } from "./output.ts";

export const UNINSTALL_USAGE = `${CLI_NAME} uninstall [--yes]`;

export interface UninstallOptions extends ConnectOptions {
  readonly versionFolder?: string;
  /** Tests stand in for the steps that reach the agent apps, the window and the OS's service. */
  readonly uninstallSteps?: Partial<UninstallSteps>;
}

export interface UninstallSteps {
  /** The agent apps' entries taken back; the exit code of `setup agents --remove`. */
  readonly agents: () => Promise<number>;
  /** The window closed, when one is open. */
  readonly closeWindow: () => Promise<void>;
  /** The service uninstalled; its exit code. */
  readonly service: () => Promise<number>;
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
    agents: async () =>
      (await import("./setup-agents.ts")).agentsCommand(io, globals, ["--remove"], options),
    closeWindow: () => closeWindow(options.versionFolder, io),
    service: async () => {
      const install = await import("@ttasks/service/install");
      const entryIo = {
        out: (text: string) => {
          io.stdout(text);
        },
        err: (text: string) => {
          io.stderr(text);
        },
        ask: undefined,
      };
      return install.serviceEntry("uninstall", { yes: true }, entryIo, () =>
        install.defaultServiceContext({ env: io.env }),
      );
    },
  };
}

export async function uninstallCommand(
  io: Io,
  globals: Globals,
  args: readonly string[],
  options: UninstallOptions,
): Promise<number> {
  const yes = args.includes("--yes") || args.includes("-y");
  if (args.some((a) => a !== "--yes" && a !== "-y")) {
    return printUsage(io, globals.json, UNINSTALL_USAGE);
  }
  // Linux only: on Windows the running program cannot remove itself, and the Windows installer
  // brings its own uninstall; macOS has no installer yet, so nothing there is an installer's.
  if (io.platform !== "linux") {
    io.stderr(
      io.platform === "win32"
        ? `On Windows, ${PRODUCT_NAME}'s installer will bring its own uninstall; this command removes nothing here.
`
        : `${PRODUCT_NAME}'s installer is for Linux so far, so on this system there is nothing of an installer's for this command to remove.
`,
    );
    return 2;
  }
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
  io.stdout(
    [
      `This removes ${PRODUCT_NAME}'s program from this account:`,
      `  - ${PRODUCT_NAME}'s entries in your agent apps (as ${CLI_NAME} setup agents --remove)`,
      `  - its service, which stops and no longer starts when you sign in`,
      ...plan.removals.map((removal) =>
        removal.kind === "empty-folder"
          ? `  - ${removal.path}, if nothing else is in it`
          : `  - ${removal.path}`,
      ),
      `It keeps your data in ${plan.kept[0] ?? ""} and the backups of your spaces in ${plan.kept[1] ?? ""}.`,
      ...(plan.unproven.length === 0
        ? []
        : [
            "It also keeps what it cannot prove is a version it installed (an install or update that was cut off can leave such a folder; remove it by hand if you want it gone):",
            ...plan.unproven.map((path) => `  - ${path}`),
          ]),
      "",
    ].join("\n"),
  );
  if (!yes && !(await (io.ask?.("Uninstall? [y/N] ") ?? Promise.resolve(false)))) {
    io.stdout("Nothing was changed.\n");
    return 0;
  }
  const steps = { ...defaultSteps(io, globals, options), ...options.uninstallSteps };
  if ((await steps.agents()) !== 0) {
    io.stderr(
      `The agent apps' entries could not all be taken back, so nothing else was changed. Fix what it names, then run ${CLI_NAME} uninstall again.\n`,
    );
    return 1;
  }
  await steps.closeWindow();
  if ((await steps.service()) !== 0) {
    io.stderr(
      `The service could not be uninstalled, so the program stays. Fix what it names, then run ${CLI_NAME} uninstall again.\n`,
    );
    return 1;
  }
  const done = files.applyUninstall(plan);
  for (const path of done.removed) io.stdout(`Removed ${path}\n`);
  for (const path of done.kept)
    io.stdout(`Kept ${path}: it holds files the install did not place.\n`);
  if (done.failed.length > 0) {
    // What went first (the command, current) cannot be run again: these go by hand.
    for (const path of done.failed) io.stderr(`Left ${path}\n`);
    io.stderr(
      `\n${PRODUCT_NAME}'s program is not fully uninstalled: remove the paths above by hand. Your data in ${plan.kept[0] ?? ""} is untouched.\n`,
    );
    return 1;
  }
  io.stdout(
    `\n${PRODUCT_NAME}'s program is uninstalled. Your data is still in ${plan.kept[0] ?? ""}, and the backups in ${plan.kept[1] ?? ""}: delete those folders yourself if you want them gone.\n`,
  );
  return 0;
}
