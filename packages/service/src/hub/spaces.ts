// The spaces a service hosts and their start-up sequence.
//
// Each registered space has its own storage worker, which opens the space's writer through
// openSpaceWriter. Storage takes the space's writer.lock there, writes
// writer.json beside it and holds the lock for the writer's life (storage's writer-lock.ts), so one
// writer per space holds across processes, services, state folders and OS accounts. The
// hub passes this start's instance and state folder for writer.json, and watches the lock.
//
// STARTUP, per space, in this order:
// 1. finishInterruptedRestore: a restore in place or a recovery that a crash interrupted is
//    completed before anything opens the space. It acts only on the folder's own swap (the folders
//    named after it beside it), never on the space inside, so it runs whatever the entry's ID says.
// 2. openSpaceWriter with this machine, the entry's space ID, the machine-local backup folder
//    (space-settings.ts) and the holder facts. Storage reads the folder's space read-only first
//    (space.json and the database, which must agree): a folder that holds another space than the
//    entry names is refused (UnexpectedSpace) before anything is claimed, locked or written, so
//    no registration, migration, backup or leftovers cleanup touches it: unavailable(other_space).
//    Under the lock, phase 1 must still read the space the probe read (SPACE_CHANGED otherwise). A
//    space at an older revision is migrated on the writer's own connection, under its claim and
//    its lock, behind a verified barrier backup. The refusals become states. A space is served
//    read-only only at this build's format, whose columns this build's reads name: at an older
//    one, a state below that would be read_only is unavailable for the same reason, with its words
//    and way out, until its upgrade runs (#servedAsRead).
//    - a failed migration (BACKUP_FAILED, BUNDLE_LIMIT_EXCEEDED, MIGRATION_FAILED, SPACE_CHANGED):
//      unavailable(migration_failed), its code in status. The failure is recorded in the space's settings (space-settings.ts `failed_migrations`):
//      this build, and the state of the database it was tried on (revision, epoch, incarnation,
//      last_seq), as storage reports it;
//    - a backup restored into a new folder (SPACE_READ_ONLY_COPY): read_only(read_only_copy) until
//      a person claims it (claim());
//    - an older revision whose authority is another machine (SPACE_NEEDS_MIGRATION):
//      unavailable(not_authority) until a claim makes it this machine's;
//    - another process's lock: unavailable(locked_elsewhere), the holder from writer.json in
//      status (never in the log); a database file with a second name: unavailable(linked_database);
//    - a migration has no bound: once the worker says it migrates, the open waits for it, so a
//      large space's honest migration finishes and the space is served when it has, without a
//      restart. Stopping the service ends it, and its one transaction rolls back.
//    - any other open past its bound (SPACE_OPEN_TIMEOUT_MS): its worker is stopped first, within
//      the close's bound, and only then is the space read again, in a new worker. Still at an
//      older revision, it was not changed (a migration is one transaction):
//      unavailable(migration_failed), code ETIMEDOUT, and its next open tries again (a timeout is no failed migration and records none). At the build's revision, a
//      migration the stopped open began committed: the writer opens again, once, in the new
//      worker. A worker that does not stop in time is unavailable(open_failed), and no reader is
//      served.
//    A writer whose authority is another machine opens and refuses every write (SPACE_READ_ONLY,
//    `not_authority`), so that space is read_only(not_authority) too, never `open`. The reader a
//    read-only state opens must hold the entry's space too, or the space is unavailable(other_space).
//
//    A failed migration is not tried again by itself. Before the writer, when the
//    space's settings record a failure of THIS build, a reader reads the state of the database:
//    when it is a recorded state, at an older revision, the space is unavailable(migration_failed)
//    with the recorded code and a message that says so, and nothing is opened for writing,
//    backed up or written. The migration is tried again, each time behind its own new barrier
//    backup, when something changed that could change the outcome: another build, another state of
//    the database (a restore, another writer), or the person asking (`ttasks space open
//    --retry-migration`, open() with `retryMigration`). A successful migration and a restore in
//    place forget the failures. So barrier backups are bounded by acts: one per build that tries,
//    per state of the database, and per retry the person asks for.
// 3. Once open as this machine's: one maintenance run (maintenance.ts): leftovers in the space's
//    backups folder, the daily backup when due, retention. Then a check every hour whether the
//    next daily backup is due. And the readable files (view-files.ts) in a worker of their own, into
//    the space's `view/`, until the space closes: a close stops them first. `ttasks view rebuild`
//    reaches them through rebuildView.
// The highest epoch this machine has seen for a space is recorded when its writer opens as the
// authority (space-settings.ts), and a claim or a restore in place goes above it.
//
// writer.lock is watched: deleted or replaced (Linux and macOS; Windows refuses both while
// it is held), another service could lock a new file and open the space while this one's writer,
// or an open in progress, still runs, and only the end of the process stops a worker for certain.
// So the manager reports the loss (`onLockLost`) and the service exits 70 at once (service.ts).
//
// ONE COPY AT A TIME. A restored copy keeps its original's space ID, so two folders on this machine
// can hold one space. Only one of them is served at a time: an open of a folder whose space another
// served folder holds is refused (restored.ts OtherCopyOpen), and at a start the copies of one space are opened
// one after another, the copy that last wrote first, the first that is served keeping the space and
// the others staying closed(other_copy_open). So a space's ID always names one folder while it is
// served, and nothing has to choose between copies.
//
// One space failing never stops the service. Every wait but a migration's is bounded. A
// close waits for an open in progress only up to its bound; an open still running then releases what it took when it
// ends, or the process exit does. The lock lives in the space's worker, beside the writer it
// guards, so a worker that hangs keeps both until the process exits.
import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CLI_NAME } from "@ttasks/brand";
import {
  backupShortWords,
  DATABASE_FILE,
  DEFAULT_DRIVER,
  encodeRevision,
  finishInterruptedRestore,
  FREE_DISK_SPACE,
  isId,
  readManifest,
  RANGES,
  SpaceLockedElsewhere,
  StorageError,
  StorageWorker,
  UnexpectedSpace,
  type Id,
  type LockedFile,
  type MachineInfo,
  type MissingFile,
  type SpaceWriterHandle,
  type WorkerConnection,
  type WriterHolder,
} from "@ttasks/storage";
import {
  watchOwnership,
  type OwnershipCheck,
  type OwnershipLoss,
  type OwnershipWatch,
} from "./lock.ts";
import type { Logger, SpaceReason } from "./log.ts";
import { BackupWatch, type BackupTroubleView } from "./backup-health.ts";
import { MaintenanceFailed, type Maintenance, type MaintenanceReport } from "./maintenance.ts";
import { BUILD } from "./build.ts";
import { FilesRunner, refreshNames, type FilesRefreshed, type RefreshBy } from "./view-files.ts";
import {
  clearFailedMigrations,
  failedOn,
  knownEpochs,
  filesRecordOf,
  readSpaceSettings,
  recordFailedMigration,
  recordMigration,
  recordSeen,
  recordSyncedConfirmed,
  recordWriterFolder,
  backupsFolderOf,
  missingFolderOf,
  readyBackupsFolder,
  type BackupRoots,
  type BuildIdentity,
  type FailedMigration,
  type LastMigration,
  type SpaceBackups,
  type SpaceSettings,
} from "./space-settings.ts";
import {
  checkFolder,
  folderMessage,
  isUnchecked,
  UNCHECKED,
  type FolderCheck,
  type SyncHost,
} from "./sync-folders.ts";
import { OtherCopyOpen, restoredOf, type Restored } from "./restored.ts";
import {
  claimable,
  DAMAGED_ELSEWHERE,
  DAMAGED_REFUSAL,
  pageWayOf,
  wayOutOf,
  type PageWay,
  type Reader,
} from "./space-ways.ts";
import { realSyncHost } from "./sync-host.ts";
import { readOnly, type ServedSpace } from "../ops/index.ts";
import { readSpace } from "../ops/read.ts";
import { bounded, Timeout, within } from "./wait.ts";

export {
  WRITER_HOLDER_FILE as WRITER_FILE,
  WRITER_LOCK_FILE as WRITER_LOCK,
} from "@ttasks/storage";
export { readWriterHolder as readHolder } from "@ttasks/storage";

/** A space's open, its writer and a migration included, gets this long. */
export const SPACE_OPEN_TIMEOUT_MS = 30_000;
/** A space's close gets this long. A close that does not finish keeps the worker, and its lock. */
const SPACE_CLOSE_TIMEOUT_MS = 10_000;
/** How often an open space checks whether its next daily backup is due (after 03:00). */
const DAILY_CHECK_MS = 3_600_000;
/** A space's readable files get this long to end their pass when it closes, then they are stopped. */
const PROJECTION_STOP_MS = 5_000;

/** One registered space (`[[spaces]]`): its folder opens only as the space `id` names. */
export interface SpaceEntry {
  readonly id: Id<"sp">;
  readonly path: string;
  /** False: the person closed it (`enabled = false`). It is listed, closed, until opened again. */
  readonly enabled?: boolean;
}

/**
 * The states, and `read_only`: the space is served, at its revision, but takes no write, for
 * the reason given (a read-only copy, another machine's space, a failed migration).
 */
type SpaceState = "opening" | "open" | "read_only" | "unavailable" | "closing" | "closed";

/**
 * Names the copy a space is served from: its folder, its authority and its restore mark. It stays
 * the same across a restart and a close and open of the same folder, and changes with a claim, a
 * restore in place, another restore into the folder or another folder. A page sends it back with
 * each call, so a tab never writes into a copy it did not load.
 */
function copyToken(
  folder: string,
  epoch: number,
  incarnation: string,
  restored: Restored | undefined,
): string {
  return createHash("sha256")
    .update([canonicalFolder(folder), String(epoch), incarnation, restored?.at ?? ""].join("\0"))
    .digest("hex")
    .slice(0, 24);
}

export interface SpaceView {
  /** The entry's index in the registered list. */
  readonly entry: number;
  /**
   * The space the entry names, which its folder opens only as: in described(), for
   * people and the space verbs, also before the space has been served.
   */
  readonly registered?: Id<"sp">;
  /** The space's ID as read from the folder, once it has been served. */
  readonly id?: Id<"sp">;
  /** The space's name and reference prefix, once it is served. For people, never the log. */
  readonly name?: string;
  readonly ref_prefix?: string;
  readonly state: SpaceState;
  /** `ttasks space forget` took it off the list: kept only so other entries keep their index. */
  readonly forgotten?: true;
  readonly reason?: SpaceReason;
  /** The storage code behind a read-only or unavailable state, when there is one. */
  readonly code?: string;
  /** Who holds the space's writer.lock, from its writer.json. For status, never for the log. */
  readonly holder?: WriterHolder;
  /**
   * Why the space is read-only or unavailable and what to run, for people, never the log: the
   * words of its folder check or failed migration (the revisions, the cause's code, that the data
   * is unchanged, the barrier backup's name and how it is tried again), else its way out
   * (space-ways.ts). It names no path and no content.
   */
  readonly message?: string;
  /**
   * The barrier backup of the migration that left the space read-only by failing, which `message`
   * names too: for a program that reads status. None for a migration stopped by the open's bound.
   */
  readonly migration_backup?: string;
  /**
   * The newest migration this machine ran on the space, with the backup from just before it, and
   * whether that backup is still in the space's backups folder: in described(), for people.
   */
  readonly migrated?: LastMigration & { readonly backup_listed?: boolean };
  /** Where the space's backups are written: in described(), for people. */
  readonly backups_folder?: string;
  /** An open space whose backups are not working: what happened and what to do. */
  readonly backup?: BackupTroubleView;
  /**
   * An open space's files that neither it nor its backups hold, by their notes' names, as its
   * newest backup found them.
   */
  readonly lost_files?: readonly string[];
  /** A restored copy that is not claimed: its own record, whatever its state's reason. */
  readonly restored?: Restored;
  /** What the folder check found, when it found a sync client or a network file system. */
  readonly folder_check?: {
    readonly verdict: "synced" | "network";
    readonly provider?: string;
    readonly fs?: string;
    readonly conflicts?: readonly string[];
  };
}

