// The service's side of `ttasks space`: rpc
// methods `space/*`, registered in the handler table (endpoint.ts). Every one but those that only
// read (`space/list`, `space/backups`) is a user-only operation: the method table lets only
// `cli-interactive` call them, and each checks the class again, so another transport that reaches
// them refuses agents too.
//
//   space/list      the registered spaces with their state and folder, and the default space
//   space/create    a new space folder, then served          (createSpace, in a worker)
//   space/open      serve a space folder while the service runs; `retry_migration` tries a failed
//                   migration again
//   space/close     close one space while the service keeps running
//   space/forget    take a closed space off the list and out of machine.toml; no file is touched
//   space/backup    a manual backup                           (backupSpace, kind manual)
//   space/backups   the backups and leftovers of a space      (listBackups)
//   space/export    an export bundle in `<space>/exports`     (exportBundle, backup or fork mode;
//                   transfer waits for the machine keys and states)
//   space/restore   a backup or a bundle into a new folder,   (restoreBackup, then served)
//                   a read-only copy, or in place, claimed    (SpaceManager.restoreInPlace)
//                   with a new epoch; `latest` of a space:    (restoreLatest)
//                   its newest backup that verifies, into a new folder
//   space/rescue    the rows that can still be read, into     (rescueSpace)
//                   `exchange/rescued/`
//   space/claim     claim a read-only copy                    (SpaceManager.claim)
//   space/recover   play a rollback journal back              (SpaceManager.recover)
//   view/rebuild    the space's readable files refreshed: each project's folder gets its current
//                   name and every file is rendered again (SpaceManager.rebuildView). Nothing
//                   they cannot prove they wrote is removed. Settings' Refresh is the same verb.
//
// A space in a synced folder opens read-only until the person confirms the folder is
// excluded from sync (`space/open` with `excluded`), and one on a network file system is never
// written. A new folder for a space (create, restore into a new folder) is checked first: a
// network file system is refused, and a new space in a synced folder opens read-only.
//
// The service opens machine.toml's `[[spaces]]` at start, and the verbs record what they
// do there (space-records.ts), so what a person last did to a space holds after a restart: create,
// open, a restore and a claim leave the space's entry enabled, close leaves it `enabled = false`.
// An entry opens only as the one space it names.
//
// A space is named by its folder, its ID or its name. A restored copy has its original's ID, but one
// folder serves a space at a time (spaces.ts): opening a copy while another is served is refused
// with what is open and how to look at the copy instead, so an ID or a name always means the folder
// that serves the space (ops/copies.ts).
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { CLI_NAME, PRODUCT_NAME, SHIPPED_FOLDERS } from "@ttasks/brand";
import { AppError } from "@ttasks/contracts";
import { shellLine } from "@ttasks/launch";
import {
  backupFault,
  backupHistories,
  historiesAcross,
  exportsFolder,
  isId,
  listBackups,
  readManifest,
  StorageError,
  type Id,
  type MachineInfo,
  type MissingFile,
} from "@ttasks/storage";
import type { JsonObject } from "@ttasks/bridge/protocol";
import type { ConnectionClass } from "../local/index.ts";
import { ambiguousError, findSpace, isAmbiguity } from "../ops/copies.ts";
import { isUserClass, principalOf } from "../ops/index.ts";
import { overLimit, storageFailureBody } from "./space-errors.ts";
import {
  AdminFailed,
  historyView,
  missingNames,
  runAdmin,
  type AdminResult,
} from "./space-admin.ts";
import {
  because,
  forgetSpaceRecord,
  notRememberedLine,
  recordSpace,
  type SpaceChange,
  type SpaceRecordsHost,
} from "./space-records.ts";
import type { Backups } from "./backups.ts";
import {
  backupsFolderOf,
  isFolder,
  missingFolderOf,
  readSpaceSettings,
  readyBackupsFolder,
  type SpaceBackups,
} from "./space-settings.ts";
import { OtherCopyOpen, restoredOf, type Restored } from "./restored.ts";
import { claimable, DAMAGED_REFUSAL } from "./space-ways.ts";
import { standardSpace } from "./standard-space.ts";
import type { SpaceManager, SpaceView } from "./spaces.ts";
import { newSpaceRefusal, type FolderCheck } from "./sync-folders.ts";

/**
 * The warning at a claim: the copy becomes this machine's, and another machine that still
 * has the space goes on without it.
 */
export const CLAIM_WARNING =
  "If another computer still has this space, its later changes will not appear here.";

export interface SpaceVerbsHost {
  readonly manager: Pick<
    SpaceManager,
    | "list"
    | "open"
    | "close"
    | "forget"
    | "forgettable"
    | "claim"
    | "restoreInPlace"
    | "recover"
    | "folderOf"
    | "checkFolder"
    | "confirmExcluded"
    | "rebuildView"
    | "viewFiles"
    | "repairSearch"
    | "backedUp"
    | "backupBegun"
    | "incarnationOf"
    | "checkDamaged"
    | "pageWay"
    | "shown"
  >;
  readonly machine: MachineInfo;
  /** The state folder, for each space's machine-local settings (space-settings.ts). */
  readonly settingsDir: string;
  /** This computer's backups folders (backups.ts). */
  readonly backups: Pick<Backups, "roots" | "rootFolders" | "foldersOf">;
  /** The machine's default space, which `space/list` names. */
  readonly defaultSpace?: () => string | undefined;
  /** Unsets the default when it names this space, which `space/forget` took off the list. */
  readonly clearDefault?: (id: string) => Promise<void>;
  /** Makes a space the default, as the person's first own space when a second one comes. */
  readonly makeDefault?: (id: string) => Promise<unknown>;
  /** The folder of TTasks's own spaces: the ones that come with the app are in it by name. */
  readonly spacesFolder?: string;
  /** Where the verbs record what they did (machine.toml, space-records.ts). None: no record. */
  readonly records?: SpaceRecordsHost;
}

type Verb = (params: JsonObject, cls: ConnectionClass) => Promise<unknown>;

const invalid = (path: string, message: string): AppError =>
  new AppError({
    code: "invalid_input",
    message: `${message}.`,
    data: { issues: [{ path, message }] },
  });

const text = (params: JsonObject, key: string, max = 4096): string | undefined => {
  const value = params[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value === "" || value.length > max) {
    throw invalid(key, "Expected text");
  }
  return value;
};

const required = (params: JsonObject, key: string, max?: number): string => {
  const value = text(params, key, max);
  if (value === undefined) throw invalid(key, "Required");
  return value;
};

/** A flag: true, or absent for false. */
const flag = (params: JsonObject, key: string): boolean => {
  const value = params[key];
  if (value === undefined || value === false) return false;
  if (value !== true) throw invalid(key, "Expected true or false");
  return true;
};

/** What the folder check found, for the person (no path: the caller named the folder). */
const checkData = (check: FolderCheck): JsonObject => ({
  verdict: check.verdict,
  ...(check.provider === undefined ? {} : { provider: check.provider }),
  ...(check.fs === undefined ? {} : { fs: check.fs }),
  ...(check.conflicts.length === 0 ? {} : { conflicts: [...check.conflicts] }),
});

