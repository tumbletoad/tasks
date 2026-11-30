// Schema revisions and the facts about the current schema that code and the schema lint share.
//
// A schema revision `major.minor` (A1 3.17) is stored in PRAGMA user_version, which is a 32-bit
// integer, as major × 1000 + minor: 0.1 is 1, 0.2 is 2 and 1.0 would be 1000. A fresh SQLite
// database reads 0, which is no revision: a file that never finished its create. The steps that
// produce each revision live in migrations/NNNN-*.ts (A1 3.17).
import type { Connection } from "./driver.ts";
import type { SpaceFormat } from "./rows.ts";

/**
 * PRAGMA application_id of every space database (A1 3.4). Chosen at random, and not derived from
 * the placeholder product name, so a rename keeps every existing space readable.
 */
export const APP_ID = 0x7a3c91e5;

/** A schema revision, `major.minor`. */
export interface Revision {
  major: number;
  minor: number;
}

const MINOR_LIMIT = 1000;

/** The user_version that stores a revision. */
export function encodeRevision({ major, minor }: Revision): number {
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    major < 0 ||
    minor < 0 ||
    minor >= MINOR_LIMIT ||
    major > 2_000_000
  ) {
    throw new RangeError("A revision is major.minor with a minor below 1000");
  }
  return major * MINOR_LIMIT + minor;
}

/** The revision a user_version stores, or undefined for 0 and for values no revision has. */
export function decodeRevision(userVersion: unknown): Revision | undefined {
  if (typeof userVersion !== "number" || !Number.isSafeInteger(userVersion) || userVersion < 1) {
    return undefined;
  }
  if (userVersion > 2_000_000_999) return undefined;
  return { major: Math.floor(userVersion / MINOR_LIMIT), minor: userVersion % MINOR_LIMIT };
}

export const formatRevision = ({ major, minor }: Revision): string =>
  `${String(major)}.${String(minor)}`;

/**
 * One migration step (A1 3.17): `{ id, from, kind, format, up, verify, undoFloor, reviewPrompt? }`,
 * plus the revision it produces, the app versions that may read and write that revision (copied
 * into space.json) and the tables the schema holds after it. Creating a space runs every step from
 * an empty database (`from: 0`) in one transaction. M1.06's runner runs the steps after a space's
 * revision, behind the verified barrier backup, and writes one system commit per step.
 */
export interface SchemaStep {
  /** NNNN in the file name. */
  id: number;
  /** The user_version this step starts from. 0 is an empty database. */
  from: number;
  /** The revision this step produces. */
  revision: Revision;
  kind: "additive" | "breaking";
  /** The space format after this step (space row and space.json). */
  format: SpaceFormat;
  /** The oldest app version that can read, and that can write, this revision (A1 3.17). */
  minReader: string;
  minWriter: string;
  /** Whether the step raises undo_floor_seq, so older commits can no longer be undone. */
  undoFloor: boolean;
  /** Every table of the schema after this step, by name. */
  tables: readonly string[];
  /** The schema change, inside the caller's write transaction. */
  up(conn: Connection): void;
  /** Throws when the schema after `up` is not what the step promises. */
  verify(conn: Connection): void;
  /** For a step that needs judgement: the prompt an agent follows afterwards (A1 3.17). */
  reviewPrompt?: string;
}

// ---------------------------------------------------------------------------------------------
// Facts about the current schema. The schema lint checks each one against a freshly created
// database, so these lists cannot drift from the SQL.

/** Words no column name may contain (A1 3.4, R10, A6 L4), between underscores or alone. */
export const FORBIDDEN_COLUMN_WORDS = [
  "command",
  "argv",
  "args",
  "exec",
  "executable",
  "env",
  "shell",
  "token",
  "secret",
] as const;

/**
 * Open sets: values other appendices extend (A1 3.4). The writer validates them against these
 * lists. They have no CHECK, because changing a CHECK means rebuilding the table.
 */
export const OPEN_SETS = {
  "sources.kind": [
    "email",
    "chat",
    "ticket",
    "pr",
    "issue",
    "doc",
    "calendar",
    "crash",
    "session",
    "book",
    "web",
    "other",
  ],
  // A4 3.1's routes. Later targets may add one (remote launches, A1 3.4's open-set rule).
  "launches.route": ["terminal", "link", "t3-mcp", "t3-cli", "clipboard"],
  // A4 3.11.1's run adapters, and A4 3.11.2's run states: A1 3.4 gives `runs.state` no CHECK, so
  // a later adapter's state needs no table rebuild (packages/contracts: RUN_ADAPTERS, RUN_STATES).
  "runs.adapter": ["claude-print", "codex"],
  "runs.state": [
    "queued",
    "starting",
    "running",
    "waiting_for_input",
    "cancelling",
    "reconciling",
    "succeeded",
    "failed",
    "timed_out",
    "cancelled",
    "unknown",
  ],
} as const;
