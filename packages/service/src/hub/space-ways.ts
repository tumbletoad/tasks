// What a person reads for a space that is not open for writing: what happened, in a few words,
// and the way out. One cause, two endings: the command line's names the command, the page's names
// the button beside it (`pageWayOf`) when there is one. A state whose open wrote its own message (a
// synced or network folder, a failed migration) keeps that one. `<folder>` stands for the
// space's folder, which `ttasks space list` shows beside it and the page puts in its place: the
// message names no path, so it can go where paths do not.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import type { SpaceReason } from "./log.ts";
import { OLDER_FORMAT } from "./space-errors.ts";

const AGAIN = `${CLI_NAME} space open <folder>`;
const LATEST = `${CLI_NAME} space restore latest <folder> --to <new folder>`;
const RESCUE = `${CLI_NAME} space rescue <folder>`;

const DAMAGED =
  "This space's database file is damaged, so nothing more is written into it. Its existing " +
  "backups are kept.";

/**
 * The way out of a damaged space whose folder may not be written (a synced folder not confirmed,
 * a network drive): a restore into a folder of this computer.
 */
export const DAMAGED_ELSEWHERE =
  `${DAMAGED} Its folder is not one a new database is written into, so bring it back into a ` +
  `folder on this computer: ${LATEST}. Changes made after that backup are not in it: to write ` +
  `out what can still be read of them, run ${RESCUE} first.`;

/**
 * What a write to a damaged space is refused with: one short line, for an agent and the phone. The
 * computer's own places say the whole way back.
 */
export const DAMAGED_REFUSAL =
  "This space's database file is damaged, so nothing more is saved in it. It is restored on " +
  `the computer that holds it: ${CLI_NAME} space list says how.`;

/** Who reads the words: the command line, or the page, which has a button for some states. */
export type Reader = "cli" | "page";

/** What happened, then how to get out of it: by command, and on the page when it differs. */
interface Way {
  readonly cause: string;
  /** What happened, on the page when it differs: the page has no folder beside its words. */
  readonly pageCause?: string;
  readonly command?: string;
  readonly page?: string;
}

const WAYS: Partial<Record<SpaceReason, Way>> = {
  damaged: {
    cause: DAMAGED,
    command:
      `Bring it back with: ${CLI_NAME} space restore latest --in-place <folder>. It first tries ` +
      "a new backup of all the file still holds, else takes the newest backup that restores, " +
      "and keeps the damaged folder beside the space. Changes made after an older backup are " +
      `not in it: to write out what can still be read of them, run ${RESCUE} first.`,
    page: "Restore brings it back, and says first what it takes.",
  },
  needs_recovery: {
    cause: "A crash left an unfinished change beside this space's database, so it was not opened.",
    command: `Recover it with: ${CLI_NAME} space recover <folder>. The folder as it was is kept beside it.`,
    page: "Recover plays the change back into a checked copy, which takes the folder's place. The folder as it was is kept beside it.",
  },
  missing: {
    cause: "There is no space in this folder now.",
    pageCause: "There is no space in <folder> now.",
    command:
      `If its drive is not connected, connect it, then run: ${AGAIN}. ` +
      `If you moved it, open it where it is: ${CLI_NAME} space open <new folder>.`,
    page:
      "If its drive is not connected, connect it, then try again. If you moved it, open it " +
      "where it is with Open folder.",
  },
  locked_elsewhere: {
    cause: `Another program has this space open, such as a second ${PRODUCT_NAME} service.`,
    command: `Close it there, then run: ${AGAIN}.`,
    page: "Close it there, then try again.",
  },
  format_too_new: {
    cause: `A newer version of ${PRODUCT_NAME} wrote this space. Update ${PRODUCT_NAME} to open it.`,
  },
  format_too_old: { cause: `${OLDER_FORMAT} Nothing in the folder was changed.` },
  linked_database: {
    cause: "The space's database file has a second name (a link), so it is not opened.",
    command: `Restore its newest backup into a new folder: ${LATEST}.`,
  },
  open_failed: {
    cause: "The space could not be opened.",
    command:
      `Try again with: ${AGAIN}. If it stays closed, restart the service: ` +
      `${CLI_NAME} service restart. If it fails again, restore its newest backup into a new ` +
      `folder: ${LATEST}.`,
    page: `Try again. If it keeps failing, restore its newest backup into a new folder: ${LATEST}.`,
  },
  other_space: {
    cause:
      "This folder holds another space than the one this computer opened there, so it is not " +
      "opened. Put the original folder back, or change the space's entry in machine.toml.",
  },
  not_authority: {
    cause:
      `Another computer, or an earlier install of ${PRODUCT_NAME} on this one, used this space ` +
      "last.",
    command:
      `To work in it on this computer, run: ${CLI_NAME} space claim <folder>. A backup is made ` +
      "first. Only one computer works in a space folder: if another computer still opens this " +
      "folder, such as a shared or synced folder, leave it as it is.",
  },
  read_only_copy: {
    cause: "This is a restored copy, to look inside: nothing in it can be changed.",
    command:
      `To go back to your space, close the copy and open yours: ${CLI_NAME} space close <folder>, ` +
      `then ${CLI_NAME} space open <your space's folder>. To work in the copy from now on, claim ` +
      `it: ${CLI_NAME} space claim <folder>. The folder the space was in before is then no longer it.`,
  },
  other_copy_open: {
    cause:
      "Another copy of this space is open on this computer, and two copies of one space are " +
      "never open together.",
    command: `Close that one first (${CLI_NAME} space close <its folder>), then run: ${AGAIN}.`,
  },
};

