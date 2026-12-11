// An update's trial, before its switch: the NEW build checks, with its own code, that it can open
// for writing every space the running service holds writable now, and rehearses each migration it
// would make on a snapshot (storage's migrate/rehearse.ts). It changes nothing of a space: the old
// service keeps serving and writing throughout, and a trial that fails leaves everything as it was.
//
// THE CONTRACT between two builds is this file. The OLD build's updater (update.ts) runs the NEW
// build's version-local launcher as `ttasks update --trial`, writes one JSON document on its stdin
// (TrialInput: the IDs of the spaces its service holds writable now) and reads one from its stdout
// (TrialAnswer). The exit code:
//   0  every space passed;
//   1  at least one did not, or machine.toml would stop the new service: the answer says why;
//   2  the command was not understood: a build from before the trial (or a broken one). The
//      updater then goes on as it did before trials existed.
// Anything else, or no answer, is a failed trial. A field is only ever added, never changed.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  CheckedDriver,
  DEFAULT_DRIVER,
  loadDriver,
  rehearseMigration,
  StorageError,
  type Id,
  type RehearsalOutcome,
} from "@ttasks/storage";
import { loadMachineConfig } from "../config/machine-toml.ts";
import { configStop } from "../config/messages.ts";
import { BUILD } from "../hub/build.ts";
import { readMachine } from "../hub/machine.ts";
import { resolveLayout, type HostFacts } from "../hub/paths.ts";
import { backupsFolderOf, readSpaceSettings, readyBackupsFolder } from "../hub/space-settings.ts";
import { versionLauncher } from "./folder.ts";

export const TRIAL_FORMAT = 1;

/** The exit codes of `ttasks update --trial`. */
export const TRIAL_PASSED = 0;
export const TRIAL_FAILED = 1;
export const TRIAL_NOT_UNDERSTOOD = 2;

export interface TrialInput {
  readonly format: typeof TRIAL_FORMAT;
  /** The IDs of the spaces the running service holds writable now. */
  readonly spaces: readonly string[];
}

/** One space's verdict. `failed` carries why, in the new build's words, and a code. */
interface TrialVerdict {
  readonly id: string;
  readonly verdict: "ok" | "rehearsed" | "failed";
  readonly code?: string;
  readonly message?: string;
}

export interface TrialAnswer {
  readonly format: typeof TRIAL_FORMAT;
  readonly spaces: readonly TrialVerdict[];
  /** Why machine.toml would stop the new service from starting, in its own words. */
  readonly config?: string;
}

const failed = (id: string, code: string, message: string): TrialVerdict => ({
  id,
  verdict: "failed",
  code,
  message,
});

/** Reads the updater's input, or undefined when it is not one. */
export function readTrialInput(text: string): TrialInput | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const input = parsed as { format?: unknown; spaces?: unknown };
  if (input.format !== TRIAL_FORMAT || !Array.isArray(input.spaces)) return undefined;
  const spaces = input.spaces as unknown[];
  if (!spaces.every((id) => typeof id === "string")) return undefined;
  return { format: TRIAL_FORMAT, spaces };
}

/**
 * The trial of this build, in this process. Each space is found in the folder this machine's
 * service last opened it in as its writer (space settings' writerFolder): the folder the running
 * service writes, whatever row of machine.toml names it now.
 */