/** A new space folder on a network file system is refused: a space is never written there. */
function refuseNetwork(check: FolderCheck, key: string): void {
  const message = newSpaceRefusal(check);
  if (message === undefined) return;
  throw new AppError({
    code: "invalid_input",
    message,
    data: {
      issues: [{ path: key, message: "On a network file system" }],
      folder_check: checkData(check),
    },
  });
}

/** An absolute path the CLI resolved: never a relative one, which would be the service's cwd. */
const absolute = (params: JsonObject, key: string): string => {
  const value = required(params, key);
  if (!isAbsolute(value)) throw invalid(key, "Expected an absolute path");
  return resolve(value);
};

function userOnly(cls: ConnectionClass): void {
  if (!isUserClass(cls)) {
    throw new AppError({
      code: "forbidden",
      message: "Only the user can do this.",
      hint: `Ask the user to do this in ${PRODUCT_NAME}.`,
      data: { rule: "user_only" },
    });
  }
}

/** A person's backup of a damaged space that could not hold all of it: the space's own words. */
function damagedBackup(words: string | undefined): AppError {
  return new AppError({
    code: "read_only",
    message: `No backup was made: the space's database file is damaged in what a backup must read. ${words ?? DAMAGED_REFUSAL}`,
    data: { reason: "damaged", retryable: false },
  });
}

/** A backup refused for its format, which its own words name (space-errors.ts). */
const hasOwnWords = (error: unknown): boolean =>
  error instanceof StorageError &&
  (error.code === "SPACE_VERSION_UNKNOWN" ||
    error.code === "SPACE_TOO_NEW" ||
    error.code === "SPACE_SCHEMA_FOREIGN");

/** A backup a restore in place found damaged: the page offers the one before it. */
function doesNotRestore(backup: string): AppError {
  return new AppError({
    code: "invalid_input",
    message: `The backup ${backup} does not restore. Nothing was changed.`,
    data: { reason: "backup_damaged", backup },
  });
}

/**
 * A backups folder this machine set for a space that is not there: a drive that is not connected,
 * a folder moved. Said as such, never as a folder without backups.
 */
function backupsAway(folder: string): AppError {
  return new AppError({
    code: "not_found",
    message: `The backups folder for this space is not there: ${folder}`,
    hint: "If it is on a drive that is not connected, connect it. Otherwise create the folder.",
    data: { reason: "backups_folder_missing", folder },
  });
}

/** When the newest backup of a space's folders was made. */
const newest = (group: {
  readonly folders: readonly (
    | { readonly backups: readonly { readonly created_at: string }[] }
    | {
        readonly away: true;
      }
  )[];
}): string =>
  group.folders
    .flatMap((f) => ("backups" in f ? f.backups : []))
    .reduce((at, b) => (b.created_at > at ? b.created_at : at), "");

/** The space an admin job made: a create's new space, a restore's read-only copy. */
function spaceOf(result: AdminResult): Id<"sp"> {
  if (result.kind !== "create" && result.kind !== "restore") {
    throw new AppError({ code: "internal", message: "No space." });
  }
  return result.spaceId;
}

const EXPORT_MODES = ["backup", "fork"] as const;

/**
 * A view rebuild of a space that is not open here: it needs the space open first, so a retry on
 * its own does not help.
 */
export function viewNotKept(state: string): AppError {
  return new AppError({
    code: "space_unavailable",
    message: `${PRODUCT_NAME} keeps a space's view only while the space is open on this computer.`,
    hint: `Run ${CLI_NAME} space list to see why it is not open.`,
    data: { reason: "not_served", retryable: false, state },
  });
}

/**
 * A backup made now that failed, as `ttasks space backup` and Back up now say it: one that was made
 * and kept but failed its trial restore is told from one that was not made. A bundle's size limit
 * keeps its own words.
 */
export function backupFailure(error: unknown): AppError {
  if (
    !(error instanceof AdminFailed) ||
    (error.code !== "BACKUP_FAILED" && error.code !== "BUNDLE_LIMIT_EXCEEDED") ||
    overLimit(error.limit) !== undefined
  ) {
    return failure(error);
  }
  const body = storageFailureBody(error.code, undefined, error.limit);
  const full = error.code === "BUNDLE_LIMIT_EXCEEDED";
  const made = error.backup;
  if (made !== undefined) {
    return new AppError({
      ...body,
      message: full
        ? `The backup ${made} was made, but the disk lacks the free space for its trial restore.`
        : `The backup ${made} was made, but it does not pass a trial restore.`,
      hint: full ? "Free some space, then make a new one." : "Make a new one.",
    });
  }
  if (full) {
    return new AppError({
      ...body,
      message: "No backup was made: the disk is nearly full.",
      hint: "Free some space, then back up again.",
    });
  }
  return new AppError({
    ...body,
    message: "No backup was made.",
    hint: "Check that the disk has free space and that the backups folder can be written, then try again.",
    data: { ...body.data, retryable: true },
  });
}

/** A claim that failed: before its commit, so the space is as it was. */
function claimFailure(error: unknown): AppError {
  if (
    error instanceof StorageError &&
    (error.code === "BACKUP_FAILED" || error.code === "BUNDLE_LIMIT_EXCEEDED")
  ) {
    const full = error.code === "BUNDLE_LIMIT_EXCEEDED";
    return new AppError({
      ...storageFailureBody(error.code),
      message: `No backup could be made, so nothing was changed${full ? ": the disk is nearly full" : ""}.`,
    });
  }
  return failure(error);
}

/** A storage failure, or a worker's code, as the registry's error body. */
function failure(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof StorageError && error.code === "FILES_MISSING") {
    return filesMissing(error.files ?? []);
  }
  if (error instanceof AdminFailed || error instanceof StorageError) {
    const body = storageFailureBody(error.code, error.backup, error.limit);
    // A failed backup says what failed in it, by its code: its own words name no cause.
    const cause = error.code === "BACKUP_FAILED" ? error.causeCode : undefined;
    return new AppError(
      cause === undefined
        ? body
        : {
            ...body,
            message: `${body.message} Its cause: ${cause}.`,
            data: { ...body.data, cause_code: cause },
          },
    );
  }
  return new AppError({ code: "internal", message: "Something went wrong in the service." });
}

/** The most file names a refusal lists. */
const NAMES_SHOWN = 10;

/**
 * A restore in place refused because neither the backup nor the space holds some files: which,
 * and how to restore without them. The rows stay; only those files' bytes would be gone.
 */
function filesMissing(files: readonly { readonly name: string }[]): AppError {
  const names = files.map((f) => f.name);
  const more = names.length - NAMES_SHOWN;
  const listed =
    names.slice(0, NAMES_SHOWN).join(", ") + (more > 0 ? `, and ${String(more)} more` : "");
  return new AppError({
    code: "invalid_input",
    message: `Neither the backup nor the space holds ${names.length === 1 ? "this file" : `these ${String(names.length)} files`} the backup's notes attach: ${listed}. Nothing was restored.`,
    hint: `Restore it with its notes, without these files: add --without-missing-files. Or restore another backup.`,
    data: { reason: "files_missing", files: names },
  });
}