/**
 * Whether a folder is a space that a restore in place moved aside (storage names it
 * `<folder>.replaced-<time>`): the space as it was before the restore.
 */
export const isReplacedFolder = (path: string): boolean =>
  /\.replaced-\d{8}T\d{6}\.\d{3}Z$/u.test(path);

/** A state a way out is said for: not open, and not on its way to open. */
const notOpen = (state: string): boolean =>
  state === "unavailable" || state === "read_only" || state === "closed";

/** The way out of `state` for `reason`, or undefined for a space that is open or opening. */
export function wayOutOf(
  state: string,
  reason: SpaceReason | undefined,
  reader: Reader = "cli",
): string | undefined {
  if (reason === undefined || !notOpen(state)) return undefined;
  const way = WAYS[reason];
  if (way === undefined) return undefined;
  const cause = reader === "page" ? (way.pageCause ?? way.cause) : way.cause;
  const ending = reader === "page" ? (way.page ?? way.command) : way.command;
  return ending === undefined ? cause : `${cause} ${ending}`;
}

/**
 * The button the page offers for a space that is not open, where one press gets it out: Try again
 * (`space/open` of its folder), Try the upgrade again (the same with the retry), Recover
 * (`space/recover`) or Restore (a damaged space's newest backup in its place, asked first). The
 * page route takes it only while the space is still in that state.
 */
export type PageWay = "again" | "upgrade" | "recover" | "restore";

export function pageWayOf(
  state: string,
  reason: string | undefined,
  /** The space's folder takes a new database: false where its own words name a new folder. */
  inPlace = true,
): PageWay | undefined {
  if (reason === "damaged" && (state === "read_only" || state === "unavailable")) {
    return inPlace ? "restore" : undefined;
  }
  if (state === "unavailable") {
    if (reason === "missing" || reason === "locked_elsewhere" || reason === "open_failed") {
      return "again";
    }
    if (reason === "needs_recovery") return "recover";
    if (reason === "migration_failed") return "upgrade";
  }
  return undefined;
}

/**
 * Whether a claim takes the space as it is now: a restored copy, or a space another computer or an
 * earlier install used last, read-only here, or not open while it waits for its upgrade.
 */
export const claimable = (space: {
  readonly state: string;
  readonly reason?: string | undefined;
}): boolean =>
  (space.state === "read_only" || space.state === "unavailable") &&
  (space.reason === "read_only_copy" || space.reason === "not_authority");
