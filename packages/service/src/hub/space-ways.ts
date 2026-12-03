// What a person reads for a space that is not open for writing: what happened, in a few words,
// and the command that gets them out. A state whose open wrote its own message (a synced or
// network folder, a failed check or migration) keeps that one. `<folder>` stands for the space's
// folder, which `ttasks space list` shows beside it: the message names no path, so it can go
// where paths do not.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import type { SpaceReason } from "./log.ts";
import { OLDER_FORMAT } from "./space-errors.ts";

const AGAIN = `${CLI_NAME} space open <folder>`;
const LATEST = `${CLI_NAME} space restore latest <folder> --to <new folder>`;

const WAYS: Partial<Record<SpaceReason, string>> = {
  needs_recovery:
    "A crash left an unfinished change beside this space's database, so it was not opened. " +
    `Recover it with: ${CLI_NAME} space recover <folder>. The folder as it was is kept beside it.`,
  missing:
    "There is no space in this folder now. If its drive is not connected, connect it, then " +
    `run: ${AGAIN}. If you moved it, open it where it is: ${CLI_NAME} space open <new folder>.`,
  locked_elsewhere:
    `Another program has this space open, such as a second ${PRODUCT_NAME} service. ` +
    `Close it there, then run: ${AGAIN}.`,
  format_too_new: `A newer version of ${PRODUCT_NAME} wrote this space. Update ${PRODUCT_NAME} to open it.`,
  format_too_old: `${OLDER_FORMAT} Nothing in the folder was changed.`,
  linked_database:
    "The space's database file has a second name (a link), so it is not opened. " +
    `Restore its newest backup into a new folder: ${LATEST}.`,
  open_failed:
    `The space could not be opened. Try again with: ${AGAIN}. If it stays closed, restart ` +
    `the service: ${CLI_NAME} service restart. ` +
    `If it fails again, restore its newest backup into a new folder: ${LATEST}.`,
  other_space:
    "This folder holds another space than the one this machine opened there, so it is not " +
    "opened. Put the original folder back, or change the space's entry in machine.toml.",
  not_authority:
    `Another computer, or an earlier install of ${PRODUCT_NAME} on this one, used this space last, ` +
    "so it is read-only here. To work in it on this computer, run: " +
    `${CLI_NAME} space claim <folder>. A backup is made first. Only one computer works in a ` +
    "space folder: if another computer still opens this folder, such as a shared or synced " +
    "folder, leave it as it is.",
  read_only_copy:
    "This is a restored copy, to look inside: nothing in it can be changed. Close it when you " +
    `are done (${CLI_NAME} space close <folder>), or make it the space from now on: ` +
    `${CLI_NAME} space claim <folder>. The folder the space was in before is then no longer it.`,
  other_copy_open:
    "Another copy of this space is open on this machine, and two copies of one space are never " +
    `open together. Close that one first (${CLI_NAME} space close <its folder>), then run: ${AGAIN}.`,
};

/** The way out of `state` for `reason`, or undefined for a space that is open or opening. */
export function wayOutOf(state: string, reason: SpaceReason | undefined): string | undefined {
  if (reason === undefined) return undefined;
  if (state !== "unavailable" && state !== "read_only" && state !== "closed") return undefined;
  return WAYS[reason];
}