export interface SpaceManagerOptions {
  readonly machine: MachineInfo;
  /** This start's instance ID, for writer.json. */
  readonly instance: string;
  /** The canonical state folder, for writer.json. */
  readonly stateDir: string;
  /** The state folder, for the machine-local space settings (space-settings.ts). */
  readonly settingsDir: string;
  /** This computer's backups folders, as they are now (space-settings.ts BackupRoots). */
  readonly backupRoots: () => BackupRoots;
  readonly log: Logger;
  readonly startWorker?: () => Promise<StorageWorker>;
  readonly openTimeoutMs?: number;
  readonly closeTimeoutMs?: number;
  /** How often each writer.lock's identity is checked besides change notifications. */
  readonly ownershipCheckMs?: number;
  /**
   * A space's writer.lock was deleted or replaced. The service ends the process with 70:
   * nothing short of that stops a worker that may still write.
   */
  readonly onLockLost: (entry: number, what: OwnershipLoss, via: OwnershipCheck) => void;
  /** The backup upkeep (maintenance.ts). Without it, no space is maintained. */
  readonly maintenance?: Maintenance;
  /**
   * Whether each space open as this machine's keeps its readable files in a worker of their own.
   * Default false: tests that look at a space's folder.
   */
  readonly projection?: boolean;
  readonly now?: () => Date;
  /** A path as the person reads it, the home as `~` (paths.ts shownPath). Default: as it is. */
  readonly shownPath?: (path: string) => string;
  /**
   * Where the synced-folder check reads its facts (sync-folders.ts). Default: this machine
   * (sync-host.ts). Tests pass fixtures.
   */
  readonly syncHost?: SyncHost;
  /**
   * When a folder the check could not see is checked again, each delay after the last look.
   * Default: RECHECK_DELAYS_MS.
   */
  readonly recheckDelaysMs?: readonly number[];
  /**
   * This build, which a failed migration's record names: another build tries the migration again.
   * Default: BUILD. Tests pass others.
   */
  readonly build?: BuildIdentity;
  /**
   * Runs at every open of a space as this machine's, before it is served: ends the runs and
   * launches the space holds open from before its last claim or restore in place, which a backup
   * brought back. A failure leaves the space unavailable, so no copy is served writable with them.
   */
  readonly settle?: (space: OpeningSpace) => Promise<void>;
  /**
   * Runs at the open that follows a claim: the projects' and tasks' folders the former owner had
   * come along where they are folders here too (claimed-folders.ts).
   */
  readonly claimed?: (space: OpeningSpace, budgetMs: number) => Promise<KeptFolders>;
}

/** A claim's folders: those that came along, and those that are not folders on this computer. */
export interface KeptFolders {
  readonly kept: number;
  readonly notHere: number;
}

/** A space opening as this machine's, its writer and reader open, not served yet. */
export interface OpeningSpace {
  readonly id: Id<"sp">;
  readonly writer: SpaceWriterHandle;
  readonly reader: WorkerConnection;
}

/**
 * A folder check that could not see (a slow start of the system, a tool that did not answer) is
 * tried again by itself after these delays, so a local folder does not stay read-only until the
 * person acts.
 */
const RECHECK_DELAYS_MS: readonly number[] = [5_000, 20_000, 60_000, 300_000];

/** How a person has a failed migration tried again now: `space/open`'s option. */
export const RETRY_MIGRATION = `${CLI_NAME} space open <folder> --retry-migration`;

/**
 * What the words of a space that waits for its upgrade end with: on the command line how to try it
 * now. The page has Try the upgrade again below them.
 */
/** What a recorded failure's words add: this build does not try that state again by itself. */
const AFTER_UPDATE = " It is tried again after an update.";

const TRY_NOW: Readonly<Record<Reader, string>> = {
  cli: ` To try the upgrade again now: ${RETRY_MIGRATION}.`,
  page: "",
};

/**
 * A folder's canonical form, the key of a confirmation that it is excluded from sync: its
 * real path, in lower case on Windows and macOS, whose file systems ignore case.
 */
export function canonicalFolder(
  path: string,
  platform: NodeJS.Platform = process.platform,
): string {
  let real: string;
  try {
    real = realpathSync.native(path);
  } catch {
    real = resolve(path);
  }
  return platform === "win32" || platform === "darwin" ? real.toLowerCase() : real;
}

/** The read-only state a refused writer's open leaves the space in, at this build's format. */
const READ_ONLY_REFUSALS: Readonly<Record<string, SpaceReason>> = {
  SPACE_READ_ONLY_COPY: "read_only_copy",
  SPACE_NEEDS_MIGRATION: "not_authority",
  BACKUP_FAILED: "migration_failed",
  BUNDLE_LIMIT_EXCEEDED: "migration_failed",
  MIGRATION_FAILED: "migration_failed",
  SPACE_CHANGED: "migration_failed",
};

/** The code of an open that ran past its bound (wait.ts Timeout). */
const OPEN_TIMED_OUT = "ETIMEDOUT";

/**
 * The words for an upgrade the open's bound stopped (#afterTimeout), once the stopped worker has
 * ended and the space is still at its older format. Whether the upgrade had begun is not known
 * here, so they say only what is. A timeout records no failure: the next open tries again.
 */
const TIMED_OUT =
  "This space waits for its upgrade: it did not finish opening in time, and nothing in it changed.";

/**
 * An upgrade this build tried on this state of the database before, which failed, and which is
 * not tried again by itself. Only its code and its backup are recorded, so the words do not guess
 * the first cause. No path, no content.
 */
const notTriedMessage = (failure: FailedMigration): string =>
  `This space waits for its upgrade: it failed with this version before (${failure.code}), so ` +
  "it was not tried again." +
  (failure.backup === undefined ? "" : ` The backup from just before it is ${failure.backup}.`);

const reasonFor = (error: unknown): SpaceReason => {
  // Before the codes: SPACE_ID_MISMATCH on its own is a space.json that names another space.
  if (error instanceof UnexpectedSpace) return "other_space";
  if (!(error instanceof StorageError)) return "open_failed";
  switch (error.code) {
    case "SPACE_NOT_FOUND":
      return "missing";
    case "SPACE_TOO_NEW":
      return "format_too_new";
    case "SPACE_VERSION_UNKNOWN":
      return "format_too_old";
    case "SPACE_LOCKED_ELSEWHERE":
    case "SPACE_WRITER_TAKEN":
      return "locked_elsewhere";
    case "SPACE_DATABASE_LINKED":
      return "linked_database";
    case "SPACE_NEEDS_RECOVERY":
      return "needs_recovery";
    default:
      return "open_failed";
  }
};

/** SQLite named damage, itself or as the cause of a failure (a backup's, an upgrade's). */
const isCorrupt = (error: unknown): boolean =>
  error instanceof StorageError &&
  (error.code === "STORAGE_CORRUPT" || error.causeCode === "STORAGE_CORRUPT");

const codeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
};

/** Whether the space closes. A function, so a check after an await reads the field again. */
const closing = (space: { readonly stopping: boolean }): boolean => space.stopping;

const isDirectory = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

class Hosted {
  state: SpaceState = "opening";
  id: Id<"sp"> | undefined;
  /** The space's name and reference prefix, read once it is served. For people, never the log. */
  name: string | undefined;
  refPrefix: string | undefined;
  reason: SpaceReason | undefined;
  code: string | undefined;
  holder: WriterHolder | undefined;
  worker: StorageWorker | undefined;
  writer: SpaceWriterHandle | undefined;
  /** A read-only space's reader, at its revision. */
  reader: WorkerConnection | undefined;
  /** Its restore mark, read with its name once it is served: a restored copy not claimed. */
  restored: Restored | undefined;
  /** The copy it is served as (copyToken), once it is served. */
  copy: string | undefined;
  /**
   * The served copy's incarnation, once it is served: the history its backups belong to
   * (storage's backupHistories).
   */
  incarnation: Id<"ai"> | undefined;
  /** The backups folder of the space's last open, which an upgrade's backup went to. */
  upgradeFolder: string | undefined;
  /** The readable files' worker while the space is open as this machine's. */
  projection: FilesRunner | undefined;
  /** When a pass last found the space's readable files all in place. */
  filesAt: number | undefined;
  /** The hourly check whether the next daily backup is due. */
  daily: NodeJS.Timeout | undefined;
  /** The next look at a folder the check could not see (#recheck). */
  recheck: NodeJS.Timeout | undefined;
  /**
   * The delay the next recheck takes: a reopen after a look that saw a local folder goes on with
   * the delays left, so a check that answers differently each time does not start them over.
   */
  recheckNext = 0;
  /** Counts a person's closes, which an open the service begins by itself must not undo. */
  closes = 0;
  /** The maintenance run in progress, and what ends it. */
  maintaining: Promise<void> | undefined;
  stopMaintaining: AbortController | undefined;
  /** Whether the space's backups work, as its upkeep and the person's backups last found. */
  readonly backups = new BackupWatch();
  /** A restore in place or a claim through the manager, in progress. */
  replacing: Promise<unknown> | undefined;
  /**
   * What did not end within a close's bound: a worker that did not close, or an open that kept
   * running. Each leaves once it has ended. Kept across reset(): it belongs to the folder, not to
   * one open.
   */
  readonly #hung = new Set<Promise<void>>();
  /** Counts the opens begun since the entry was made, so a late release knows whether it is its. */
  attempt = 0;
  /** The space closes: an open in progress releases what it took at its next step. */
  stopping = false;
  /** writer.lock was found deleted or replaced, and reported. */
  lost = false;
  /**
   * `ttasks space forget`: the entry stays in the list so the other entries keep their index, but no
   * one sees or names it until its folder is opened again.
   */
  forgotten = false;
  /** The open in progress: what a close waits for. */
  busy: Promise<void> | undefined;
  /** The close, once one has begun. */
  closing: Promise<void> | undefined;
  /** What the folder check found, when it is not a local folder. */
  check: FolderCheck | undefined;
  /**
   * Why a read-only space is read-only, for people: in the words, or a failed migration's
   * message. Never the log.
   */
  message: string | undefined;
  /** `message` is a recorded failed migration's: when it is tried again follows it. */
  triedAgain = false;
  /** The barrier backup of the failed migration that holds the space back, which `message` names. */
  migrationBackup: string | undefined;
  /** A claim just committed: the open that follows brings the former owner's folders along. */
  claimedNow = false;
  /**
   * A check of the live database answered something other than ok. Kept across reset(): the file
   * stays damaged until a restore in place replaces it, so a reopen serves it read-only at once.
   */
  damaged = false;
  /** This open's database had its full check after an error that named damage: once per open. */
  suspected = false;
  /** What the open after the last claim did with the former owner's folders. */
  keptFolders: KeptFolders | undefined;
  readonly index: number;
  readonly folder: string;
  /**
   * The space the entry names: the folder opens only as this space. A create or a restore that
   * makes a new space in the folder of an entry that serves nothing names that space from then on.
   */
  registered: Id<"sp">;

  constructor(index: number, folder: string, registered: Id<"sp">) {
    this.index = index;
    this.folder = folder;
    this.registered = registered;
  }

  /** A worker or an open of this space may still hold its database and its lock. */
  get stuck(): boolean {
    return this.#hung.size > 0;
  }

  /**
   * `ending` did not end within its bound: the space stays stuck until it resolves. A rejection
   * proves nothing ended, so it keeps the space stuck until the process exits.
   */
  hold(ending: Promise<unknown>): void {
    const entry: Promise<void> = ending.then(
      () => {
        this.#hung.delete(entry);
      },
      () => new Promise<never>(() => undefined),
    );
    this.#hung.add(entry);
  }

