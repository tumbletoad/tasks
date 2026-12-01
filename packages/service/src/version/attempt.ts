// The latest attempt of `ttasks update` to install the newest release, at one fixed private path,
// `<state>/update-attempt.json`, written atomically by the updater as it goes and read by the
// service on every status request: the page shows how it went also after the old service gave way
// to the new one, and after a tab was closed and opened again. One attempt at a time holds the
// update lock, so the file has one writer.
//
// An attempt that was cut off (its updater no longer runs while the record says it is under way)
// is judged by what the install shows now: an update journal waits for its repair, the running
// version is the one it was going to, or it did not finish.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite } from "@ttasks/files";

export const ATTEMPT_FILE = "update-attempt.json";

/** What an attempt did, as the updater records it. */
export interface Attempt {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  /** The updater's process, while the attempt is under way; 0 while it is only accepted. */
  readonly pid: number;
  readonly started_at: string;
  /**
   * `accepted`: the service took the person's Update and is starting the updater, which takes the
   * attempt over by its ID. Then the updater's own phases.
   */
  readonly phase: "accepted" | "downloading" | "updating" | "done";
  /** Once done: updated, or failed with the updater's own words. */
  readonly outcome?: "updated" | "failed";
  readonly message?: string;
  /** Once updated: how many spaces were not usable at the end. */
  readonly attention?: number;
}

/** An attempt as the page shows it. */
export type AttemptView =
  | { readonly state: "downloading" | "updating"; readonly id: string; readonly to: string }
  | {
      readonly state: "updated";
      readonly id: string;
      readonly from: string;
      readonly to: string;
      /** Spaces that were not usable at the end; 0 when all were. */
      readonly attention: number;
    }
  | {
      readonly state: "failed";
      readonly id: string;
      readonly to: string;
      /** The updater's own words; for an attempt that was cut off, what to run. */
      readonly message: string;
    };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Writes the attempt, owner-only, replacing the one before in one rename. */
export function writeAttempt(state: string, attempt: Attempt): void {
  atomicWrite(join(state, ATTEMPT_FILE), `${JSON.stringify(attempt)}\n`, 0o600);
}

/** The latest attempt, or undefined when there is none or the file is not one. */
export function readAttempt(state: string): Attempt | undefined {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(join(state, ATTEMPT_FILE), "utf8"));
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { id, from, to, pid, started_at: started, phase, outcome, message, attention } = value;
  if (
    typeof id !== "string" ||
    typeof from !== "string" ||
    typeof to !== "string" ||
    typeof pid !== "number" ||
    typeof started !== "string" ||
    (phase !== "accepted" && phase !== "downloading" && phase !== "updating" && phase !== "done")
  ) {
    return undefined;
  }
  return {
    id,
    from,
    to,
    pid,
    started_at: started,
    phase,
    ...(outcome === "updated" || outcome === "failed" ? { outcome } : {}),
    ...(typeof message === "string" ? { message } : {}),
    ...(typeof attention === "number" ? { attention } : {}),
  };
}

/** What the install shows now, for an attempt whose updater no longer runs. */
export interface InstallNow {
  /** Whether the updater's process still runs. */
  readonly running: (pid: number) => boolean;
  /** An update journal waits for its repair. */
  readonly journal: boolean;
  /** The version `current` names. */
  readonly current: string | undefined;
  /** The command that finishes an update that was cut off. */
  readonly repair: string;
  /** Now, in milliseconds. */
  readonly at: number;
}

/** How long an accepted attempt waits for its updater to take it over before it did not start. */
export const STARTING_MS = 60_000;

/** The attempt as the page shows it, with one that was cut off judged by the install now. */
export function viewAttempt(attempt: Attempt, now: InstallNow): AttemptView {
  const { id, from, to } = attempt;
  if (attempt.phase === "done") {
    return attempt.outcome === "updated"
      ? { state: "updated", id, from, to, attention: attempt.attention ?? 0 }
      : { state: "failed", id, to, message: attempt.message ?? "The update did not finish." };
  }
  if (attempt.phase === "accepted") {
    return now.at - Date.parse(attempt.started_at) <= STARTING_MS
      ? { state: "downloading", id, to }
      : {
          state: "failed",
          id,
          to,
          message: `The update to ${to} did not start. To update: ${now.repair}`,
        };
  }
  if (now.running(attempt.pid)) return { state: attempt.phase, id, to };
  if (now.journal) {
    return {
      state: "failed",
      id,
      to,
      message: `The update to ${to} was cut off. To finish it: ${now.repair}`,
    };
  }
  return now.current === to
    ? { state: "updated", id, from, to, attention: 0 }
    : {
        state: "failed",
        id,
        to,
        message: `The update to ${to} did not finish. You are still on ${now.current ?? from}.`,
      };
}

/** Whether process `pid` runs (a signal 0 reaches it, or it is another account's). */
export function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * The end of an attempt the updater never took over (`ttasks update --attempt <id>` that stopped
 * before its first record: no network, nothing newer, a refusal): recorded against its ID in the
 * updater's own words, so the page shows why and a later look does not find an older attempt.
 */
export function settleAttempt(state: string, id: string, message: string): void {
  const attempt = readAttempt(state);
  if (attempt?.id !== id || attempt.phase !== "accepted") return;
  writeAttempt(state, { ...attempt, phase: "done", outcome: "failed", message });
}
