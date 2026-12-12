// A storage code from a space verb as the registry's error body (the table). The worker threads
// hand over only the code, so the sentence is a fixed one per kind of failure.
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import { a1ErrorBody, type ErrorBody } from "@ttasks/contracts";

/**
 * A space or a backup of a format no step of this build made: an older build's. Open, the space
 * list and every restore say it in these words.
 */
export const OLDER_FORMAT =
  `An older version of ${PRODUCT_NAME} made this, in a format this version does not open or ` +
  "restore. That version still opens it and restores its backups.";

const MESSAGES: Readonly<Record<string, string>> = {
  SPACE_EXISTS: "A folder is already there.",
  SPACE_NOT_FOUND: "No space is there.",
  SPACE_PATH_INVALID: "That folder cannot hold a space.",
  // A backup of another space, or a folder that holds another space than its entry names.
  SPACE_ID_MISMATCH: "That holds another space than the one named.",
  SPACE_TOO_NEW: `The backup is from a newer ${PRODUCT_NAME}.`,
  SPACE_VERSION_UNKNOWN: OLDER_FORMAT,
  BACKUP_INVALID: "The backup does not verify.",
  BACKUP_FAILED: "The backup or export failed. Nothing was changed.",
  BUNDLE_LIMIT_EXCEEDED: "The disk lacks the free space for it, with 1 GB to spare.",
  BUNDLE_INVALID: "The bundle is not a valid export of a space, or does not verify.",
  EXPORT_SECRET_FOUND: `A file of the space lies in ${PRODUCT_NAME}'s secrets folder. Nothing was exported.`,
  SPACE_SCHEMA_FOREIGN: `The space's database holds tables, indexes or views that ${PRODUCT_NAME} does not make, so a restore would refuse its bundle. Nothing was exported.`,
  // Mostly the space's last open or close, still running past its bound in this service.
  SPACE_WRITER_TAKEN: `The space's last open has not ended yet. Try again in a moment. If it does not end, ${CLI_NAME} service restart ends it.`,
  SPACE_LOCKED_ELSEWHERE: "Another process holds the space.",
  SPACE_CHANGED: "The space changed meanwhile. Nothing was replaced.",
  STORAGE_MISUSE: "The space is not in a state for this.",
};

/** The way on where it is the same for every verb that meets the failure. */
const HINTS: Readonly<Record<string, string>> = {
  // A create's or a restore's new folder: another backup or space would meet the same folder.
  SPACE_EXISTS: "Name a folder that is not there yet.",
  // No other backup of this build's helps: the way is the older version.
  SPACE_VERSION_UNKNOWN: `Use the version of ${PRODUCT_NAME} that made it.`,
};

/**
 * A sound backup this version could not bring to its format, by its file name when the failure
 * names it. A restore of the latest stops at it: an older one would lose the work after it.
 */
const notBroughtForward = (backup: string | undefined): string =>
  `This version of ${PRODUCT_NAME} could not bring the backup${backup === undefined ? "" : ` ${backup}`} ` +
  `to its format. The backup is intact: it restores in place, or with the version of ` +
  `${PRODUCT_NAME} that made it. No older backup was restored in its place.`;

/** A bundle's size limits by the policy's words for them (backup/policy.ts), as a person reads them. */
const LIMITS: Readonly<Record<string, string>> = {
  "space.db": "the space's database is over 16 GB",
  "an attachment": "an attached file is over 25 MB",
  "data.jsonl": "its data is over 16 GB",
  "a file": "a file in it is over 64 MB",
  "the number of entries": "it holds more than 1,000,000 files",
  "the total expanded size": "it is over 64 GB in all",
};

/** BUNDLE_LIMIT_EXCEEDED by the limit it passed: a bundle's size, or undefined for the disk's free space. */
export const overLimit = (limit: string | undefined): string | undefined => {
  const over = limit === undefined ? undefined : LIMITS[limit];
  return over === undefined ? undefined : `It is over a limit of a bundle: ${over}.`;
};

export function storageFailureBody(
  code: string | undefined,
  backup?: string,
  limit?: string,
): ErrorBody {
  const cause = code ?? "STORAGE_WORKER_FAILED";
  if (cause === "BACKUP_NOT_BROUGHT_FORWARD") {
    return a1ErrorBody(cause, notBroughtForward(backup));
  }
  // A verb asked of a space in the wrong state (claim a space that is no copy, change one while
  // the service stops) is the caller's to fix, not a bug.
  if (cause === "STORAGE_MISUSE") {
    return {
      code: "invalid_input",
      message: MESSAGES[cause] ?? "",
      data: { cause, issues: [{ path: "space", message: "Not in a state for this" }] },
    };
  }
  const message =
    (cause === "BUNDLE_LIMIT_EXCEEDED" ? overLimit(limit) : undefined) ??
    MESSAGES[cause] ??
    `The space's storage failed (${cause}).`;
  const body = a1ErrorBody(cause, message);
  const hint = HINTS[cause];
  return hint === undefined ? body : { ...body, hint };
}