export async function runTrial(input: TrialInput, facts: HostFacts): Promise<TrialAnswer> {
  const layout = resolveLayout(facts);
  const loaded = loadMachineConfig(layout.config, facts.platform);
  const stop = configStop(loaded);
  const roots = { own: layout.backups, chosen: loaded.config.backups.folder };
  const machine = readMachine(layout.state, facts.platform);
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const spaces: TrialVerdict[] = [];
  for (const id of input.spaces) {
    const settings = readSpaceSettings(layout.state, id as Id<"sp">);
    const writes = settings.writerFolder;
    if (writes === undefined) {
      spaces.push(
        failed(id, "no_folder", "This computer has no record of the folder it writes it in."),
      );
      continue;
    }
    const backups = backupsFolderOf(settings, roots, id as Id<"sp">);
    let outcome: RehearsalOutcome;
    try {
      outcome = await rehearseMigration(checked, writes, {
        appVersion: BUILD.version,
        // Asked only for a space with a migration to rehearse: the folder the real migration's
        // barrier backup goes to, made as that backup makes it.
        scratch: () => {
          const dir = readyBackupsFolder(backups);
          if (dir === undefined || !existsSync(dir)) {
            throw new StorageError(
              "BACKUP_FAILED",
              "Its backups folder is not there, so it could not be moved to the new format. Connect the drive its backups go to, or choose another backups folder, and update again.",
            );
          }
          return dir;
        },
      });
    } catch (error) {
      const code = error instanceof StorageError ? error.code : "error";
      const message = error instanceof StorageError ? error.message : "It could not be read.";
      spaces.push(failed(id, code, message));
      continue;
    }
    if (outcome.space.spaceId !== id) {
      spaces.push(failed(id, "other_space", "Its folder now holds another space."));
    } else if (machine === undefined || outcome.space.machineId !== machine.id) {
      spaces.push(
        failed(id, "not_authority", "Another computer writes it now, so this one would not."),
      );
    } else if (outcome.state === "failed") {
      spaces.push(failed(id, outcome.error.code, outcome.error.message));
    } else {
      spaces.push({ id, verdict: outcome.state === "current" ? "ok" : "rehearsed" });
    }
  }
  return {
    format: TRIAL_FORMAT,
    spaces,
    ...(stop === undefined ? {} : { config: stop.message }),
  };
}

/** What the updater learns from a candidate's trial. */
export type TrialRun =
  | { readonly kind: "passed"; readonly answer: TrialAnswer }
  | { readonly kind: "failed"; readonly answer: TrialAnswer | undefined; readonly why: string }
  /** The candidate has no trial: the updater goes on as before trials. */
  | { readonly kind: "none" };

export type Trial = (versionFolder: string, input: TrialInput) => Promise<TrialRun>;

/** How long a trial may take: a large space's copy and migration run in it. */
const TRIAL_MS = 30 * 60_000;
/** When the person is told that the trial runs. */
export const TRIAL_TELL_MS = 5_000;

/** The trial through the candidate's own version-local launcher. */
export function launcherTrial(
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): Trial {
  return (folder, input) =>
    new Promise((resolve) => {
      const clean: Record<string, string> = {};
      for (const [name, value] of Object.entries(env)) if (value !== undefined) clean[name] = value;
      const child = spawn(versionLauncher(folder, platform), ["update", "--trial"], {
        env: clean,
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        if (out.length < 1_000_000) out += chunk;
      });
      const stop = setTimeout(() => {
        child.kill("SIGKILL");
      }, TRIAL_MS);
      // A build without the trial may exit before it reads its stdin.
      child.stdin.on("error", () => undefined);
      child.stdin.end(`${JSON.stringify(input)}\n`);
      const done = (run: TrialRun) => {
        clearTimeout(stop);
        resolve(run);
      };
      child.once("error", () => {
        done({ kind: "failed", answer: undefined, why: "could not start" });
      });
      child.once("close", (code) => {
        if (code === TRIAL_NOT_UNDERSTOOD) {
          done({ kind: "none" });
          return;
        }
        const answer = readTrialAnswer(out);
        const passed =
          code === TRIAL_PASSED &&
          answer !== undefined &&
          answer.config === undefined &&
          answer.spaces.length === input.spaces.length &&
          answer.spaces.every((space) => space.verdict !== "failed");
        done(
          passed
            ? { kind: "passed", answer }
            : { kind: "failed", answer, why: answer === undefined ? "gave no answer" : "failed" },
        );
      });
    });
}

/** The answer on the last line of the trial's stdout, or undefined when there is none. */
export function readTrialAnswer(out: string): TrialAnswer | undefined {
  try {
    const parsed = JSON.parse(out.trim().split("\n").at(-1) ?? "") as Partial<TrialAnswer>;
    return parsed.format === TRIAL_FORMAT && Array.isArray(parsed.spaces)
      ? (parsed as TrialAnswer)
      : undefined;
  } catch {
    return undefined;
  }
}
