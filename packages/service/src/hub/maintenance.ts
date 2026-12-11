// A space's backup upkeep, in a worker thread of its own for each run
// (maintenance-entry.ts): the main thread holds no SQLite connection, and a backup of a
// large space takes a while. A run removes backup leftovers, takes the daily backup when one is
// due and applies retention, in that order.
//
// Leftovers are removed only in a backups folder this service alone writes: a
// leftover looks exactly like the files of a backup in progress, and only one cleaner per folder
// closes the window the age rule leaves. That is the default `<backups>/<space ID>`, while this
// service holds the space's writer.lock: every backup of the space is taken by its writer's
// service (a migration's barrier, the daily one, a manual one through the service). A
// machine-local `backup.dir` can be shared with other spaces, state folders and machines, so it is
// listed and kept by retention, never cleaned automatically.
import { Worker } from "node:worker_threads";
import type { Id } from "@ttasks/storage";

/** What one run does. Content-free: a folder, an ID, numbers. */
export interface MaintenanceJob {
  readonly folder: string;
  readonly spaceId: Id<"sp">;
  /**
   * The served copy's incarnation: its history is the one whose daily backup is due, and whose
   * trial restore the report gives (storage's backupHistories).
   */
  readonly incarnation: Id<"ai">;
  /**
  /** The folder the space's backups are written to, read from and cleaned. */
  readonly backupDir: string;
  /** Remove leftovers: only in a folder this service alone writes (above). */
  readonly cleanup: boolean;
  /** The service's start: a daily backup over 24 hours old is due at once. */
  readonly atStart: boolean;
  readonly now: number;
  /** Minutes east of UTC at `now`. */
  readonly utcOffsetMinutes: number;
}

export interface MaintenanceReport {
  readonly leftovers: number;
  /**
   * `away`: the backups folder this machine set for the space is not there (a drive that is not
   * connected, a folder moved), and nothing else was done.
   */
  readonly backup: "taken" | "not_due" | "away";
  readonly removed: number;
  /** Backups newer than the newest that restores which do not restore, or are no longer whole. */
  readonly unverified: number;
  /** The backup found the space's search index damaged: the space's writer repairs it. */
  readonly searchIndexDamaged?: true;
  /** Retention ran and trial restored the newest backups, until one passed. */
  readonly checked?: true;
  /** When the newest backup that passed was made, when one did. */
  readonly verifiedAt?: number;
  /**
   * The trial restore of a backup newer than any that passed stopped for a reason that is not the
   * backup's, with its code (none for a bug): nothing older counts as the newest that restores,
   * and nothing was removed.
   */
  readonly unchecked?: { readonly code?: string };
  /** The files the newest backup found neither the space nor its backups hold, by their names. */
  readonly lostFiles?: readonly string[];
}

export type MaintenanceReply =
  | { readonly ok: true; readonly report: MaintenanceReport }
  | { readonly ok: false; readonly code?: string; readonly causeCode?: string };

/** A failed run: only its code, which the log takes from a closed list. */
export class MaintenanceFailed extends Error {
  override readonly name = "MaintenanceFailed";
  readonly code: string | undefined;
  /** The runner was stopped (the service drains): not a failure of the space. */
  readonly stopped: boolean;
  /** What a BACKUP_FAILED wraps: STORAGE_CORRUPT has the live database checked. */
  readonly causeCode: string | undefined;
  constructor(code: string | undefined, stopped = false, causeCode?: string) {
    super("The space's maintenance failed");
    this.code = code;
    this.stopped = stopped;
    this.causeCode = causeCode;
  }
}

const ENTRY = new URL("./maintenance-entry.ts", import.meta.url);

/** Runs maintenance jobs, each in its own worker thread, and stops those still running. */
export class Maintenance {
  readonly #running = new Set<Worker>();
  #stopped = false;

  /**
   * One run. Rejects with MaintenanceFailed, or when the runner is stopped meanwhile. `signal` ends
   * the run's worker: it is gone once the promise settles, so nothing of it outlives the lock.
   */
  run(job: MaintenanceJob, signal?: AbortSignal): Promise<MaintenanceReport> {
    if (this.#stopped || signal?.aborted === true) {
      return Promise.reject(new MaintenanceFailed(undefined, true));
    }
    const worker = new Worker(ENTRY, { workerData: job });
    this.#running.add(worker);
    signal?.addEventListener("abort", () => void worker.terminate(), { once: true });
    return new Promise<MaintenanceReport>((resolve, reject) => {
      let settled = false;
      const settle = (): void => {
        settled = true;
        this.#running.delete(worker);
      };
      worker.once("message", (reply: MaintenanceReply) => {
        settle();
        if (reply.ok) resolve(reply.report);
        else reject(new MaintenanceFailed(reply.code, false, reply.causeCode));
        void worker.terminate();
      });
      worker.once("error", () => {
        if (settled) return;
        settle();
        reject(new MaintenanceFailed("STORAGE_WORKER_FAILED"));
      });
      worker.once("exit", () => {
        if (settled) return;
        settle();
        reject(new MaintenanceFailed(undefined, this.#stopped || signal?.aborted === true));
      });
    });
  }

  /**
   * Ends every run still going. A backup cut off leaves temporary files, which the next run's
   * leftover removal takes once they are an hour old.
   */
  async stop(): Promise<void> {
    this.#stopped = true;
    await Promise.all([...this.#running].map((worker) => worker.terminate()));
    this.#running.clear();
  }
}