/**
 * `latest` that restored nothing. It stops at the first backup it cannot judge, and never takes
 * another copy's work for this copy's, so the way on is a backup the person names: the answer
 * says how to see them and how to restore one.
 */
function latestFailure(error: unknown): AppError {
  const failed = failure(error);
  if (failed.hint !== undefined || failed.data["cause"] === undefined) return failed;
  return new AppError({
    ...failed.toBody(),
    hint: `${CLI_NAME} space backups <space> lists every backup with its state, also those of another copy of the space. Restore one by its name: ${CLI_NAME} space restore <name> <space> --to <folder>`,
  });
}

/**
 * What a crash can leave beside a space or in it, by name: a create's
 * `.<slug>.creating-*` folder, a restore's `.<slug>.restoring-*` staging folder, the
 * `<slug>.replaced-*` folder a restore in place keeps, `.space.json.tmp-*` files, an export's
 * `exports/.export.tmp-*` work folder and a rescue's `exchange/rescued/.rescue.tmp-*` scratch
 * folder. Listed for the person, never removed here: a staging, work or scratch folder may belong
 * to a create, restore, export or rescue still running.
 */
function leftoversOf(folder: string): string[] {
  const slug = basename(folder);
  const found: string[] = [];
  const names = (dir: string): string[] => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };
  for (const name of names(dirname(folder))) {
    if (
      name.startsWith(`.${slug}.creating-`) ||
      name.startsWith(`.${slug}.restoring-`) ||
      name.startsWith(`${slug}.replaced-`)
    ) {
      found.push(join(dirname(folder), name));
    }
  }
  for (const name of names(folder)) {
    if (name.startsWith(".space.json.tmp-")) found.push(join(folder, name));
  }
  const exports = join(folder, "exports");
  for (const name of names(exports)) {
    if (name.startsWith(".export.tmp-")) found.push(join(exports, name));
  }
  const rescued = join(folder, "exchange", "rescued");
  for (const name of names(rescued)) {
    if (name.startsWith(".rescue.tmp-")) found.push(join(rescued, name));
  }
  return found.sort();
}

/** Whether `folder` holds a space: its space.json or its database is there. */
function holdsSpace(folder: string): boolean {
  try {
    return readManifest(folder).state === "present" || existsSync(join(folder, "space.db"));
  } catch {
    return existsSync(join(folder, "space.db"));
  }
}

/** A command for the person to run, quoted for their shell, or its pattern when it cannot be. */
const command = (words: readonly string[], pattern: string): string =>
  shellLine(process.platform, [CLI_NAME, ...words]) ?? `${CLI_NAME} ${pattern}`;

/**
 * A create into a folder that is there already: when the folder holds a space, the way to serve it
 * is to open it, which the answer names.
 */
function existsAnswer(error: AppError, folder: string): AppError {
  if (error.data["cause"] !== "SPACE_EXISTS" || !holdsSpace(folder)) return error;
  const body = error.toBody();
  return new AppError({
    ...body,
    message: "A space is already in that folder.",
    data: { ...body.data, holds_space: true },
    hint: `Open it with: ${command(["space", "open", folder], "space open <folder>")}`,
  });
}

/** Why a space is not claimed now. */
function notClaimable(view: SpaceView): AppError {
  // A restored copy that something else keeps read-only (a synced folder, a newer build): that
  // comes first, in its own words.
  if (view.restored !== undefined && view.message !== undefined) {
    return new AppError({
      code: "invalid_input",
      message: `This restored copy cannot be claimed yet. ${view.message}`,
      data: { issues: [{ path: "space", message: "Read-only for another reason" }] },
    });
  }
  return new AppError({
    code: "invalid_input",
    message:
      view.state === "open"
        ? "This space takes writes on this computer already: there is nothing to claim."
        : "Only a restored copy, or a space another computer used last, is claimed, and this space is neither.",
    data: { issues: [{ path: "space", message: "Not a restored copy or another's space" }] },
  });
}

/** When a copy was restored, for a person: the service's local day and time. */
const restoredWhen = (restored: Restored): string =>
  new Date(restored.at).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** What `folder` holds, for a person: a copy restored when and from which backup, or a copy. */
function copyWords(folder: string): string {
  let restored: Restored | undefined;
  try {
    const read = readManifest(folder);
    restored = read.state === "present" ? restoredOf(read.manifest?.transfer) : undefined;
  } catch {
    restored = undefined;
  }
  if (restored === undefined) return "This folder holds another copy of it.";
  const from = restored.backup === undefined ? "" : ` from the backup ${restored.backup}`;
  return `This folder holds a copy of it restored on ${restoredWhen(restored)}${from}.`;
}

/**
 * How a person closes the copy that is open, so the command works as printed in any shell: by the
 * space's name, which means the one folder that serves it; by its ID when another space has that
 * name too; by its folder when the name is not known.
 */
function closeCommand(error: OtherCopyOpen, spaces: readonly SpaceView[]): string {
  const name = error.spaceName;
  const shared =
    name !== undefined &&
    spaces.some(
      (view) =>
        view.name?.toLowerCase() === name.toLowerCase() &&
        (view.id ?? view.registered) !== error.spaceId,
    );
  return command(
    ["space", "close", shared ? error.spaceId : (name ?? error.open)],
    "space close <folder>",
  );
}

/**
 * The refusal of an open of `folder` while another folder serves its space (one copy at a time):
 * what is open, what this folder is, and how to look at it instead.
 */
function otherCopyRefusal(
  error: OtherCopyOpen,
  folder: string,
  spaces: readonly SpaceView[],
): AppError {
  const name = error.spaceName ?? "This space";
  const close = closeCommand(error, spaces);
  return new AppError({
    code: "invalid_input",
    message: `${name} is open from ${error.open}. ${copyWords(folder)} Two copies of one space are never open together.`,
    hint: `To look inside this copy, close ${name} first (${close}), then open this folder again.`,
    data: {
      issues: [{ path: "path", message: "Another copy of this space is open" }],
      reason: "other_copy_open",
    },
  });
}

/**
 * One table per host, whichever transport asks for it (the socket's handler table, the page's
 * routes): the verbs that add a space share one queue.
 */
const tables = new WeakMap<SpaceVerbsHost, Readonly<Record<string, Verb>>>();

export function spaceVerbs(host: SpaceVerbsHost): Readonly<Record<string, Verb>> {
  const made = tables.get(host);
  if (made !== undefined) return made;
  const table = makeSpaceVerbs(host);
  tables.set(host, table);
  return table;
}

