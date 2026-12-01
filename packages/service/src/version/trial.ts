// An update's trial, before its switch: the NEW build checks, with its own code, that it can open
// for writing every space the running service holds writable now, and rehearses each migration it
// would make on a snapshot (storage's migrate/rehearse.ts). It changes nothing of a space: the old
// service keeps serving and writing throughout, and a trial that fails leaves everything as it was.
//
// THE CONTRACT between two builds is this file. The OLD build's updater (update.ts) runs the NEW
// build's version-local launcher as `ttasks update --trial`, writes one JSON document on its stdin
// (TrialInput) and reads one from its stdout (TrialAnswer). The exit code:
//   0  every space passed;
//   1  at least one did not: the answer names it;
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
  type RehearsalOutcome,
} from "@ttasks/storage";
import { loadMachineConfig } from "../config/machine-toml.ts";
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

/** A space the running service holds writable now: its entry in machine.toml and its ID. */
export interface TrialEntry {
  readonly entry: number;
  readonly id: string;
}

export interface TrialInput {
  readonly format: typeof TRIAL_FORMAT;
  readonly entries: readonly TrialEntry[];
}

/** One entry's verdict. `failed` carries why, in the new build's words, and a code. */
export interface TrialVerdict {
  readonly entry: number;
  readonly id: string;
  readonly verdict: "ok" | "rehearsed" | "skipped" | "failed";
  /** A rehearsal: the revisions, the snapshot's size and how long the copy and the steps took. */
  readonly from?: string;
  readonly to?: string;
  readonly bytes?: number;
  readonly copy_ms?: number;
  readonly steps_ms?: number;
  readonly code?: string;
  readonly message?: string;
}

export interface TrialAnswer {
  readonly format: typeof TRIAL_FORMAT;
  readonly spaces: readonly TrialVerdict[];
}

const revision = (r: { major: number; minor: number }): string =>
  `${String(r.major)}.${String(r.minor)}`;

function failed(entry: TrialEntry, code: string, message: string): TrialVerdict {
  return { ...entry, verdict: "failed", code, message };
}

/** Reads the updater's input, or undefined when it is not one. */
export function readTrialInput(text: string): TrialInput | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const input = parsed as { format?: unknown; entries?: unknown };
  if (input.format !== TRIAL_FORMAT || !Array.isArray(input.entries)) return undefined;
  const entries: TrialEntry[] = [];
  for (const raw of input.entries as unknown[]) {
    const { entry, id } = (raw ?? {}) as { entry?: unknown; id?: unknown };
    if (!Number.isInteger(entry) || (entry as number) < 0 || typeof id !== "string") return;
    entries.push({ entry: entry as number, id });
  }
  return { format: TRIAL_FORMAT, entries };
}

/** The trial of this build, in this process, for the entries the updater sent. */
export async function runTrial(
  input: TrialInput,
  facts: HostFacts,
): Promise<TrialAnswer> {
  const layout = resolveLayout(facts);
  const { config } = loadMachineConfig(layout.config, facts.platform);
  const machine = readMachine(layout.state, facts.platform);
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const spaces: TrialVerdict[] = [];
  for (const entry of input.entries) {
    const registered = config.spaces[entry.entry];
    // Removed or closed since the updater asked: no longer writable now, so not in the condition.
    if (registered?.id !== entry.id || !registered.enabled) {
      spaces.push({ ...entry, verdict: "skipped" });
      continue;
    }
    const folder = backupsFolderOf(
      readSpaceSettings(layout.state, registered.id),
      layout.backups,
      registered.id,
    );
    let outcome: RehearsalOutcome;
    try {
      outcome = await rehearseMigration(checked, registered.path, {
        appVersion: BUILD.version,
        // Asked only for a space with a migration to rehearse: the folder the real migration's
        // barrier backup goes to, made as that backup makes it.
        scratch: () => {
          const dir = readyBackupsFolder(folder);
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
      spaces.push(failed(entry, code, message));
      continue;
    }
    if (outcome.space.spaceId !== registered.id) {
      spaces.push(failed(entry, "other_space", "Its folder now holds another space."));
      continue;
    }
    if (machine === undefined || outcome.space.machineId !== machine.id) {
      spaces.push(
        failed(entry, "not_authority", "Another computer writes it now, so this one would not."),
      );
      continue;
    }
    if (outcome.state === "current") {
      spaces.push({ ...entry, verdict: "ok" });
    } else if (outcome.state === "rehearsed") {
      spaces.push({
        ...entry,
        verdict: "rehearsed",
        from: revision(outcome.from),
        to: revision(outcome.to),
        bytes: outcome.bytes,
        copy_ms: outcome.copyMs,
        steps_ms: outcome.stepsMs,
      });
    } else {
      spaces.push({
        ...failed(entry, outcome.error.code, outcome.error.message),
        from: revision(outcome.from),
        to: revision(outcome.to),
      });
    }
  }
  return { format: TRIAL_FORMAT, spaces };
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
          answer.spaces.length === input.entries.length &&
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