  /** Resolves once nothing is stuck. Callers bound the wait. */
  async unstuck(): Promise<void> {
    while (this.#hung.size > 0) await Promise.race(this.#hung);
  }

  /** Back to a new open's start, after a close (a restore in place or a claim). */
  reset(): void {
    this.attempt += 1;
    this.state = "opening";
    this.id = undefined;
    this.name = undefined;
    this.refPrefix = undefined;
    this.reason = undefined;
    this.code = undefined;
    this.holder = undefined;
    this.stopping = false;
    this.lost = false;
    this.busy = undefined;
    this.closing = undefined;
    this.check = undefined;
    this.message = undefined;
    this.triedAgain = false;
    this.migrationBackup = undefined;
    this.restored = undefined;
    this.copy = undefined;
    this.incarnation = undefined;
    this.filesAt = undefined;
    this.suspected = false;
    this.backups.reset();
  }

  /**
   * Whether the folder holds its space on this service now, or is about to: served, opening, or
   * closing, or in a change (a restore in place, a claim, a recheck) that opens it again.
   */
  holds(): boolean {
    if (this.forgotten) return false;
    if (this.replacing !== undefined) return true;
    switch (this.state) {
      case "open":
      case "read_only":
      case "closing":
        return true;
      case "opening":
        return this.busy !== undefined;
      default:
        return false;
    }
  }

  /** What a person reads about the state: its own message, else its way out (space-ways.ts). */
  shown(reader: Reader = "cli"): string | undefined {
    if (this.message === undefined) return wayOutOf(this.state, this.reason, reader);
    if (this.reason !== "migration_failed") return this.message;
    return `${this.message}${this.triedAgain ? AFTER_UPDATE : ""}${TRY_NOW[reader]}`;
  }

  /** The page's button for the state: none where its own words name a way the page lacks. */
  pageWay(): PageWay | undefined {
    return pageWayOf(this.state, this.reason, this.message === undefined);
  }

  view(): SpaceView {
    const check = this.check;
    const message = this.shown();
    const backup = this.state === "open" ? this.backups.view() : undefined;
    const lost = this.state === "open" ? this.backups.lost() : [];
    return {
      entry: this.index,
      state: this.state,
      ...(this.forgotten ? { forgotten: true } : {}),
      ...(this.id === undefined ? {} : { id: this.id }),
      ...(this.reason === undefined ? {} : { reason: this.reason }),
      ...(this.code === undefined ? {} : { code: this.code }),
      ...(this.holder === undefined ? {} : { holder: this.holder }),
      ...(message === undefined ? {} : { message }),
      ...(this.migrationBackup === undefined ? {} : { migration_backup: this.migrationBackup }),
      ...(backup === undefined ? {} : { backup }),
      ...(lost.length === 0 ? {} : { lost_files: lost }),
      ...(this.restored === undefined ? {} : { restored: this.restored }),
      ...(check === undefined || check.verdict === "local"
        ? {}
        : {
            folder_check: {
              verdict: check.verdict,
              ...(check.provider === undefined ? {} : { provider: check.provider }),
              ...(check.fs === undefined ? {} : { fs: check.fs }),
              ...(check.conflicts.length === 0 ? {} : { conflicts: check.conflicts }),
            },
          }),
    };
  }
}

/** What a restore in place or a claim through the manager reports. Content-free. */
export interface SpaceChange {
  readonly epoch: number;
  readonly incarnation: Id<"ai">;
}

export class SpaceManager {
  readonly #options: SpaceManagerOptions;
  readonly #spaces: Hosted[] = [];
  readonly #startWorker: () => Promise<StorageWorker>;
  /** The service drains: nothing opens again. */
  #draining = false;
  /** Each worker's writer.lock watch, from its onLock until it is known to have let go. */
  readonly #watches = new Map<StorageWorker, OwnershipWatch>();
  readonly #syncHost: SyncHost;

  constructor(options: SpaceManagerOptions) {
    this.#options = options;
    this.#startWorker =
      options.startWorker ??
      (() =>
        StorageWorker.start({
          driver: DEFAULT_DRIVER,
          onSlow: ({ kind, waitedMs, ranMs }) => {
            options.log.log("space.slow_call", { kind, waited_ms: waitedMs, ran_ms: ranMs });
          },
        }));
    this.#syncHost = options.syncHost ?? realSyncHost();
  }

  /** The synced-folder check of `folder`, for the space verbs' destinations too. */
  checkFolder(folder: string): Promise<FolderCheck> {
    return checkFolder(folder, this.#syncHost);
  }

  /**
   * Registers every entry and opens the enabled ones. Resolves when each is open,
   * read-only or unavailable, and never rejects: an open that fails in an unforeseen way leaves its
   * space unavailable(open_failed). An entry the person closed (`enabled = false`) is listed,
   * closed, and opens again on `space open`. Spaces open in parallel; copies of one space (one ID)
   * are tried one after another, never the one that happens to be faster first: the copy that last
   * opened as this machine's writer (#writerFirst), then the others in the entries' order. The
   * first that is served is the space, and the others stay closed(other_copy_open) (#begin): the
   * copy the person last wrote to, also when an original is listed before a claimed copy.
   */
  async openAll(entries: readonly SpaceEntry[]): Promise<void> {
    const start = this.#spaces.length;
    const hosted = entries.map((entry, i) => new Hosted(start + i, resolve(entry.path), entry.id));
    this.#spaces.push(...hosted);
    const copies = new Map<Id<"sp">, Hosted[]>();
    hosted.forEach((space, i) => {
      if (entries[i]?.enabled === false) {
        space.state = "closed";
        space.name = this.#nameInFolder(space);
        return;
      }
      const group = copies.get(space.registered);
      if (group === undefined) copies.set(space.registered, [space]);
      else group.push(space);
    });
    await Promise.all(
      [...copies.entries()].map(async ([id, group]) => {
        const first = group.length > 1 ? this.#writerFirst(id, group) : undefined;
        const ordered = first === undefined ? group : [first, ...group.filter((s) => s !== first)];
        for (const space of ordered) {
          // Closed while it waited for the copy before it, opened by a verb meanwhile, or the
          // service drains: not opened here.
          if (space.stopping || space.busy !== undefined || this.#draining) continue;
          await this.#begin(space);
        }
      }),
    );
  }

  list(): SpaceView[] {
    return this.#spaces.map((space) => space.view());
  }

  /** list() with the ID each entry names and each served space's name, from memory alone. */
  named(): SpaceView[] {
    return this.#spaces.map((space) => ({
      ...space.view(),
      registered: space.registered,
      ...(space.name === undefined ? {} : { name: space.name }),
    }));
  }