function makeSpaceVerbs(host: SpaceVerbsHost): Readonly<Record<string, Verb>> {
  const { manager } = host;

  /** The spaces a person sees and names: every entry but those they forgot. */
  const listed = (): SpaceView[] => manager.list().filter((view) => view.forgotten !== true);

  /** The person's own spaces that are not closed: not one that comes with the app. */
  const shipped = new Set(
    host.spacesFolder === undefined
      ? []
      : SHIPPED_FOLDERS.map((name) => resolve(host.spacesFolder ?? "", name)),
  );
  const own = (): string[] =>
    listed().flatMap((view) => {
      const id = view.id ?? view.registered;
      if (id === undefined || view.state === "closed") return [];
      return shipped.has(resolve(manager.folderOf(view.entry))) ? [] : [id];
    });

  /**
   * With no default, the person's first own space becomes it once another space comes: the one
   * that was there, or the only own one now (beside a space that comes with the app, which never
   * becomes the default by itself). Several of their own and none chosen: Make default asks them.
   */
  const settleDefault = async (before: readonly string[]): Promise<void> => {
    if (host.makeDefault === undefined || host.defaultSpace?.() !== undefined) return;
    const after = own();
    const first = before.length === 1 && after.includes(before[0] ?? "") ? before[0] : undefined;
    const pick = first ?? (after.length === 1 ? after[0] : undefined);
    if (pick === undefined || listed().length < 2) return;
    // A default that could not be written leaves the choice to the person.
    await host.makeDefault(pick).catch(() => undefined);
  };

  /**
   * The verbs that add a space to the service (create, open, restore into a new folder) run one
   * at a time: a create picks its reference prefix from the registered spaces, so a second create
   * must see the first one registered, or both could take the same prefix.
   */
  let registering: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(work: () => Promise<T>): Promise<T> => {
    const adding = async (): Promise<T> => {
      const before = own();
      const result = await work();
      await settleDefault(before);
      return result;
    };
    const run = registering.then(adding, adding);
    registering = run.catch(() => undefined);
    return run;
  };

  const describe = (view: SpaceView) => {
    const folder = manager.folderOf(view.entry);
    const leftovers = leftoversOf(folder);
    // A space not served since the start has no name read yet: its space.json names it, as the
    // page names it.
    const name = view.name ?? standardSpace(folder, basename(folder))?.name;
    return {
      ...view,
      ...(name === undefined ? {} : { name }),
      folder,
      ...(leftovers.length === 0 ? {} : { leftovers }),
    };
  };

  /**
   * A space by folder, ID or name (ops/copies.ts): an absolute path is a folder and only
   * a folder, so a space whose name looks like a path never stands in for the space at that path;
   * an ID or a name means the folder that serves the space, else the first one listed. A space not
   * served yet is found by the ID its entry names; it has no name until it is served.
   */
  const find = (wanted: string): SpaceView => {
    const copies = listed().map((view) => ({
      view,
      id: view.id ?? view.registered,
      name: view.name,
      state: view.state,
      reason: view.reason,
      folder: manager.folderOf(view.entry),
    }));
    const found = findSpace(copies, wanted);
    if (isAmbiguity(found)) throw ambiguousError();
    if (found !== undefined) return found.view;
    throw new AppError({
      code: "not_found",
      message: isAbsolute(wanted)
        ? "The service has no space in that folder."
        : "The service has no space by that ID or name.",
      hint: `Run ${CLI_NAME} space list.`,
    });
  };

  /**
   * Records in machine.toml what the verb did to `view`'s space (space-records.ts), and says so in
   * the answer: `remembered`, and when it is false, the plain line why a restart will not keep it.
   */
  const remember = (
    view: SpaceView,
    enabled: boolean,
    extra: Pick<SpaceChange, "repoint" | "others"> = {},
  ): JsonObject => {
    const id = view.id ?? view.registered;
    if (host.records === undefined || id === undefined) return {};
    const folder = manager.folderOf(view.entry);
    const done = recordSpace(host.records, { folder, id, enabled, ...extra });
    if (done.remembered) return { remembered: true };
    // Once the file is fixed, `space open` or `space close` of the folder records the state the verb
    // left: they do nothing more to a space already open or closed, while a create, a restore, a
    // claim or a recovery cannot simply be run again.
    const again = enabled
      ? command(["space", "open", folder], "space open <folder>")
      : command(["space", "close", folder], "space close <folder>");
    return {
      remembered: false,
      not_remembered: notRememberedLine(done.why, enabled, again, id, extra.repoint === true),
    };
  };

  const viewOf = (entry: number): SpaceView => {
    const view = manager.list()[entry];
    if (view === undefined)
      throw new AppError({ code: "internal", message: "A space is missing." });
    return view;
  };

  /**
   * Serves the copy a restore just made in `folder`. While another folder serves its space, the
   * copy stays closed and the answer says how to look inside it (one copy at a time). Nothing is
   * recorded for it then: `space open` of the folder serves and records it.
   */
  const openRestored = async (
    folder: string,
    id: Id<"sp">,
    extra: JsonObject,
  ): Promise<JsonObject> => {
    let entry: number;
    try {
      entry = await manager.open(folder, id);
    } catch (error) {
      if (!(error instanceof OtherCopyOpen)) throw error;
      const name = error.spaceName ?? "The space";
      const close = closeCommand(error, manager.list());
      const open = command(["space", "open", folder], "space open <folder>");
      return {
        folder,
        read_only_copy: true,
        ...extra,
        not_opened: `${name} is open from ${error.open}, and two copies of one space are never open together, so the copy is not opened. To look inside it, close ${name} first (${close}), then run: ${open}`,
      };
    }
    const view = viewOf(entry);
    return {
      space: describe(view),
      read_only_copy: true,
      ...extra,
      ...remember(view, true, { repoint: true }),
    };
  };

  /** Where the space's backups go now (space-settings.ts backupsFolderOf). */
  const backupsOf = (view: SpaceView): SpaceBackups => {
    const id = view.id ?? view.registered;
    if (id === undefined) throw invalid("space", "The space's ID is not known yet");
    return backupsFolderOf(readSpaceSettings(host.settingsDir, id), host.backups.roots(), id);
  };

  /**
   * A backup of the space now, proven by a trial restore, into its backups folder and nowhere
   * else. A damaged space's copy is made again from its tables (storage's rebuild).
   */
  const backupNow = (view: SpaceView) => {
    const folder = backupsOf(view);
    const dir = readyBackupsFolder(folder);
    // As for the daily backup: none goes to another folder in place of one that is not there.
    if (dir === undefined || !existsSync(dir)) throw backupsAway(missingFolderOf(folder));
    return runAdmin({
      kind: "backup",
      folder: manager.folderOf(view.entry),
      backupDir: dir,
      ...(view.reason === "damaged" ? { rebuild: true } : {}),
    });
  };

  /**
   * The backups a restore in place of `view` may take, newest first by the work they hold: this
   * copy's own history only, complete ones, in every backups folder that holds the space's backups
   * (its folder now first), after `before` when it is given. Refused when its folder now is not
   * there, whatever an earlier folder holds: the newest backups may be on that drive. Refused with
   * the way on when there is none: another copy's backup the person names, or a rescue of what can
   * still be read.
   */
  const ownBackups = (view: SpaceView, before?: string) => {
    const spaceId = view.id ?? view.registered;
    if (spaceId === undefined) throw invalid("space", "The space's ID is not known yet");
    const folders = host.backups.foldersOf(spaceId);
    if (folders[0]?.present === false) throw backupsAway(missingFolderOf(backupsOf(view)));
    const listings = folders.filter((f) => f.present).map((f) => listBackups(f.dir));
    const incarnation = manager.incarnationOf(view.entry);
    const histories = historiesAcross(listings, spaceId);
    const own = histories.find((h) => h.incarnation === incarnation)?.backups ?? [];
    const complete = own.filter((b) => b.state === "ok");
    const at = before === undefined ? -1 : complete.findIndex((b) => b.name === before);
    const left = complete.slice(at + 1);
    if (left.length > 0) return left;
    const others = histories.some(
      (h) => h.incarnation !== incarnation && h.backups.some((b) => b.state === "ok"),
    );
    throw new AppError({
      code: "not_found",
      message:
        before !== undefined
          ? "No older backup of this copy of the space is there. Nothing was changed."
          : "No complete backup of this copy of the space is there. Nothing was changed.",
      hint: others
        ? `${CLI_NAME} space backups <space> lists another copy's backups. Restore one by its name: ${CLI_NAME} space restore <name> --in-place <space>`
        : `To write out what can still be read: ${CLI_NAME} space rescue <space>`,
      data: { reason: "no_backup", folders: folders.map((f) => f.dir) },
    });
  };

  /**
   * Restores `backup`, one of ownBackups, in place of the space. A backup that does not restore is
   * refused as `backup_damaged`, so the one before it can be offered; other failures stop.
   */
  const restoreOwn = async (
    view: SpaceView,
    backup: { name: string; file: string },
    options: { readonly withoutMissingFiles: boolean },
  ) => {
    try {
      return await manager.restoreInPlace(view.entry, backup.file, options);
    } catch (error) {
      if (backupFault(error, backup.file) !== "damaged" || hasOwnWords(error)) throw failure(error);
      throw doesNotRestore(backup.name);
    }
  };

  /** A backup failed for the damage itself: its tables do not read whole. */
  const lostToDamage = (error: unknown): boolean =>
    error instanceof AdminFailed &&
    (error.code === "STORAGE_CORRUPT" || error.causeCode === "STORAGE_CORRUPT");

  /**
   * The backup a restore in place of a damaged space takes first: a new one of all its database
   * still holds, when its tables read whole and no index knows rows they lost. Undefined when the
   * damage itself keeps it from being whole; any other failure stops the restore with its cause.
   */
  const freshOfDamaged = async (view: SpaceView): Promise<string | undefined> => {
    if (view.reason !== "damaged") return undefined;
    try {
      const done = await backupNow(view);
      return done.kind === "backup" ? done.backup.name : undefined;
    } catch (error) {
      if (lostToDamage(error)) return undefined;
      throw failure(error);
    }
  };

  /**
   * What a restore in place answers: the space now, the backup it came from, and whether it is a
   * new backup of all the damaged database held, in which nothing was seen missing (`whole`).
   */
  const restoredAnswer = (
    entry: number,
    backup: { name: string; createdAt: number },
    whole: boolean,
    change: {
      epoch: number;
      incarnation: string;
      missing: readonly MissingFile[];
      replaced: string;
    },
  ) => {
    const restored = viewOf(entry);
    return {
      space: describe(restored),
      backup: backup.name,
      made_at: new Date(backup.createdAt).toISOString(),
      whole,
      epoch: change.epoch,
      incarnation: change.incarnation,
      replaced: change.replaced,
      ...missingNames(change.missing),
      ...remember(restored, true),
    };
  };

  /**
   * One folder's backups of the space `id`. Each copy of the space writes its own history (a copy
   * claimed on another machine, one a restore in place replaced): this copy's (`own`) first, then
   * the one written to last.
   */
  const backupsIn = (
    listing: ReturnType<typeof listBackups>,
    id: Id<"sp"> | undefined,
    own?: string,
  ) => {
    const histories = id === undefined ? [] : backupHistories(listing, id);
    const ordered = [
      ...histories.filter((h) => h.incarnation === own),
      ...histories.filter((h) => h.incarnation !== own),
    ];
    return {
      folder: listing.folder,
      histories: ordered.map((h) => ({
        ...historyView(h),
        ...(own === undefined ? {} : { this_copy: h.incarnation === own }),
      })),
      // A backup whose sidecar does not read names no history, and is listed last.
      backups: [
        ...ordered.flatMap((h) => h.backups),
        ...listing.backups.filter((b) => b.sidecar === undefined),
      ].map((b) => ({
        name: b.name,
        state: b.state,
        created_at: new Date(b.createdAt).toISOString(),
        ...(b.sidecar === undefined
          ? {}
          : {
              kind: b.sidecar.kind,
              history: b.sidecar.incarnation,
              epoch: b.sidecar.epoch,
              seq: b.sidecar.seq,
              size: b.sidecar.size,
              compressed_size: b.sidecar.compressed_size,
            }),
      })),
      leftovers: listing.leftovers,
    };
  };

  /**
   * A space's backups in every backups folder that holds them. For a space on this computer
   * (`listed`), its folder now first and marked `current`, named with `away` when it is not there.
   * Any other folder is named only when it holds some of the space's backups or leftovers.
   */
  type FolderBackups = (
    ReturnType<typeof backupsIn> | { readonly folder: string; readonly away: true }
  ) & { readonly current?: true };
  const spaceBackups = (id: Id<"sp">, listed: boolean, own?: string): FolderBackups[] =>
    host.backups.foldersOf(id).flatMap(({ dir, present }, i): FolderBackups[] => {
      const current = listed && i === 0 ? ({ current: true } as const) : {};
      if (!present) return "current" in current ? [{ folder: dir, away: true, ...current }] : [];
      const listing = backupsIn(listBackups(dir), id, own);
      const empty = listing.backups.length === 0 && listing.leftovers.length === 0;
      return !("current" in current) && empty ? [] : [{ ...listing, ...current }];
    });

  /**
   * The file of the backup `name` of the space `of`, in whichever of its backups folders holds it,
   * its folder now first. Not found: the answer names the folders looked in.
   */
  const backupNamed = (of: SpaceView, name: string): string => {
    const id = of.id ?? of.registered;
    if (id === undefined) throw invalid("of", "The space's ID is not known yet");
    const folders = host.backups.foldersOf(id).filter((f) => f.present);
    const found = folders.map((f) => join(f.dir, name)).find((file) => existsSync(file));
    if (found !== undefined) return found;
    throw new AppError({
      code: "not_found",
      message: `No backup ${name} of this space is in ${folders.map((f) => f.dir).join(", ")}`,
      hint: `${CLI_NAME} space backups <space> lists every backup of the space, in each folder.`,
      data: { reason: "no_backup", folders: folders.map((f) => f.dir) },
    });
  };

  /**
   * The backups of every space this computer keeps backups of, by space: each listed space's, then
   * those of spaces no longer listed (removed, or forgotten), newest first. A space is known by its
   * ID, whichever folders its backups are in. Only reads.
   */
  const everySpacesBackups = () => {
    // A space forgotten since the service started is still known by its name.
    const named = (id: string) => {
      const name = manager.list().find((v) => (v.id ?? v.registered) === id)?.name;
      return name === undefined ? {} : { name };
    };
    const seen = new Set<string>();
    const groups = [];
    for (const view of listed()) {
      const id = view.id ?? view.registered;
      if (id === undefined || seen.has(id)) continue;
      seen.add(id);
      groups.push({
        id,
        listed: true,
        ...named(id),
        folders: spaceBackups(id, true, manager.incarnationOf(view.entry)),
      });
    }
    const others = new Set<Id<"sp">>();
    for (const root of host.backups.rootFolders()) {
      if (!isFolder(root)) continue;
      for (const name of readdirSync(root)) {
        if (isId(name, "sp") && !seen.has(name)) others.add(name);
      }
    }
    const gone = [...others]
      .map((id) => ({ id, listed: false, ...named(id), folders: spaceBackups(id, false) }))
      .filter((g) => g.folders.length > 0)
      .sort((a, b) => newest(b).localeCompare(newest(a)));
    return [...groups, ...gone];
  };

  return {
    "space/list": () =>
      Promise.resolve({
        spaces: listed().map(describe),
        default: host.defaultSpace?.() ?? null,
      }),

    "space/create": async (params, cls) => {
      userOnly(cls);
      const name = required(params, "name", 100);
      const folder = absolute(params, "path");
      const refPrefix = text(params, "ref_prefix", 6);
      return oneAtATime(async () => {
        const taken = listed().flatMap((v) => (v.ref_prefix === undefined ? [] : [v.ref_prefix]));
        try {
          // Never written on a network file system. In a synced folder the new space
          // opens read-only, with the words that say why.
          refuseNetwork(await manager.checkFolder(folder), "path");
          const created = await runAdmin({
            kind: "create",
            folder,
            name,
            ...(refPrefix === undefined ? {} : { refPrefix }),
            takenPrefixes: taken,
            machineId: host.machine.id,
            ownerLabel: "user",
          });
          // The entry opens only as the space just made, from now on also after a
          // restart: the folder was not there, so an entry it had names this space now.
          const entry = await manager.open(folder, spaceOf(created));
          const view = viewOf(entry);
          return { space: describe(view), ...remember(view, true, { repoint: true }) };
        } catch (error) {
          throw existsAnswer(failure(error), folder);
        }
      });
    },

    "space/open": async (params, cls) => {
      userOnly(cls);
      const folder = absolute(params, "path");
      // "It is excluded, open anyway": the person confirms this folder is excluded from
      // sync, for this machine and this folder.
      const excluded = flag(params, "excluded");
      // A migration that failed is tried again, now, behind a new barrier backup.
      // Only the person asks for it: every copy it makes is one act of theirs.
      const retryMigration = flag(params, "retry_migration");
      if (!existsSync(folder)) {
        throw new AppError({
          code: "not_found",
          message: `No folder is at ${manager.shown(folder)}.`,
        });
      }
      // A backup or an export, carried from another computer or taken from the backups folder,
      // is a file: it becomes a space by a restore into a new folder.
      if (statSync(folder).isFile()) {
        throw new AppError({
          code: "invalid_input",
          message: `${manager.shown(folder)} is a file. A space is a folder.`,
          hint:
            "If it is a backup or an export, restore it into a new folder and claim the copy " +
            `to work in it: ${command(["space", "restore", folder], "space restore <file>")} ` +
            `--to <new folder>, then ${CLI_NAME} space claim <new folder>.`,
        });
      }
      return oneAtATime(async () => {
        try {
          let entry: number;
          try {
            entry = await manager.open(folder, undefined, { retryMigration });
          } catch (error) {
            if (error instanceof OtherCopyOpen) {
              throw otherCopyRefusal(error, folder, manager.list());
            }
            throw error;
          }
          const view = viewOf(entry);
          if (excluded && (view.state === "read_only" || view.state === "unavailable")) {
            if (view.reason === "synced_folder") await manager.confirmExcluded(entry);
            else if (view.reason === "network_filesystem" || view.reason === "damaged") {
              throw new AppError({
                code: "invalid_input",
                message: `${view.message ?? "The space is read-only."} Confirming the folder does not change that.`,
                data: { issues: [{ path: "excluded", message: "Not a synced folder to confirm" }] },
              });
            }
          }
          const opened = viewOf(entry);
          return { space: describe(opened), ...remember(opened, true) };
        } catch (error) {
          throw failure(error);
        }
      });
    },

    "space/close": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      try {
        await manager.close(view.entry);
      } catch (error) {
        throw failure(error);
      }
      // Closed also after a restart: the entry stays, `enabled = false`, and is listed closed.
      const closed = viewOf(view.entry);
      return { space: describe(closed), ...remember(closed, false) };
    },

    "space/forget": async (params, cls) => {
      userOnly(cls);
      const wanted = required(params, "space");
      // An ID or a name means the copy that takes writes, but only a copy that serves nothing is
      // forgotten: the closed original beside a claimed copy is the one a person means here.
      const resting = (view: SpaceView) => view.state === "closed" || view.state === "unavailable";
      const restingMatches = isAbsolute(wanted)
        ? []
        : listed().filter(
            (view) =>
              resting(view) &&
              ((view.id ?? view.registered) === wanted ||
                view.name?.toLowerCase() === wanted.toLowerCase()),
          );
      const view =
        restingMatches.length === 1 && restingMatches[0] ? restingMatches[0] : find(wanted);
      const folder = manager.folderOf(view.entry);
      if (!resting(view)) {
        throw new AppError({
          code: "invalid_input",
          message: "Only a closed space is forgotten, and this one is open.",
          hint: `Close it first: ${command(["space", "close", folder], "space close <folder>")}`,
          data: { issues: [{ path: "space", message: "Open" }] },
        });
      }
      if (!manager.forgettable(view.entry)) {
        throw new AppError({
          code: "invalid_input",
          message:
            "The space is being restored, claimed or recovered now, so it was not forgotten.",
          hint: "Forget it once that is done.",
          data: { issues: [{ path: "space", message: "Changing" }] },
        });
      }
      // machine.toml first: when the entry cannot be taken out, the space would come back at the
      // next start, so nothing is forgotten and the answer says why.
      if (host.records !== undefined) {
        const done = forgetSpaceRecord(host.records, folder);
        if (!done.remembered) {
          throw new AppError({
            code: "invalid_input",
            message: `${because(done.why)}, so the space was not forgotten.`,
            hint: "Take its [[spaces]] entry out of machine.toml by hand, or run ttasks doctor.",
            data: { issues: [{ path: "space", message: "machine.toml not changed" }] },
          });
        }
      }
      manager.forget(view.entry);
      const id = view.id ?? view.registered;
      // The default names a space by its ID: it goes only when no listed copy of it is left.
      if (id !== undefined && !listed().some((other) => (other.id ?? other.registered) === id)) {
        await host.clearDefault?.(id);
      }
      return { space: { ...describe(view), forgotten: true }, forgotten: true };
    },

    "space/backup": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      if (view.state !== "open" && view.state !== "read_only") {
        if (view.reason === "damaged") throw damagedBackup(view.message);
        throw new AppError({
          code: "space_unavailable",
          message: "The space is not served now.",
          data: { reason: "not_served", retryable: false, state: view.state },
        });
      }
      const begun = manager.backupBegun(view.entry);
      try {
        const done = await backupNow(view);
        if (done.kind !== "backup") return {};
        const at = Date.parse(done.backup.created_at);
        manager.backedUp(view.entry, at, done.missing ?? [], begun);
        if (done.searchIndexDamaged === true) manager.repairSearch(view.entry);
        return {
          backup: { ...done.backup, folder: backupsOf(view).dir },
          ...(done.rebuilt === true ? { rebuilt: true } : {}),
          ...(done.missing === undefined ? {} : { missing: done.missing }),
        };
      } catch (error) {
        // A snapshot that met damage: the live database's own check decides what is said.
        if (
          lostToDamage(error) &&
          (view.reason === "damaged" || (await manager.checkDamaged(view.entry)))
        ) {
          throw damagedBackup(viewOf(view.entry).message);
        }
        throw backupFailure(error);
      }
    },

    "view/rebuild": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      const principal = principalOf(cls, host.machine.id);
      const by = { scope: principal.scope, origin: principal.origin, machine: host.machine.id };
      const running = view.state === "open" ? manager.rebuildView(view.entry, by) : undefined;
      if (running === undefined) throw viewNotKept(view.state);
      try {
        const { renamed, written } = await running;
        return { renamed, written };
      } catch (error) {
        if (error instanceof StorageError || error instanceof AppError) throw failure(error);
        // The readable files ended before their refresh ran: the space closed meanwhile.
        throw viewNotKept("closed");
      }
    },

    "space/backups": (params) => {
      if (params["space"] === undefined) {
        try {
          return Promise.resolve({ spaces: everySpacesBackups() });
        } catch (error) {
          throw failure(error);
        }
      }
      const view = find(required(params, "space"));
      const id = view.id ?? view.registered;
      if (id === undefined) throw invalid("space", "The space's ID is not known yet");
      try {
        return Promise.resolve({
          folders: spaceBackups(id, true, manager.incarnationOf(view.entry)),
        });
      } catch (error) {
        throw failure(error);
      }
    },

    "space/export": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      const mode = text(params, "mode", 16) ?? "backup";
      if (!(EXPORT_MODES as readonly string[]).includes(mode)) {
        throw invalid("mode", "Expected backup or fork");
      }
      if (view.state !== "open" && view.state !== "read_only") {
        throw new AppError({
          code: "space_unavailable",
          message: "The space is not served now.",
          data: { reason: "not_served", retryable: false, state: view.state },
        });
      }
      try {
        const done = await runAdmin({
          kind: "export",
          folder: manager.folderOf(view.entry),
          mode: mode as "backup" | "fork",
          withJsonl: flag(params, "with_jsonl"),
          // No file of an export comes from the secrets folder.
          secretFolders: [join(host.settingsDir, "secrets")],
        });
        return done.kind === "export" ? { export: done.export } : {};
      } catch (error) {
        throw failure(error);
      }
    },

    "space/restore": async (params, cls) => {
      userOnly(cls);
      const backup = required(params, "backup");
      const to = text(params, "to");
      const inPlace = text(params, "space");
      if ((to === undefined) === (inPlace === undefined)) {
        throw invalid("to", "Give either a new folder or the space to restore in place");
      }
      // `latest` in place: a damaged space's new backup of all it still holds first, then this
      // copy's backups newest first, until one restores. `--in-place` is the person's word for it.
      if (backup === "latest" && inPlace !== undefined) {
        const view = find(inPlace);
        const options = { withoutMissingFiles: flag(params, "without_missing_files") };
        const fresh = await freshOfDamaged(view);
        const skipped: string[] = [];
        for (const candidate of ownBackups(view)) {
          try {
            const change = await restoreOwn(view, candidate, options);
            return {
              ...restoredAnswer(view.entry, candidate, candidate.name === fresh, change),
              ...(skipped.length === 0 ? {} : { skipped }),
            };
          } catch (error) {
            if (!(error instanceof AppError) || error.data["reason"] !== "backup_damaged") {
              throw error;
            }
            skipped.push(candidate.name);
          }
        }
        throw new AppError({
          code: "not_found",
          message: "No backup of this copy of the space restores. Nothing was changed.",
          hint: `${CLI_NAME} space backups <space> lists them. To write out what can still be read: ${CLI_NAME} space rescue <space>`,
          data: { reason: "no_backup", skipped },
        });
      }
      // `latest` into a new folder: the newest backup of the space `of` that verifies.
      if (backup === "latest") {
        if (to === undefined || !isAbsolute(to)) {
          throw invalid("to", "Expected an absolute path");
        }
        const of = find(required(params, "of"));
        // A space that never opened, such as one whose database is refused, still has the ID its
        // entry names: its backups are the way out.
        const spaceId = of.id ?? of.registered;
        if (spaceId === undefined) throw invalid("of", "The space's ID is not known yet");
        const target = resolve(to);
        // Every backups folder that can hold the space's backups: a folder change leaves the
        // earlier ones where they were. One that is not there is named as not looked in.
        const folders = host.backups.foldersOf(spaceId);
        const dirs = folders.filter((f) => f.present).map((f) => f.dir);
        const away = folders.filter((f) => !f.present).map((f) => f.dir);
        try {
          // Folders without a backup of the space are said as such: never as a backup that does
          // not verify.
          const complete = dirs.some((dir) =>
            listBackups(dir).backups.some(
              (b) => b.state === "ok" && b.sidecar?.space_id === spaceId,
            ),
          );
          if (!complete) {
            const where = [...dirs, ...away.map((dir) => `${dir} (not there)`)].join(", ");
            throw new AppError({
              code: "not_found",
              message: `No complete backup of this space is in ${where}`,
              hint: `${CLI_NAME} space backups <space> lists what is there.`,
              data: { reason: "no_backup", folders: [...dirs, ...away] },
            });
          }
          return await oneAtATime(async () => {
            refuseNetwork(await manager.checkFolder(target), "to");
            // This copy's own history first: another copy's work is never taken in its place
            // without the answer saying so (storage's restoreLatest).
            const incarnation = manager.incarnationOf(of.entry);
            const restored = await runAdmin({
              kind: "restore-latest",
              backupDirs: dirs,
              spaceId,
              target,
              ...(incarnation === undefined ? {} : { incarnation }),
            });
            return await openRestored(
              target,
              spaceOf(restored),
              restored.kind === "restore" && restored.backup !== undefined
                ? {
                    backup: restored.backup,
                    ...(restored.folder === undefined ? {} : { backup_folder: restored.folder }),
                    ...(away.length === 0 ? {} : { not_looked_in: away }),
                    ...(restored.history === undefined ? {} : { history: { ...restored.history } }),
                    other_histories: (restored.others ?? []).map((h) => ({ ...h })),
                    ...(restored.missing === undefined ? {} : { missing: [...restored.missing] }),
                  }
                : {},
            );
          });
        } catch (error) {
          throw latestFailure(error);
        }
      }
      // A backup's or a bundle's file, or its name as `space backups` prints it: a backup's in the
      // backups folder of the space it restores (`space` in place, `of` into a new folder), a
      // bundle's (`.zip`) in its exports folder.
      let file: string;
      const from = inPlace ?? text(params, "of");
      // The space the backup must be of, when the person named it: a folder of backups can be
      // shared by spaces. A restore in place checks against its entry's space (spaces.ts).
      const of = from === undefined ? undefined : find(from);
      const spaceId = of?.id ?? of?.registered;
      if (isAbsolute(backup)) file = resolve(backup);
      else if (of !== undefined && /^[A-Za-z0-9._-]+$/.test(backup)) {
        const name = backup.endsWith(".db.gz") ? backup : `${backup}.db.gz`;
        file = /\.zip$/i.test(backup)
          ? join(exportsFolder(manager.folderOf(of.entry)), backup)
          : backupNamed(of, name);
      } else {
        throw invalid(
          "backup",
          "Expected the backup's file as an absolute path, or its name with the space it is of",
        );
      }
      try {
        if (to !== undefined) {
          if (!isAbsolute(to)) throw invalid("to", "Expected an absolute path");
          const target = resolve(to);
          return await oneAtATime(async () => {
            refuseNetwork(await manager.checkFolder(target), "to");
            const restored = await runAdmin({
              kind: "restore",
              backupFile: file,
              target,
              ...(spaceId === undefined ? {} : { spaceId }),
            });
            return await openRestored(
              target,
              spaceOf(restored),
              restored.kind === "restore"
                ? restored.missing === undefined
                  ? {}
                  : { missing: [...restored.missing] }
                : {},
            );
          });
        }
        const view = find(inPlace ?? "");
        let change;
        try {
          change = await manager.restoreInPlace(view.entry, file, {
            withoutMissingFiles: flag(params, "without_missing_files"),
          });
        } catch (error) {
          // A backup that does not restore is said as such, so the page can offer the one before.
          // A format this build does not restore keeps its own words: the one before is the same.
          if (backupFault(error, file) !== "damaged" || hasOwnWords(error)) throw error;
          throw doesNotRestore(backup);
        }
        // The space opens again after a restore in place, whatever it was before.
        const restored = viewOf(view.entry);
        return {
          space: describe(restored),
          epoch: change.epoch,
          incarnation: change.incarnation,
          replaced: change.replaced,
          ...missingNames(change.missing),
          ...remember(restored, true),
        };
      } catch (error) {
        throw failure(error);
      }
    },

    // The page's Restore, before it asks: the backup a restore in place of the space would take
    // now, after `before` (one that did not restore) when given. A damaged space's new backup of
    // all it still holds comes first. Not a command of its own: the page names the backup it was
    // shown to `space/restore`.
    "space/restore_offer": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      const before = text(params, "before");
      const fresh = before === undefined ? await freshOfDamaged(view) : undefined;
      const [first] = ownBackups(view, before);
      if (first === undefined) throw new AppError({ code: "internal", message: "No backup." });
      return {
        backup: first.name,
        made_at: new Date(first.createdAt).toISOString(),
        whole: first.name === fresh,
      };
    },

    "space/rescue": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      try {
        // The folder may hold another space's files now: the entry still says which it is for.
        const spaceId = view.registered ?? view.id;
        const done = await runAdmin({
          kind: "rescue",
          folder: manager.folderOf(view.entry),
          served: view.state === "open" || view.state === "read_only",
          ...(spaceId === undefined ? {} : { spaceId }),
        });
        return done.kind === "rescue"
          ? {
              rescue: {
                file: done.file,
                tables: done.tables,
                rows: done.rows,
                failed: done.failed,
                identity: done.identity,
                ...(done.files === undefined ? {} : { files: done.files }),
                ...(done.missing === undefined ? {} : { missing: done.missing }),
              },
            }
          : {};
      } catch (error) {
        throw failure(error);
      }
    },

    "space/claim": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      if (!claimable(view)) throw notClaimable(view);
      // Its backup comes first, into the space's backups folder and nowhere else.
      const folder = backupsOf(view);
      const dir = readyBackupsFolder(folder);
      if (dir === undefined || !existsSync(dir)) throw backupsAway(missingFolderOf(folder));
      let change;
      try {
        change = await manager.claim(view.entry, folder);
      } catch (error) {
        throw claimFailure(error);
      }
      // The claimed copy is the space from now on, also after a restart: every other entry of the
      // space (none of them is served while this one is) is recorded closed, so the list shows this
      // copy as the space. That this copy is the one opened at a start is the space settings'
      // `writer_folder` (spaces.ts openAll), which its open after the claim recorded.
      const claimed = viewOf(view.entry);
      return {
        space: describe(claimed),
        epoch: change.epoch,
        incarnation: change.incarnation,
        backup: change.backup,
        // The former owner's folders: how many came along, and how many are not folders here.
        ...(change.folders === undefined || change.folders.kept + change.folders.notHere === 0
          ? {}
          : { folders: { kept: change.folders.kept, not_here: change.folders.notHere } }),
        warning: CLAIM_WARNING,
        ...remember(claimed, true, { others: { keep: [] } }),
      };
    },

    "space/recover": async (params, cls) => {
      userOnly(cls);
      const view = find(required(params, "space"));
      // Nothing to do is not a failure: the answer says so, and nothing is changed or recorded.
      if (view.state !== "unavailable" || view.reason !== "needs_recovery") {
        return { space: describe(view), recovered: false };
      }
      // The folder must still hold the space its entry names. Its database cannot be read before
      // the journal is played back, so its space.json is what is checked, when it is there; the
      // open after the recovery checks the database.
      const folder = manager.folderOf(view.entry);
      let named: string | undefined;
      try {
        const read = readManifest(folder);
        named = read.state === "present" ? read.safety.space_id : undefined;
      } catch {
        named = undefined;
      }
      if (named !== undefined && view.registered !== undefined && named !== view.registered) {
        throw new AppError(storageFailureBody("SPACE_ID_MISMATCH"));
      }
      try {
        await manager.recover(view.entry);
      } catch (error) {
        throw failure(error);
      }
      const recovered = viewOf(view.entry);
      return { space: describe(recovered), recovered: true, ...remember(recovered, true) };
    },
  };
}