  /**
   * list() with the ID each entry names and each served space's name and prefix, for people
   * (status, `ttasks space`).
   */
  described(): SpaceView[] {
    return this.#spaces.map((space) => {
      const settings = readSpaceSettings(this.#options.settingsDir, space.id ?? space.registered);
      const last = settings.lastMigration;
      const backups = this.#backupsOf(space.registered, settings);
      // The backup from before it is sent to only while it is there, data and sidecar: a person
      // may have removed it since.
      const at = last?.backup_folder;
      const found =
        at !== undefined &&
        last?.backup !== undefined &&
        existsSync(join(at, `${last.backup}.db.gz`)) &&
        existsSync(join(at, `${last.backup}.json`))
          ? at
          : undefined;
      const migrated =
        last?.backup === undefined
          ? last
          : {
              ...last,
              backup_listed: found !== undefined,
              ...(found === undefined ? {} : { backup_folder: found }),
            };
      return {
        ...space.view(),
        registered: space.registered,
        ...(space.name === undefined ? {} : { name: space.name }),
        ...(space.refPrefix === undefined ? {} : { ref_prefix: space.refPrefix }),
        ...(migrated === undefined ? {} : { migrated }),
        backups_folder: backups.dir,
      };
    });
  }

  /**
   * The spaces as the request path sees them (ops/handlers.ts): a writer while the space is open
   * as this machine's, a reader while it is served. A space closed for a moment by a change that
   * opens it again (a restore in place, a claim, a recheck) is opening: a call is told to retry,
   * and a page's feed waits for it.
   */
  served(): ServedSpace[] {
    return this.#spaces
      .filter((space) => !space.forgotten)
      .map((space) => {
        // A write to a damaged space is refused in one short line (agents, the phone).
        const message = space.reason === "damaged" ? DAMAGED_REFUSAL : space.shown();
        const pageMessage = space.shown("page");
        const pageWay = space.pageWay();
        const backup = space.view().backup;
        return {
          id: space.id,
          registered: space.registered,
          name: space.name,
          state:
            space.state === "closed" && space.replacing !== undefined ? "opening" : space.state,
          ...(space.reason === undefined ? {} : { reason: space.reason }),
          ...(message === undefined ? {} : { message }),
          ...(pageMessage === undefined ? {} : { pageMessage }),
          ...(pageWay === undefined ? {} : { pageWay }),
          ...(backup === undefined ? {} : { backup: backup.why }),
          writer: space.state === "open" ? space.writer : undefined,
          reader:
            (space.state === "open" || space.state === "read_only") && space.reader !== undefined
              ? space.reader
              : undefined,
          folder: space.folder,
          ...(space.restored === undefined ? {} : { restored: space.restored }),
          ...(space.copy === undefined ? {} : { copy: space.copy }),
        };
      });
  }

  /** The folder of a registered space, for the space verbs. */
  folderOf(entry: number): string {
    return this.#space(entry).folder;
  }

  /** A path as the person reads it: the home as `~`. */
  shown(path: string): string {
    return this.#options.shownPath?.(path) ?? path;
  }

  /**
   * The incarnation of the copy in the entry's folder, whose backups are its history: as served,
   * else as its space.json names it when that names the entry's space. Undefined when neither says.
   */
  /** The page's button for the entry's space now (space-ways.ts). */
  pageWay(entry: number): PageWay | undefined {
    return this.#space(entry).pageWay();
  }

  incarnationOf(entry: number): Id<"ai"> | undefined {
    const space = this.#space(entry);
    if (space.incarnation !== undefined) return space.incarnation;
    try {
      const read = readManifest(space.folder);
      return read.state === "present" && read.manifest?.space_id === space.registered
        ? read.manifest.authority.incarnation
        : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The copy in a registered space's folder (copyToken), as the list names it: what a close or a
   * claim from the page names. A claim checks on its own that it takes the space (`claimable`).
   */
  copyOf(entry: number): string | undefined {
    return this.#space(entry).copy;
  }

  /**
   * Serves the space at `path` (`ttasks space open`, `create`, `restore --to`): a folder already
   * registered opens again when it is closed or unavailable, a new one is added. Resolves with its
   * entry once the open has settled. Like a `[[spaces]]` entry, the entry opens only as one space:
   * `id` when the caller made the space and knows it, else the space the folder holds
   * now, which is the one the person named. The space verbs record the entry in machine.toml
   * (space-records.ts), so it opens again after a restart.
   *
   * `id` for a registered folder that serves nothing (closed or unavailable): a create or a restore
   * made a new space in that folder, which was not there before, so the entry names that space
   * from now on. An entry that serves a space is never re-pointed.
   *
   * `retryMigration` (the person's `--retry-migration`): a migration that failed
   * before is tried again at this open, behind a new barrier backup, also when this build failed
   * on this very state.
   *
   * A folder whose space another folder serves now is refused (OtherCopyOpen), and nothing of it is
   * registered or changed.
   */
  async open(
    path: string,
    id?: Id<"sp">,
    options: { readonly retryMigration?: boolean } = {},
  ): Promise<number> {
    if (this.#draining) throw new StorageError("STORAGE_MISUSE", "The service is stopping");
    const retry = options.retryMigration === true;
    const folder = resolve(path);
    const same = (other: string) =>
      process.platform === "win32" || process.platform === "darwin"
        ? other.toLowerCase() === folder.toLowerCase()
        : other === folder;
    const known = this.#spaces.find((space) => same(space.folder));
    if (known !== undefined) {
      if (!known.holds()) this.#refuseOtherCopy(id ?? known.registered, known);
      // A forgotten folder opened again is listed again, as any folder opened for the first time.
      known.forgotten = false;
      // A worker that has not ended yet may still hold the space: it gets one close's bound.
      if (known.stuck) await within(known.unstuck(), this.#closeMs);
      const free = () => known.replacing === undefined && !known.stuck;
      // An entry its last open left unavailable (its folder was gone, its drive not mounted, its
      // lock held elsewhere, its open or its upgrade failed) is tried again: closed first, which releases what
      // that open still held, so it opens from the start.
      if (known.state === "unavailable" && free()) await this.#close(known, this.#closeMs);
      if (id !== undefined && id !== known.registered) {
        if (known.state !== "closed" || !free()) throw new UnexpectedSpace();
        known.registered = id;
      }
      if (known.state === "closed" && free()) {
        known.reset();
        await this.#begin(known, retry);
        return known.index;
      }
      if ((known.state === "closed" || known.state === "unavailable") && known.stuck) {
        throw new StorageError("SPACE_WRITER_TAKEN", "The space's last worker has not closed");
      }
      if (known.busy !== undefined) await known.busy;
      // `space open` of the copy that writes: its record as the writer, which its open may not
      // have been able to write, is made again.
      if (known.state === "open" && known.id !== undefined) this.#recordWriter(known, known.id);
      return known.index;
    }
    const registered = id ?? (await this.#heldBy(folder));
    // Read again: the service may have begun to drain while the folder was read.
    if (this.#isDraining()) throw new StorageError("STORAGE_MISUSE", "The service is stopping");
    this.#refuseOtherCopy(registered, undefined);
    const space = new Hosted(this.#spaces.length, folder, registered);
    this.#spaces.push(space);
    await this.#begin(space, retry);
    return space.index;
  }

  /**
   * The space a folder holds now: space.json's ID, else the database's, read-only through a worker
   * of its own (the main thread holds no SQLite connection). The writer's open then checks that
   * the database holds this space before anything is claimed.
   */
  async #heldBy(folder: string): Promise<Id<"sp">> {
    const named = this.#settingsOf(folder).spaceId;
    if (named !== undefined) return named;
    const worker = await this.#startWorkerBounded();
    try {
      const { conn, info } = await bounded(worker.openSpaceReader(folder), this.#openMs);
      await conn.close().catch(() => undefined);
      return info.spaceId;
    } finally {
      await within(
        worker.close().catch(() => undefined),
        this.#closeMs,
      );
    }
  }

  /**
   * Recovers a space refused with a rollback journal (`ttasks space recover`): the
   * space closes, storage plays the journal back on a copy and swaps it in under the space's
   * writer.lock, and the space opens again (#replace).
   */
  async recover(entry: number): Promise<{ readonly replaced: boolean }> {
    const space = this.#space(entry);
    // Never on a network file system. In a synced folder a recovery is the only way out
    // of a rollback journal (such a space is not served, so it can be neither backed up nor
    // confirmed), so it runs, and the space opens read-only again afterwards.
    await this.#refuseUnwritableFolder(space, { synced: false });
    await this.#replace(space, async (worker) => {
      const recovered = await worker.recoverSpace(space.folder, { holder: this.#holderFacts });
      return { spaceId: recovered.space.spaceId };
    });
    return { replaced: true };
  }

  /**
   * Records that `space`'s copy is the space's writer now (`writer_folder`): at the next start it
   * opens before the other copies (openAll), so another copy never takes the writer from it. Best
   * effort: without it the next start picks by the newest authority, then the file's order, and the
   * next open of this copy, `space open` of it while it writes too, records it again.
   */
  #recordWriter(space: Hosted, spaceId: Id<"sp">): void {
    try {
      recordWriterFolder(this.#options.settingsDir, spaceId, canonicalFolder(space.folder));
    } catch {
      // As above.
    }
  }

  /**
   * Which copy of the space `id` among `group` (two or more, in the file's order) opens first at a
   * start: the copy that last opened as this machine's writer; when its folder is not listed (moved
   * by hand, its entry's path changed), the copy whose space.json names the newest authority this
   * machine has seen, the one a claim made; else none, and the file's order decides.
   */
  #writerFirst(id: Id<"sp">, group: readonly Hosted[]): Hosted | undefined {
    const settings = this.#settingsFor(id);
    const writes = settings.writerFolder;
    const byFolder =
      writes === undefined
        ? undefined
        : group.find((space) => canonicalFolder(space.folder) === writes);
    if (byFolder !== undefined) return byFolder;
    const newest = settings.seen?.incarnation;
    if (newest === undefined) return undefined;
    return group.find((space) => {
      try {
        const read = readManifest(space.folder);
        return read.state === "present" && read.manifest?.authority.incarnation === newest;
      } catch {
        return false;
      }
    });
  }

  /**
   * A closed space's name from its folder's space.json, for the list: undefined when the file is
   * gone, damaged or names another space than the entry.
   */
  #nameInFolder(space: Hosted): string | undefined {
    try {
      const read = readManifest(space.folder);
      return read.state === "present" && read.manifest?.space_id === space.registered
        ? read.manifest.name
        : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Takes a closed or unavailable space off the list (`ttasks space forget`): nothing of its folder
   * is touched, and `open` of the folder brings it back.
   */
  forget(entry: number): void {
    if (!this.forgettable(entry)) {
      throw new StorageError("STORAGE_MISUSE", "Only a closed space is forgotten");
    }
    this.#space(entry).forgotten = true;
  }

  /**
   * Whether `forget` takes the entry now: closed or unavailable, and no restore in place, claim or
   * recovery running. Those leave the space closed for a while and then open it again, which would
   * serve a space that is off the list.
   */
  forgettable(entry: number): boolean {
    const space = this.#space(entry);
    return (
      (space.state === "closed" || space.state === "unavailable") && space.replacing === undefined
    );
  }

  /**
   * Reads the served space's name and prefix, for people's output, and its restore mark and
   * authority, which name the copy it is served as (copyToken), through its reader.
   */
  async #learnSpace(space: Hosted): Promise<void> {
    const row = await space.reader?.get<{
      name?: unknown;
      ref_prefix?: unknown;
      transfer?: unknown;
      authority_epoch?: unknown;
      authority_incarnation?: unknown;
    }>(
      "SELECT name, ref_prefix, transfer, authority_epoch, authority_incarnation FROM space WHERE one = 1",
    );
    if (typeof row?.name === "string") space.name = row.name;
    if (typeof row?.ref_prefix === "string") space.refPrefix = row.ref_prefix;
    space.restored = restoredOf(row?.transfer);
    const epoch = row?.authority_epoch;
    const incarnation = row?.authority_incarnation;
    space.incarnation = isId(incarnation, "ai") ? incarnation : undefined;
    space.copy =
      typeof epoch === "number" && typeof incarnation === "string"
        ? copyToken(space.folder, epoch, incarnation, space.restored)
        : undefined;
  }

  /**
   * Closes every space, draining: maintenance first, then the writers, readers and
   * workers. Resolves within `ms` and a little more: a space that does not close in time keeps its
   * worker, and with it its lock, until the process exits.
   */
  async closeAll(ms: number = this.#closeMs): Promise<void> {
    this.#draining = true;
    await within(this.#options.maintenance?.stop() ?? Promise.resolve(), ms);
    // A restore in place or a claim in progress gets the same bound to end. One that does not is
    // cut off by the process's exit: a crash window its next start recovers from.
    await Promise.allSettled(
      this.#spaces.map((space) =>
        space.replacing === undefined ? Promise.resolve(true) : within(space.replacing, ms),
      ),
    );
    await Promise.allSettled(this.#spaces.map((space) => this.#close(space, ms)));
    // The drain ends with the process: a worker that did not close is stopped by the exit, which
    // releases its lock, so nothing is left to watch.
    for (const watch of this.#watches.values()) watch.stop();
    this.#watches.clear();
  }

  /** Closes one space, within its bound (`ttasks space close`, and before a restore in place). */
  async close(entry: number): Promise<void> {
    const space = this.#space(entry);
    space.closes += 1;
    await this.#close(space, this.#closeMs);
  }

  /**
   * The space's readable files while it is open as this machine's: their folder, and when a pass
   * last found them all in place, since the service started.
   */
  viewFiles(entry: number): { folder: string; renderedAt?: number } | undefined {
    const space = this.#space(entry);
    if (space.projection === undefined) return undefined;
    const folder = join(space.folder, "view");
    return space.filesAt === undefined ? { folder } : { folder, renderedAt: space.filesAt };
  }

  /**
   * `ttasks view rebuild` and Settings' refresh: each project's folder gets the name of its title as
   * it is now, and every file is read and rendered again. Nothing is removed that the files cannot
   * prove they wrote. Undefined while the space has no readable files running (not open as this
   * machine's).
   */
  rebuildView(entry: number, by: RefreshBy): Promise<FilesRefreshed> | undefined {
    const { projection, writer, reader } = this.#space(entry);
    if (projection === undefined || writer === undefined || reader === undefined) return undefined;
    return (async () => {
      const { asOf } = await readSpace(reader);
      const renamed = await refreshNames(writer, asOf, by);
      const { written } = await projection.rebuild();
      return { renamed, written };
    })();
  }

  /** When the newest backup of the served space `entry` known to pass a trial restore was made. */
  lastGoodOf(entry: number): number | undefined {
    const space = this.#space(entry);
    return space.state === "open" || space.state === "read_only"
      ? space.backups.lastGood()
      : undefined;
  }

  /** What a backup the person starts now passes to backedUp: see BackupHealth.proven. */
  backupBegun(entry: number): number {
    return this.#space(entry).backups.begin();
  }

  /**
   * A backup the person made of the space passed its trial restore: whatever its upkeep found wrong
   * with its backups is over, unless the folder changed since it began.
   */
  backedUp(entry: number, at: number, lost: readonly string[], begun?: number): void {
    this.#space(entry).backups.proven(at, lost, begun);
  }

  /** A backup of the space found its search index damaged: its writer repairs it (#repairSearch). */
  repairSearch(entry: number): void {
    this.#repairSearch(this.#space(entry));
  }

  /**
   * Restores `backupFile` in place of the space: the space closes first, the
   * restore claims the backup with an epoch above every one this machine has seen, under the
   * space's writer.lock in a worker of its own, and the space opens again (#replace). The
   * restore's errors are storage's, content-free, but for FILES_MISSING's names of the files
   * neither the backup nor the space holds, which `withoutMissingFiles` restores without.
   */
  async restoreInPlace(
    entry: number,
    backupFile: string,
    options: { readonly withoutMissingFiles?: boolean } = {},
  ): Promise<
    SpaceChange & { readonly missing: readonly MissingFile[]; readonly replaced: string }
  > {
    const space = this.#space(entry);
    // The folder held another space than the entry names when it last opened: not this entry's to
    // replace.
    if (space.reason === "other_space") throw new UnexpectedSpace();
    // A new database goes into the folder only where the space may be written. Elsewhere
    // the restore goes into a new folder (`--to`).
    await this.#refuseUnwritableFolder(space, { synced: true });
    let missing: readonly MissingFile[] = [];
    let replaced = "";
    const change = await this.#changed(space, async (worker, settings) => {
      const refFloor = await this.#refFloor(space, worker);
      const restored = await worker.restoreInPlace(backupFile, space.folder, {
        machineId: this.#options.machine.id,
        // The folder's own files may no longer say which space it holds: the entry still does.
        spaceId: space.registered,
        knownEpochs: knownEpochs(settings),
        ...(refFloor === undefined ? {} : { refFloor }),
        ...(options.withoutMissingFiles === true ? { withoutMissingFiles: true } : {}),
        holder: this.#holderFacts,
      });
      missing = restored.missing;
      replaced = restored.replaced;
      // Another database is in place: what failed before is forgotten. Its state
      // is new anyway (a restore claims a new epoch and incarnation).
      this.#forgetFailures(restored.space.spaceId);
      return {
        spaceId: restored.space.spaceId,
        change: { epoch: restored.claim.epoch, incarnation: restored.claim.incarnation },
      };
    });
    return { ...change, missing, replaced };
  }

  /**
   * Makes the space this machine's where it is: a read-only copy, or a space
   * another machine or an earlier install wrote. Behind a proven backup into the space's backups
   * folder, a new epoch above every one this machine has seen and a new incarnation, under the
   * space's writer.lock; then it opens as this machine's, and an older revision is upgraded as
   * any of this machine's spaces is. A failure before the claim's commit leaves the space as it
   * was; once it committed, the claim is the result whatever its open then finds.
   */
  async claim(
    entry: number,
    /** The backups folder the claim's backup goes to, as its caller found it ready. */
    folder?: SpaceBackups,
  ): Promise<SpaceChange & { readonly backup: string; readonly folders?: KeptFolders }> {
    const space = this.#space(entry);
    if (!claimable(space)) {
      throw new StorageError("STORAGE_MISUSE", "Only a read-only copy or another computer's space");
    }
    let backup = "";
    const change = await this.#changed(space, async (worker, settings) => {
      const refFloor = await this.#refFloor(space, worker);
      const backups = folder ?? this.#backupsOf(space.registered, settings);
      const claim = await worker.claimSpace(space.folder, {
        machine: this.#options.machine,
        // The folder must still hold the space the entry names.
        spaceId: space.registered,
        // A folder that is not there stays so: the backup is refused, and nothing is claimed.
        backupDir: readyBackupsFolder(backups) ?? backups.dir,
        knownEpochs: knownEpochs(settings),
        ...(refFloor === undefined ? {} : { refFloor }),
        holder: this.#holderFacts,
        // Watched while the claim writes, as a writer is.
        onLock: (lock) => {
          this.#watch(space, worker, lock);
        },
      });
      backup = claim.backup;
      space.claimedNow = true;
      return {
        spaceId: claim.space.spaceId,
        change: { epoch: claim.epoch, incarnation: claim.incarnation },
      };
    });
    const kept = space.keptFolders;
    space.keptFolders = undefined;
    return { ...change, backup, ...(kept === undefined ? {} : { folders: kept }) };
  }

  /**
   * "It is excluded, open anyway": records that the person confirmed this space's folder is
   * excluded from sync, for this machine and this folder, then opens the space again. Only a space
   * kept from writing by its synced folder is confirmed (read-only, or not open while it waits for
   * its upgrade): a network file system never is, and a database that fails its check stays
   * read-only.
   */
  async confirmExcluded(entry: number): Promise<void> {
    const space = this.#space(entry);
    if (
      (space.state !== "read_only" && space.state !== "unavailable") ||
      space.reason !== "synced_folder"
    ) {
      throw new StorageError(
        "STORAGE_MISUSE",
        "Only a space kept from writing by its synced folder",
      );
    }
    await this.#exclusive(space, async () => {
      await this.#close(space, this.#closeMs);
      // A worker or open that did not end in time may still hold the space: nothing opens beside
      // it, and `space open` opens it once it has ended.
      if (space.stuck) {
        throw new StorageError("SPACE_WRITER_TAKEN", "The space's last worker has not closed");
      }
      try {
        recordSyncedConfirmed(
          this.#options.settingsDir,
          space.registered,
          canonicalFolder(space.folder),
        );
      } finally {
        if (!this.#isDraining()) {
          space.reset();
          await this.#begin(space);
        }
      }
    });
  }

  /**
   * The folder check for a change that writes a new database into the space's folder (a restore in
   * place, a
   * recovery): refused, with the words of the read-only state, on a network file system, and with
   * `synced`, in a synced or unchecked folder the person has not confirmed. The folder is checked
   * again now.
   */
  async #refuseUnwritableFolder(space: Hosted, options: { synced: boolean }): Promise<void> {
    const check = await this.checkFolder(space.folder);
    if (check.verdict === "local") return;
    if (check.verdict === "network") throw readOnly("network_filesystem", folderMessage(check));
    if (!options.synced) return;
    const confirmed =
      this.#settingsFor(space.registered).syncedFolderConfirmed === canonicalFolder(space.folder);
    if (!confirmed) throw readOnly("synced_folder", folderMessage(check));
  }

  /**
   * One change of a space at a time (a confirmation, beside #replace's), none once the service
   * drains.
   */
  async #exclusive<T>(space: Hosted, work: () => Promise<T>): Promise<T> {
    if (this.#draining || space.replacing !== undefined) {
      throw new StorageError("STORAGE_MISUSE", "The service is stopping, or the space is changing");
    }
    const running = work();
    space.replacing = running;
    try {
      return await running;
    } finally {
      space.replacing = undefined;
    }
  }

  #isDraining(): boolean {
    return this.#draining;
  }

  #space(entry: number): Hosted {
    const space = this.#spaces[entry];
    if (space === undefined) throw new StorageError("STORAGE_MISUSE", "No space has this entry");
    return space;
  }

  get #holderFacts(): { machine: string; instance: string; stateDir: string } {
    return {
      machine: this.#options.machine.name,
      instance: this.#options.instance,
      stateDir: this.#options.stateDir,
    };
  }

  get #openMs(): number {
    return this.#options.openTimeoutMs ?? SPACE_OPEN_TIMEOUT_MS;
  }

  get #closeMs(): number {
    return this.#options.closeTimeoutMs ?? SPACE_CLOSE_TIMEOUT_MS;
  }

  get #build(): BuildIdentity {
    return this.#options.build ?? BUILD;
  }

  /** The folder other than `except` that holds the space `id` now (Hosted.holds), if any. */
  #holderOf(id: Id<"sp">, except: Hosted | undefined): Hosted | undefined {
    return this.#spaces.find(
      (other) => other !== except && (other.id ?? other.registered) === id && other.holds(),
    );
  }

  /** Refuses an open of a copy of the space `id` while another folder holds it. */
  #refuseOtherCopy(id: Id<"sp">, except: Hosted | undefined): void {
    const holder = this.#holderOf(id, except);
    if (holder !== undefined) throw new OtherCopyOpen(holder.folder, id, holder.name);
  }

  /**
   * Starts a space's open and records it as the one a close waits for. `retry`: the person asked
   * for a failed migration to be tried again. While another folder holds the space, the
   * open does not start: the folder stays closed(other_copy_open).
   */
  #begin(space: Hosted, retry = false): Promise<void> {
    if (this.#holderOf(space.registered, space) !== undefined) {
      space.state = "closed";
      space.reason = "other_copy_open";
      space.name ??= this.#nameInFolder(space);
      this.#options.log.log("space.not_opened", {
        entry: space.index,
        space: space.registered,
        reason: "other_copy_open",
      });
      return Promise.resolve();
    }
    const opening = this.#open(space, retry).catch((error: unknown) => {
      if (space.state === "opening") this.#unavailable(space, error);
    });
    space.busy = opening;
    return opening;
  }

  /** The machine-local settings of the space at `folder`, by its space.json's ID, best effort. */
  #settingsOf(folder: string): SpaceSettings & { spaceId?: Id<"sp"> } {
    try {
      const read = readManifest(folder);
      const spaceId = read.state === "present" ? read.safety.space_id : undefined;
      if (spaceId === undefined) return {};
      return { spaceId, ...readSpaceSettings(this.#options.settingsDir, spaceId) };
    } catch {
      return {};
    }
  }

  async #open(space: Hosted, retry: boolean): Promise<void> {
    const { log } = this.#options;
    const t0 = performance.now();
    log.log("space.opening", { entry: space.index });
    // STARTUP 1: a restore in place or a recovery that a crash interrupted, before anything opens.
    try {
      const report = finishInterruptedRestore(space.folder);
      if (report.completed !== undefined) {
        log.log("space.restore_finished", { entry: space.index });
      }
    } catch (error) {
      this.#unavailable(space, error);
      return;
    }
    if (!isDirectory(space.folder)) {
      this.#unavailable(space, new StorageError("SPACE_NOT_FOUND", ""));
      return;
    }
    // By the space the entry names: the folder's space.json may be gone (it is written again).
    const settings = this.#settingsFor(space.registered);

    // The folder and every folder above it, at every open. A network file system is never
    // written; a synced folder is read-only until the person confirmed it is excluded from sync,
    // and its database passes PRAGMA quick_check first either way.
    let check: FolderCheck;
    try {
      check = await this.checkFolder(space.folder);
    } catch {
      // checkFolder does not throw; should it, the folder is unchecked: a check that cannot see
      // never makes a space writable (sync-folders.ts).
      check = UNCHECKED;
    }
    space.check = check.verdict === "local" ? undefined : check;
    if (check.verdict !== "local") {
      if (await this.#servedForFolder(space, check, t0)) return;
    } else if (await this.#damagedAtOpen(space, t0)) {
      return;
    }

    // STARTUP 2, first: a migration that this build tried on this state of the database, and that
    // failed, is not tried again by itself, unless the person asked for it.
    if (!retry && (await this.#notTriedAgain(space, settings, t0))) return;
    await this.#openWriter(space, settings, t0, false);
  }

  /**
   * STARTUP 2: the writer, which migrates an older revision first, under the space's lock, in the
   * space's worker (a new one unless an earlier step started it). `again`: the open before this one
   * ran past its bound and its stopped worker left the space at no older revision, so its migration
   * may have committed (#afterTimeout); this open is the last.
   */
  async #openWriter(
    space: Hosted,
    settings: SpaceSettings,
    t0: number,
    again: boolean,
  ): Promise<void> {
    const { log, machine } = this.#options;
    let writer: SpaceWriterHandle;
    try {
      const worker = space.worker ?? (await this.#startWorkerBounded());
      space.worker = worker;
      if (await this.#stopped(space)) return;
      const progress = { migrating: false };
      const backups = this.#backupsOf(space.registered, settings);
      space.upgradeFolder = missingFolderOf(backups);
      const opening = worker.openSpaceWriter(space.folder, {
        machine,
        // Another space in the folder is refused before anything is claimed, locked or written.
        spaceId: space.registered,
        holder: this.#holderFacts,
        // An upgrade's backup goes there and nowhere else: a folder that is not there leaves the
        // space at its revision, read-only, until the next open.
        backupDir: readyBackupsFolder(backups) ?? backups.dir,
        onLock: (lock) => {
          this.#watch(space, worker, lock);
        },
        onMigrating: () => {
          progress.migrating = true;
        },
      });
      try {
        writer = await bounded(opening, this.#openMs);
      } catch (error) {
        // A migration has no bound of its own: a large space's honest migration must be able to
        // finish, and the space is served the moment it has. Stopping the service ends it, and its
        // one transaction rolls back.
        if (!(error instanceof Timeout) || !progress.migrating) throw error;
        log.log("space.migrating", { entry: space.index, ms: this.#openMs });
        writer = await opening;
      }
      space.writer = writer;
      // An error that names damage, in any read or write of this worker, has the file checked.
      worker.onCorrupt = () => {
        this.#suspect(space);
      };
      if (await this.#stopped(space)) return;
      // Reads go through a reader of their own, never the writer (the request path).
      const { conn } = await bounded(worker.openSpaceReader(space.folder), this.#openMs);
      space.reader = conn;
      if (await this.#stopped(space)) return;
      await this.#learnSpace(space);
      if (await this.#stopped(space)) return;
    } catch (error) {
      await this.#refused(
        space,
        error,
        again ? undefined : () => this.#openWriter(space, settings, t0, true),
      );
      return;
    }
    space.id = writer.spaceId;
    const ms = Math.round(performance.now() - t0);
    if (writer.migration !== undefined) {
      log.log("space.migrated", {
        entry: space.index,
        space: writer.spaceId,
        from: encodeRevision(writer.migration.from),
        to: encodeRevision(writer.migration.to),
        steps: writer.migration.seqs.length,
      });
      try {
        recordMigration(this.#options.settingsDir, writer.spaceId, {
          from: encodeRevision(writer.migration.from),
          to: encodeRevision(writer.migration.to),
          backup: writer.migration.backup.name,
          backupFolder: dirname(writer.migration.backup.file),
        });
      } catch {
        // Only what the space list says about the migration: the migration itself is done.
      }
    }
    // A migration succeeded, this open's or the stopped one's: what failed before is forgotten.
    if (writer.migration !== undefined || again) this.#forgetFailures(writer.spaceId);
    if (writer.authority.machineId !== machine.id) {
      // Another machine's space: its writer refuses every write (SPACE_READ_ONLY).
      this.#readOnly(space, "not_authority", undefined, { ms });
      return;
    }
    try {
      // A new space, or one an earlier build left without them, holds the default effort levels
      // from now on, so every build that opens it reads the same levels.
      await writer.storeDefaults();
    } catch (error) {
      // This build reads a missing list as the defaults: the space opens without the stored copy.
      const code = codeOf(error);
      log.log("space.defaults_not_stored", {
        entry: space.index,
        space: writer.spaceId,
        ...(code === undefined ? {} : { code }),
      });
    }
    try {
      await this.#options.settle?.({ id: writer.spaceId, writer, reader: space.reader });
    } catch (error) {
      await this.#refused(space, error, undefined);
      return;
    }
    if (await this.#stopped(space)) return;
    try {
      recordSeen(this.#options.settingsDir, writer.spaceId, writer.authority);
    } catch {
      // The record is a floor for later claims; the next open writes it again.
    }
    this.#recordWriter(space, writer.spaceId);
    space.state = "open";
    log.log("space.open", {
      entry: space.index,
      space: writer.spaceId,
      ms,
      registered: writer.machineRegistered,
      migrated: writer.migration !== undefined,
    });
    // STARTUP 3: the backup upkeep, then the hourly check for the next daily backup.
    this.#maintain(space, true);
    const timer = setInterval(() => {
      if (space.state === "open" && space.maintaining === undefined) this.#maintain(space, false);
    }, DAILY_CHECK_MS);
    timer.unref();
    space.daily = timer;
    this.#project(space);
    if (space.claimedNow) await this.#keepFolders(space);
  }

  /**
   * After a claim, once the readable files have taken the former owner's files as their own: the
   * folders that came along change those files, and are not taken for a person's edit. Never fails
   * the open: a folder that did not come along is set again in its project's or task's window.
   */
  async #keepFolders(space: Hosted): Promise<void> {
    const { log } = this.#options;
    space.claimedNow = false;
    if (space.projection !== undefined) await within(space.projection.started, this.#openMs);
    const { writer, reader } = space;
    if (this.#options.claimed === undefined || writer === undefined || reader === undefined) return;
    if (space.state !== "open") return;
    try {
      const kept = await this.#options.claimed(
        { id: writer.spaceId, writer, reader },
        this.#openMs,
      );
      space.keptFolders = kept;
      log.log("space.folders_kept", {
        entry: space.index,
        space: writer.spaceId,
        kept: kept.kept,
        not_here: kept.notHere,
      });
    } catch (error) {
      const code = codeOf(error);
      log.log("space.folders_not_kept", {
        entry: space.index,
        space: writer.spaceId,
        ...(code === undefined ? {} : { code }),
      });
    }
  }

  /**
   * The space's readable files, into its `view/`, in a worker of its own while the space is open as
   * this machine's: started only where this service holds the space's writer. They write nothing to
   * the space. Logged as counts and codes; never fails the space.
   */
  #project(space: Hosted): void {
    const { log } = this.#options;
    const spaceId = space.id;
    if (this.#options.projection !== true || spaceId === undefined || space.writer === undefined) {
      return;
    }
    const entry = space.index;
    const record = filesRecordOf(this.#options.settingsDir, spaceId, space.folder);
    space.projection = new FilesRunner(
      { folder: space.folder, machine: this.#options.machine.id, record },
      {
        started: (report) => {
          log.log("space.files_started", { entry, space: spaceId, ...report });
        },
        pass: (report, ms) => {
          if (report.failed === 0) space.filesAt = Date.now();
          log.log("space.files_passed", {
            entry,
            space: spaceId,
            seq: report.seq,
            written: report.written,
            removed: report.removed,
            rescued: report.rescued,
            failed: report.failed,
            stamped: report.stamped,
            ms,
          });
          if (report.rescueFolder !== undefined) {
            log.log("space.projection_rescued", { entry, space: spaceId, files: report.rescued });
          }
          if (report.code !== undefined) {
            log.log("space.projection_failed", { entry, space: spaceId, code: report.code });
            if (report.code === "STORAGE_CORRUPT") this.#suspect(space);
          }
        },
        failed: (code) => {
          log.log("space.projection_failed", {
            entry,
            space: spaceId,
            ...(code === undefined ? {} : { code }),
          });
          if (code === "STORAGE_CORRUPT") this.#suspect(space);
        },
      },
    );
  }

  /**
   * A space whose folder is synced or on a network file system. Its reader opens first: on
   * a network file system the space is read_only(network_filesystem); in a synced folder PRAGMA
   * quick_check runs, and the space is damaged when it fails (#serveDamaged), read_only
   * (synced_folder) while the person has not confirmed this folder is excluded from sync, and
   * otherwise goes on to its writer in the same worker. Returns whether the open ended here.
   */
  async #servedForFolder(space: Hosted, check: FolderCheck, t0: number): Promise<boolean> {
    try {
      const worker = await this.#startWorkerBounded();
      space.worker = worker;
      if (await this.#stopped(space)) return true;
      const { conn, info } = await bounded(worker.openSpaceReader(space.folder), this.#openMs);
      space.reader = conn;
      // The entry's space only, as for every open.
      if (info.spaceId !== space.registered) throw new UnexpectedSpace();
      if (await this.#stopped(space)) return true;
      let reason: SpaceReason | undefined = "network_filesystem";
      if (check.verdict === "synced") {
        const verdict = space.damaged
          ? "damaged"
          : await bounded(conn.pragma("quick_check"), this.#openMs);
        if (verdict !== "ok") {
          space.reader = undefined;
          await conn.close();
          await this.#serveDamaged(space, t0, "quick_check");
          return true;
        }
        const confirmed =
          this.#settingsFor(space.registered).syncedFolderConfirmed ===
          canonicalFolder(space.folder);
        reason = confirmed ? undefined : "synced_folder";
      }
      if (reason === undefined) {
        // Confirmed and sound: the writer opens as for any space, in this worker.
        space.reader = undefined;
        await conn.close();
        return false;
      }
      space.id = info.spaceId;
      await this.#learnSpace(space);
      space.message = folderMessage(check);
      const served = await this.#servedAsRead(space, info, reason, undefined, {
        ms: Math.round(performance.now() - t0),
      });
      if (served && reason === "synced_folder" && isUnchecked(check)) {
        this.#recheck(space, space.recheckNext);
      }
      return true;
    } catch (error) {
      // A file SQLite names as damaged is damaged here too, with the way back by where it may be
      // written (#serveDamaged).
      if (isCorrupt(error) && !closing(space)) {
        const reader = space.reader;
        space.reader = undefined;
        await reader?.close().catch(() => undefined);
        await this.#serveDamaged(space, t0, "quick_check");
        return true;
      }
      await this.#release(space);
      if (!closing(space)) this.#unavailable(space, error);
      return true;
    }
  }

  /**
   * The verdict of `check` on the live database in `folder`, through a connection of its own in
   * `worker`: `damaged` only when the check ran and answered something other than ok, or SQLite
   * named damage while it read. A lock, the time bound or any other failure says nothing, and the
   * open or the use goes on as it would have.
   */
  async #checkLive(
    worker: StorageWorker,
    folder: string,
    check: "quick_check" | "integrity_check",
  ): Promise<"sound" | "damaged" | undefined> {
    let conn: WorkerConnection | undefined;
    try {
      // Through the space's reader, which refuses a format this build does not open before it
      // makes or changes a file in the folder.
      conn = (await bounded(worker.openSpaceReader(folder), this.#openMs)).conn;
      return (await bounded(conn.pragma(check), this.#openMs)) === "ok" ? "sound" : "damaged";
    } catch (error) {
      return isCorrupt(error) ? "damaged" : undefined;
    } finally {
      await conn?.close().catch(() => undefined);
    }
  }

  /**
   * STARTUP 2, before the writer of a space in a local folder: PRAGMA quick_check of its live
   * database, in the space's worker. Returns whether the open ended here, with the space damaged.
   */
  async #damagedAtOpen(space: Hosted, t0: number): Promise<boolean> {
    if (!space.damaged) {
      let worker: StorageWorker;
      try {
        worker = space.worker ?? (await this.#startWorkerBounded());
      } catch (error) {
        // No worker: the open fails as the writer's would.
        await this.#refused(space, error, undefined);
        return true;
      }
      space.worker = worker;
      if (await this.#stopped(space)) return true;
      if ((await this.#checkLive(worker, space.folder, "quick_check")) !== "damaged") return false;
    }
    await this.#serveDamaged(space, t0, "quick_check");
    return true;
  }

  /**
   * The space's live database failed its check: it is served by a reader alone, read-only, and
   * nothing writes it, backs it up or cleans its backups up. Unavailable with the same words when
   * even a reader cannot serve it. The way back is the person's: a restore in place where the
   * folder may be written, into a new folder elsewhere.
   */
  async #serveDamaged(
    space: Hosted,
    t0: number,
    check: "quick_check" | "integrity_check",
  ): Promise<void> {
    if (!space.damaged) {
      space.damaged = true;
      this.#options.log.log("space.damaged", {
        entry: space.index,
        ...(space.id === undefined ? {} : { space: space.id }),
        check,
      });
    }
    const writable =
      space.check === undefined ||
      (space.check.verdict === "synced" &&
        this.#settingsFor(space.registered).syncedFolderConfirmed ===
          canonicalFolder(space.folder));
    try {
      const worker = space.worker ?? (await this.#startWorkerBounded());
      space.worker = worker;
      if (await this.#stopped(space)) return;
      const { conn, info } = await bounded(worker.openSpaceReader(space.folder), this.#openMs);
      space.reader = conn;
      if (info.spaceId !== space.registered) throw new UnexpectedSpace();
      space.id = info.spaceId;
      if (await this.#stopped(space)) return;
      await this.#learnSpace(space);
      space.message = writable ? undefined : DAMAGED_ELSEWHERE;
      await this.#servedAsRead(space, info, "damaged", undefined, {
        ms: Math.round(performance.now() - t0),
      });
    } catch (error) {
      await this.#release(space);
      if (closing(space)) return;
      if (error instanceof UnexpectedSpace) {
        this.#unavailable(space, error);
        return;
      }
      space.message = writable ? undefined : DAMAGED_ELSEWHERE;
      this.#notServed(space, "damaged", codeOf(error));
    }
  }

  /**
   * An error in use named damage (a read or write, the readable files, a daily backup): the live
   * database gets its full check once per open, and when it fails the space opens again,
   * read-only. A sound check, or one that could not run, leaves the space as it is.
   */
  #suspect(space: Hosted): void {
    void this.#suspectNow(space);
  }

  /** #suspect, awaited: whether the space is damaged now. */
  async #suspectNow(space: Hosted): Promise<boolean> {
    if (space.damaged) return true;
    const worker = space.worker;
    if (space.state !== "open" || space.suspected || worker === undefined) return false;
    space.suspected = true;
    const attempt = space.attempt;
    const verdict = await this.#checkLive(worker, space.folder, "integrity_check");
    // A check that could not answer (a lock, the time bound) was no check: the next error asks again.
    if (verdict === undefined && space.attempt === attempt) space.suspected = false;
    if (verdict !== "damaged") return false;
    space.damaged = true;
    this.#options.log.log("space.damaged", {
      entry: space.index,
      ...(space.id === undefined ? {} : { space: space.id }),
      check: "integrity_check",
    });
    if (space.attempt !== attempt || space.stopping || this.#isDraining()) return true;
    const closes = space.closes;
    const { name, refPrefix } = space;
    await this.#exclusive(space, async () => {
      await this.#close(space, this.#closeMs);
      // A person's close that met this one stands: the space stays closed.
      if (space.closes !== closes || space.stuck || this.#isDraining()) return;
      space.reset();
      // Known while it was open: still its name when the damage keeps a reader from reading it.
      space.name = name;
      space.refPrefix = refPrefix;
      await this.#begin(space);
    }).catch(() => undefined);
    return true;
  }

  /**
   * A backup of the space failed on damage in its snapshot (STORAGE_CORRUPT): whether the live
   * database is damaged, by its full check. A damaged space opens again, read-only.
   */
  async checkDamaged(entry: number): Promise<boolean> {
    return this.#suspectNow(this.#space(entry));
  }

  /**
   * STARTUP 2, first. When the space's settings record a migration that THIS build
   * tried and that failed, a reader reads the state of the database, in the space's worker. When
   * that is a recorded state, at an older revision, with this machine as its authority, the space
   * is unavailable with the recorded code and words that say it was not tried again:
   * nothing opens for writing, is backed up or is written. Returns whether the open ended here.
   * Otherwise the writer's open goes on and tries: another state, or a reader that could not tell.
   * Never skipped on a guess: the safe direction is an attempt behind a new barrier backup.
   */
  async #notTriedAgain(space: Hosted, settings: SpaceSettings, t0: number): Promise<boolean> {
    const build = this.#build;
    const failures = (settings.failedMigrations ?? []).filter(
      (failure) => failure.build.version === build.version && failure.build.build === build.build,
    );
    if (failures.length === 0) return false;
    try {
      const worker = space.worker ?? (await this.#startWorkerBounded());
      space.worker = worker;
      if (await this.#stopped(space)) return true;
      const { conn, info } = await bounded(worker.openSpaceReader(space.folder), this.#openMs);
      const tried = {
        ...info.authority,
        from: encodeRevision(info.revision),
        lastSeq: info.lastSeq,
      };
      const failure =
        info.spaceId === space.registered &&
        info.readOnlyReasons.length === 1 &&
        info.readOnlyReasons[0] === "older_revision" &&
        info.authority.machineId === this.#options.machine.id
          ? failures.find((f) => failedOn(f, build, tried))
          : undefined;
      if (failure === undefined) {
        // Not a state this build failed on: the writer's open tries, in this worker.
        await conn.close();
        return false;
      }
      space.reader = conn;
      space.id = info.spaceId;
      if (await this.#stopped(space)) return true;
      await this.#learnSpace(space);
      space.message = notTriedMessage(failure);
      space.triedAgain = true;
      space.migrationBackup = failure.backup;
      await this.#servedAsRead(space, info, "migration_failed", failure.code, {
        ms: Math.round(performance.now() - t0),
        tried: false,
      });
      return true;
    } catch (error) {
      // The state could not be read here: the writer's open decides, in a new worker. A worker
      // that does not stop keeps the space from being opened.
      const released = await this.#release(space);
      if (closing(space)) return true;
      if (released) return false;
      this.#unavailable(space, error);
      return true;
    }
  }

  /**
   * Records a migration that failed at this open, with the state storage tried it on:
   * this build does not try that state again by itself. Returns whether it was recorded. A
   * record that cannot be written leaves the next open to try again, behind a new barrier backup.
   */
  #recordFailure(space: Hosted, error: StorageError): boolean {
    const { attempt } = error;
    if (attempt === undefined) return false;
    try {
      recordFailedMigration(
        this.#options.settingsDir,
        space.registered,
        this.#build,
        attempt,
        error.code,
        this.#options.now?.() ?? new Date(),
      );
      return true;
    } catch {
      return false;
    }
  }

  /** A migration succeeded or the database was replaced: the failures recorded are forgotten. */
  #forgetFailures(spaceId: Id<"sp">): void {
    try {
      clearFailedMigrations(this.#options.settingsDir, spaceId);
    } catch {
      // Left as they are: an entry names a state at an older revision, which a migrated space no
      // longer has, so it holds nothing back.
    }
  }

  /**
   * A writer's open was refused. A refusal that leaves the space readable (a read-only copy,
   * another machine's older space, a failed migration) opens a reader, which learns the space and
   * is served at this build's format only (#servedAsRead). `again`:
   * the writer's open once more, for an open past its bound whose space is found at no older
   * revision (#afterTimeout).
   */
  async #refused(
    space: Hosted,
    error: unknown,
    again: (() => Promise<void>) | undefined,
  ): Promise<void> {
    // A writer the worker refused gave its writer.lock up (or never had it): this service no
    // longer owns the file, so its loss is no reason to stop. An open that only ran past its
    // bound may still hold the lock in its worker, and migrate: its watch stays until the worker
    // is known to have closed (#release).
    const worker = space.worker;
    if (!(error instanceof Timeout) && worker !== undefined) this.#unwatch(worker);
    if (error instanceof SpaceLockedElsewhere) space.holder = error.holder;
    // An open, or an upgrade's backup, that met damage: the live file's own check decides.
    if (
      isCorrupt(error) &&
      worker !== undefined &&
      !space.stopping &&
      (await this.#checkLive(worker, space.folder, "integrity_check")) === "damaged"
    ) {
      await this.#serveDamaged(space, performance.now(), "integrity_check");
      return;
    }
    if (error instanceof Timeout && worker !== undefined && !space.stopping) {
      const after = await this.#afterTimeout(space);
      if (after === "served") return;
      if (after === "again" && again !== undefined) {
        await again();
        return;
      }
    }
    // A read-only copy of a space this service serves has the original's space ID, which the
    // original's writer holds in this process (SPACE_WRITER_TAKEN): it is served read-only too, and
    // claimed once the original is closed (`ttasks space restore --to`).
    const taken = error instanceof StorageError && error.code === "SPACE_WRITER_TAKEN";
    const readOnly = taken
      ? "read_only_copy"
      : error instanceof StorageError
        ? READ_ONLY_REFUSALS[error.code]
        : undefined;
    // A migration that failed at this open is recorded before anything else, so
    // this build does not try that state again by itself. A timeout is no failed migration.
    const recorded =
      readOnly === "migration_failed" &&
      error instanceof StorageError &&
      this.#recordFailure(space, error);
    if (readOnly !== undefined && worker !== undefined && !space.stopping) {
      try {
        const { conn, info } = await bounded(worker.openSpaceReader(space.folder), this.#openMs);
        if (taken && !info.readOnlyReasons.includes("read_only_copy")) {
          await conn.close().catch(() => undefined);
          await this.#release(space);
          if (!closing(space)) this.#unavailable(space, error);
          return;
        }
        space.reader = conn;
        // The writer's open read the entry's space; another one put there since is not served.
        if (info.spaceId !== space.registered) throw new UnexpectedSpace();
        space.id = info.spaceId;
        if (await this.#stopped(space)) return;
        await this.#learnSpace(space);
        // A failed migration's message tells the person what happened, where the backup is and,
        // once recorded, how it is tried again.
        if (readOnly === "migration_failed" && error instanceof StorageError) {
          space.message = this.#upgradeWords(space, error);
          space.triedAgain = recorded;
          space.migrationBackup = error.attempt?.backup;
        }
        await this.#servedAsRead(
          space,
          info,
          readOnly,
          codeOf(error),
          readOnly === "migration_failed" ? { tried: true } : {},
        );
        return;
      } catch (readerError) {
        await this.#release(space);
        // Read again: a close may have begun while the reader opened.
        if (!closing(space)) this.#unavailable(space, readerError);
        return;
      }
    }
    await this.#release(space);
    if (!space.stopping) this.#unavailable(space, error);
  }

  /**
   * An open that ran past its bound, its writer's open still running in its worker: a migration
   * perhaps, behind a barrier backup that takes long on a large space (the review). The worker
   * is stopped first (#release), within the close's bound: a migration's transaction that has not
   * committed by then goes with it, as all its steps are one transaction, and one that
   * committed before has ended. Only then is the space read again, by a reader in a new worker, so
   * what it reads can no longer change behind it:
   * - `served`: still at an older revision, so not changed: unavailable with the words of an
   *   upgrade that did not finish in time (code ETIMEDOUT); no failure is recorded, and its next open tries again. Or the open
   *   ended here otherwise (unavailable, or the space closes).
   * - `again`: at no older revision: the stopped open's migration committed (or the space needed
   *   none). The writer's open goes on once more, in the new worker, and never reports it
   *   unchanged.
   * - `stuck`: the worker did not stop within the close's bound. It keeps its writer.lock watch, no
   *   reader is served, and the space is unavailable(open_failed) as before.
   */
  async #afterTimeout(space: Hosted): Promise<"served" | "again" | "stuck"> {
    if (!(await this.#release(space))) return "stuck";
    if (space.stopping) return "served";
    try {
      const worker = await this.#startWorkerBounded();
      space.worker = worker;
      if (await this.#stopped(space)) return "served";
      const { conn, info } = await bounded(worker.openSpaceReader(space.folder), this.#openMs);
      space.reader = conn;
      // The writer's open read the entry's space; another one put there since is not served.
      if (info.spaceId !== space.registered) throw new UnexpectedSpace();
      if (!info.readOnlyReasons.includes("older_revision")) {
        space.reader = undefined;
        await conn.close();
        return "again";
      }
      space.id = info.spaceId;
      if (await this.#stopped(space)) return "served";
      await this.#learnSpace(space);
      space.message = TIMED_OUT;
      await this.#servedAsRead(space, info, "migration_failed", OPEN_TIMED_OUT);
      return "served";
    } catch (readerError) {
      await this.#release(space);
      if (!closing(space)) this.#unavailable(space, readerError);
      return "served";
    }
  }

  /** The space is served read-only for `reason`. `ms`: how long the open took. */
  #readOnly(
    space: Hosted,
    reason: SpaceReason,
    code: string | undefined,
    extra: { readonly ms?: number } = {},
  ): void {
    space.state = "read_only";
    space.reason = reason;
    space.code = code;
    this.#options.log.log("space.read_only", {
      entry: space.index,
      reason,
      ...(space.id === undefined ? {} : { space: space.id }),
      ...(code === undefined ? {} : { code }),
      ...(extra.ms === undefined ? {} : { ms: extra.ms }),
    });
  }

  /**
   * A space read-only because its folder could not be checked: the check runs again after the
   * `n`th delay. A local folder opens the space again for changes; a synced or network one keeps it
   * read-only, now in the words of what was found; a folder still unseen waits for the next delay.
   */
  #recheck(space: Hosted, n: number): void {
    const delay = (this.#options.recheckDelaysMs ?? RECHECK_DELAYS_MS)[n];
    if (delay === undefined) return;
    const attempt = space.attempt;
    const closes = space.closes;
    const current = (): boolean =>
      space.attempt === attempt &&
      space.closes === closes &&
      !space.stopping &&
      !this.#draining &&
      space.state === "read_only" &&
      space.reason === "synced_folder";
    clearTimeout(space.recheck);
    space.recheck = setTimeout(() => {
      space.recheck = undefined;
      void (async () => {
        if (!current()) return;
        const check = await this.checkFolder(space.folder);
        if (!current()) return;
        if (check.verdict === "local") {
          this.#options.log.log("space.folder_rechecked", { entry: space.index, verdict: "local" });
          await this.#exclusive(space, async () => {
            await this.#close(space, this.#closeMs);
            // A person's close that met this one stands: the space stays closed.
            if (space.closes !== closes || space.stuck || this.#isDraining()) return;
            space.reset();
            space.recheckNext = n + 1;
            try {
              await this.#begin(space);
            } finally {
              space.recheckNext = 0;
            }
          });
        } else if (isUnchecked(check)) {
          this.#recheck(space, n + 1);
        } else {
          this.#options.log.log("space.folder_rechecked", {
            entry: space.index,
            verdict: check.verdict,
          });
          space.check = check;
          space.message = folderMessage(check);
          if (check.verdict === "network") this.#readOnly(space, "network_filesystem", undefined);
        }
      })().catch(() => {
        // A change of the space in progress: the person's own step decides now.
      });
    }, delay);
    space.recheck.unref();
  }

  /**
   * A failed upgrade's words. Where its one step is about the backups folder (it is missing, or
   * its drive is full), they name the folder, which storage does not know as the person reads it.
   */
  #upgradeWords(space: Hosted, error: StorageError): string {
    const folder = space.upgradeFolder;
    if (
      folder === undefined ||
      error.code === "MIGRATION_FAILED" ||
      error.code === "SPACE_CHANGED"
    ) {
      return error.message;
    }
    const shown = this.shown(folder);
    if (error.limit === FREE_DISK_SPACE) return backupShortWords("full", shown);
    return isDirectory(folder) ? error.message : backupShortWords("away", shown);
  }

  /**
   * The space is served read-only for `reason` by `space.reader`, whose open found `info`, only at
   * this build's format: this build's reads name that format's columns. At an older format no
   * reader is served: the space is unavailable for the same reason, with the same words and way
   * out, until its upgrade runs. It keeps its ID, name and copy, so the page names it and a claim
   * can take it. Returns whether it is served.
   */
  async #servedAsRead(
    space: Hosted,
    info: { readonly readOnlyReasons: readonly string[] },
    reason: SpaceReason,
    code: string | undefined,
    extra: { readonly ms?: number; readonly tried?: boolean } = {},
  ): Promise<boolean> {
    if (!info.readOnlyReasons.includes("older_revision")) {
      this.#readOnly(space, reason, code, extra);
      return true;
    }
    await this.#release(space);
    if (!closing(space)) this.#notServed(space, reason, code, extra);
    return false;
  }

  #unavailable(space: Hosted, error: unknown): void {
    this.#notServed(space, reasonFor(error), codeOf(error));
  }

  #notServed(
    space: Hosted,
    reason: SpaceReason,
    code: string | undefined,
    extra: { readonly ms?: number; readonly tried?: boolean } = {},
  ): void {
    space.state = "unavailable";
    space.reason = reason;
    space.code = code;
    this.#options.log.log("space.unavailable", {
      entry: space.index,
      reason,
      ...(space.id === undefined ? {} : { space: space.id }),
      ...(code === undefined ? {} : { code }),
      ...(extra.ms === undefined ? {} : { ms: extra.ms }),
      ...(extra.tried === undefined ? {} : { tried: extra.tried }),
    });
  }

  /**
   * Watches the writer.lock that `worker` took for this space, from the moment it holds it, until
   * that worker is known to have let it go (#unwatch): a worker that does not close in time keeps
   * its watch, whatever else happens to the space meanwhile.
   */
  #watch(space: Hosted, worker: StorageWorker, lock: LockedFile): void {
    this.#watches.get(worker)?.stop();
    this.#watches.set(
      worker,
      watchOwnership(
        { path: lock.path, identity: { dev: lock.dev, ino: lock.ino } },
        (what, via) => {
          this.#lost(space, what, via);
        },
        this.#options.ownershipCheckMs === undefined
          ? {}
          : { intervalMs: this.#options.ownershipCheckMs },
      ),
    );
  }

  /** `worker` holds no writer.lock any more: its file is no longer this service's to watch. */
  #unwatch(worker: StorageWorker): void {
    this.#watches.get(worker)?.stop();
    this.#watches.delete(worker);
  }

  /** One maintenance run for an open space. Its outcome is logged; it never fails the space. */
  #maintain(space: Hosted, atStart: boolean): void {
    const { maintenance, log } = this.#options;
    const spaceId = space.id;
    const { incarnation } = space;
    if (maintenance === undefined || spaceId === undefined || incarnation === undefined) return;
    // Read once: a change of the backups folder counts from the next run.
    const backupFolder = this.#backupsOf(space.registered);
    const now = (this.#options.now?.() ?? new Date()).getTime();
    const t0 = performance.now();
    // Files uploaded and never attached go after a week, in the writer's turn (store.ts).
    space.writer?.sweepFiles().then(
      (removed) => {
        if (removed > 0) {
          log.log("space.files_swept", { entry: space.index, space: spaceId, removed });
        }
      },
      () => {
        // Tried again at the next run.
      },
    );
    const begun = space.backups.begin();
    const dir = readyBackupsFolder(backupFolder);
    const stop = new AbortController();
    space.stopMaintaining = stop;
    // A default folder that cannot be made is not there: no daily backup goes elsewhere, and
    // nothing is cleaned anywhere.
    const run: Promise<MaintenanceReport> =
      dir === undefined
        ? Promise.resolve({ leftovers: 0, backup: "away", removed: 0, unverified: 0 })
        : maintenance.run(
            {
              folder: space.folder,
              spaceId,
              incarnation,
              backupDir: dir,
              // Only the default folder, which this service alone writes while it holds the
              // space's writer.lock (maintenance.ts).
              cleanup: backupFolder.own,
              atStart,
              now,
              utcOffsetMinutes: -new Date(now).getTimezoneOffset(),
            },
            stop.signal,
          );
    space.maintaining = run
      .then(
        (report) => {
          log.log("space.maintained", {
            entry: space.index,
            space: spaceId,
            leftovers: report.leftovers,
            backup: report.backup,
            removed: report.removed,
            unverified: report.unverified,
            ms: Math.round(performance.now() - t0),
          });
          space.backups.ran(begun, report);
          if (report.searchIndexDamaged === true) this.#repairSearch(space);
        },
        (error: unknown) => {
          // A run the service's drain ended is no failure of the space.
          if (error instanceof MaintenanceFailed && error.stopped) return;
          const code = error instanceof MaintenanceFailed ? error.code : undefined;
          space.backups.failed(begun, code);
          if (
            error instanceof MaintenanceFailed &&
            (code === "STORAGE_CORRUPT" || error.causeCode === "STORAGE_CORRUPT")
          ) {
            this.#suspect(space);
          }
          log.log("space.maintenance_failed", {
            entry: space.index,
            space: spaceId,
            ...(code === undefined ? {} : { code }),
          });
        },
      )
      .finally(() => {
        space.maintaining = undefined;
        space.stopMaintaining = undefined;
      });
  }

  /**
   * A backup found the space's search index damaged (it made the backup's own again): the writer
   * checks it and makes it again, so search works without a restart. Logged; never fails the space.
   */
  #repairSearch(space: Hosted): void {
    const writer = space.writer;
    const spaceId = space.id;
    if (writer === undefined || spaceId === undefined) return;
    writer.repairSearchIndex().then(
      (outcome) => {
        this.#options.log.log("space.search_index", {
          entry: space.index,
          space: spaceId,
          outcome,
        });
      },
      (error: unknown) => {
        const code = codeOf(error);
        this.#options.log.log("space.search_index", {
          entry: space.index,
          space: spaceId,
          outcome: "damaged",
          ...(code === undefined ? {} : { code }),
        });
      },
    );
  }

  /** A worker, or Timeout after the open's bound. A worker that starts after that is closed. */
  async #startWorkerBounded(): Promise<StorageWorker> {
    const starting = this.#startWorker();
    try {
      return await bounded(starting, this.#openMs);
    } catch (error) {
      if (error instanceof Timeout) {
        starting.then((late) => late.close()).catch(() => undefined);
      }
      throw error;
    }
  }

  /** Whether the open must end here because the space closes. Then it releases what it took. */
  async #stopped(space: Hosted): Promise<boolean> {
    if (!space.stopping) return false;
    await this.#release(space);
    return true;
  }

  /**
   * writer.lock was deleted or replaced: another service could lock a new file and open the space
   * while this one's writer, or an open in progress, still runs. Reported once; the service ends
   * the process, which is the one way to stop a worker for certain.
   */
  #lost(space: Hosted, what: OwnershipLoss, via: OwnershipCheck): void {
    if (space.lost) return;
    space.lost = true;
    this.#options.log.log("space.ownership_lost", {
      entry: space.index,
      ...(space.id === undefined ? {} : { space: space.id }),
      what,
      via,
    });
    this.#options.onLockLost(space.index, what, via);
  }

  /**
   * Closes the writer or reader, then the worker, within one bound. The worker holds the space's
   * writer.lock beside the writer, and gives it up when the writer closes or the worker stops: a
   * worker that does not close in time keeps both until the process exits. Takes what the space
   * holds now, so a second call releases what an open added since. Returns whether everything
   * closed within the bound.
   */
  async #release(space: Hosted, ms: number = this.#closeMs): Promise<boolean> {
    // A maintenance run moves and removes backups under the space's writer.lock: it ends here,
    // and its worker is gone, before the lock goes.
    space.stopMaintaining?.abort();
    await space.maintaining;
    const { writer, reader, worker, projection } = space;
    space.writer = undefined;
    space.reader = undefined;
    space.worker = undefined;
    space.projection = undefined;
    clearInterval(space.daily);
    space.daily = undefined;
    clearTimeout(space.recheck);
    space.recheck = undefined;
    const work = (async () => {
      // The readable files first: their reader holds the database open (a restore in place swaps
      // the folder after this). Files that fail to stop must not keep the worker below from closing.
      await projection?.stop(Math.min(PROJECTION_STOP_MS, ms)).catch(() => undefined);
      for (const connection of [writer, reader]) {
        if (connection === undefined) continue;
        try {
          await connection.close();
        } catch (error) {
          const code = codeOf(error);
          this.#options.log.log("space.close_failed", {
            entry: space.index,
            ...(space.id === undefined ? {} : { space: space.id }),
            ...(code === undefined ? {} : { code }),
          });
        }
      }
      // The worker's close ends its thread even when its shutdown call fails.
      if (worker !== undefined) await worker.close().catch(() => undefined);
    })();
    let timedOut = false;
    try {
      await bounded(work, ms);
    } catch (error) {
      if (error instanceof Timeout) timedOut = true;
    }
    if (worker === undefined) return !timedOut;
    // The worker held the lock beside the writer. Once it closed, the lock is gone with it and its
    // file no longer this service's. A worker that did not close may still write under the lock,
    // so its watch stays until it does: a lost writer.lock still ends the service. The watch
    // belongs to the worker, so no later close of the space ends it.
    if (!timedOut) {
      this.#unwatch(worker);
      return true;
    }
    space.hold(work);
    // A close that failed may have left the worker running: its watch then stays.
    void work.then(
      () => {
        this.#unwatch(worker);
      },
      () => undefined,
    );
    return false;
  }

  /**
   * One close per space. It waits for an open in progress up to `ms`; an open still running after
   * that releases what it took when it ends, or the process exit does. Then it releases what the
   * space still holds, within the same bound.
   */
  #close(space: Hosted, ms: number): Promise<void> {
    space.closing ??= (async () => {
      const t0 = performance.now();
      const deadline = t0 + ms;
      const wasServed = space.state === "open" || space.state === "read_only";
      space.stopping = true;
      if (wasServed) space.state = "closing";
      const busy = space.busy;
      const settled = busy === undefined || (await within(busy, ms));
      if (settled) {
        await within(
          space.maintaining ?? Promise.resolve(),
          Math.max(1, deadline - performance.now()),
        );
        await this.#release(space, Math.max(1, Math.round(deadline - performance.now())));
      } else {
        // The open still runs, and until it ends its worker may hold the space, so nothing else
        // may change or open it. Once it has ended, what it still holds is released here: an open
        // that saw the close released it already, one that did not would keep it. A new open
        // begun since owns what the space holds then, so nothing is taken from it.
        const attempt = space.attempt;
        space.hold(
          busy.then(async () => {
            if (space.attempt !== attempt) return;
            await this.#release(space);
            if (space.attempt === attempt) space.state = "closed";
          }),
        );
      }
      space.state = "closed";
      if (wasServed) {
        this.#options.log.log("space.closed", {
          entry: space.index,
          ...(space.id === undefined ? {} : { space: space.id }),
          ms: Math.round(performance.now() - t0),
        });
      }
    })();
    return space.closing;
  }

  /** #replace for a change that gives the space a new authority: a claim or a restore in place. */
  async #changed(
    space: Hosted,
    change: (
      worker: StorageWorker,
      settings: SpaceSettings,
    ) => Promise<{ spaceId: Id<"sp">; change: SpaceChange }>,
  ): Promise<SpaceChange> {
    const outcome = await this.#replace(space, change);
    if (outcome === undefined) throw new StorageError("STORAGE_MISUSE", "The change made no claim");
    return outcome;
  }

  /**
   * Closes the space, runs `change` in a worker of its own (a restore in place, a claim or a
   * recovery, each under the space's writer.lock), records a new authority this machine has seen,
   * and opens the space again, also when the change failed, unless the person had closed it.
   */
  async #replace(
    space: Hosted,
    change: (
      worker: StorageWorker,
      settings: SpaceSettings,
    ) => Promise<{ spaceId: Id<"sp">; change?: SpaceChange }>,
  ): Promise<SpaceChange | undefined> {
    if (this.#draining || space.replacing !== undefined) {
      throw new StorageError("STORAGE_MISUSE", "The service is stopping, or the space is changing");
    }
    const replacing = this.#replaceNow(space, change);
    space.replacing = replacing;
    try {
      return await replacing;
    } finally {
      space.replacing = undefined;
    }
  }

  async #replaceNow(
    space: Hosted,
    change: (
      worker: StorageWorker,
      settings: SpaceSettings,
    ) => Promise<{ spaceId: Id<"sp">; change?: SpaceChange }>,
  ): Promise<SpaceChange | undefined> {
    // A change that fails leaves a space the person closed, before or meanwhile, closed.
    const closes = space.closes;
    const leftClosed = space.state === "closed";
    await this.#close(space, this.#closeMs);
    if (space.stuck) {
      // A worker that did not close may still hold the space: nothing else may change it.
      throw new StorageError("SPACE_WRITER_TAKEN", "The space's last worker has not closed");
    }
    // Read again: the service may have begun to drain while the space closed.
    if (this.#isDraining()) throw new StorageError("STORAGE_MISUSE", "The service is stopping");
    const settings = this.#settingsFor(space.registered);
    let outcome: { spaceId: Id<"sp">; change?: SpaceChange } | undefined;
    try {
      const worker = await this.#startWorkerBounded();
      try {
        outcome = await change(worker, settings);
      } finally {
        // The worker ends its lock with it; a worker that does not close keeps the watch until
        // it does.
        const closingWorker = worker.close().catch(() => undefined);
        if (await within(closingWorker, this.#closeMs)) {
          this.#unwatch(worker);
        } else {
          void closingWorker.then(() => {
            this.#unwatch(worker);
          });
        }
      }
      // Another database is in the folder now.
      space.damaged = false;
      if (outcome.change !== undefined) {
        try {
          recordSeen(this.#options.settingsDir, outcome.spaceId, outcome.change);
        } catch {
          // The open below records it again when the space opens as this machine's.
        }
      }
      return outcome.change;
    } finally {
      const keepClosed = outcome === undefined && (leftClosed || space.closes !== closes);
      // Read again: the service may have begun to drain meanwhile.
      if (!this.#isDraining() && !keepClosed) {
        space.reset();
        await this.#begin(space);
      }
    }
  }

  /** Where the space's backups go now (space-settings.ts backupsFolderOf). */
  #backupsOf(spaceId: Id<"sp">, settings = this.#settingsFor(spaceId)): SpaceBackups {
    return backupsFolderOf(settings, this.#options.backupRoots(), spaceId);
  }

  #settingsFor(spaceId: Id<"sp">): SpaceSettings {
    try {
      return readSpaceSettings(this.#options.settingsDir, spaceId);
    } catch {
      return {};
    }
  }

  /**
   * The highest next task reference among the other copies of `space` this service knows (a
   * restored copy and its original): a claim or a restore in place of `space` goes on from
   * there, so it never gives a reference one of them gave. Read through a served copy's reader, else
   * through a reader of its own in `worker`. A copy that cannot be read adds nothing.
   */
  async #refFloor(space: Hosted, worker: StorageWorker): Promise<number | undefined> {
    const id = space.id ?? space.registered;
    const self = canonicalFolder(space.folder);
    let floor: number | undefined;
    for (const other of this.#spaces) {
      if (other === space || (other.id ?? other.registered) !== id) continue;
      if (canonicalFolder(other.folder) === self) continue;
      const next = await this.#nextRefOf(other, id, worker).catch(() => undefined);
      if (next !== undefined && (floor === undefined || next > floor)) floor = next;
    }
    return floor;
  }

  /** The next task reference of the copy `space`, while its folder still holds the space `id`. */
  async #nextRefOf(
    space: Hosted,
    id: Id<"sp">,
    worker: StorageWorker,
  ): Promise<number | undefined> {
    const read = async (conn: WorkerConnection): Promise<number | undefined> => {
      const row = await bounded(
        conn.get<{ next_ref?: unknown; space_id?: unknown }>(
          "SELECT next_ref, space_id FROM space WHERE one = 1",
        ),
        this.#openMs,
      );
      const next = row?.next_ref;
      return row?.space_id === id &&
        typeof next === "number" &&
        Number.isSafeInteger(next) &&
        next >= RANGES.taskRef.min &&
        next <= RANGES.taskRef.max + 1
        ? next
        : undefined;
    };
    if (space.reader !== undefined) return read(space.reader);
    // The one column, read as it is: a copy that no longer opens as a space (damaged, or newer
    // than this build) still gave out its references.
    const conn = await bounded(
      worker.open(join(space.folder, DATABASE_FILE), "reader"),
      this.#openMs,
    );
    try {
      return await read(conn);
    } finally {
      await conn.close().catch(() => undefined);
    }
  }
}
