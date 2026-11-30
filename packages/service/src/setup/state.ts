// Setup's record of what it did in each agent home (A3 3.13.1): `<state>/setup/agents.json`,
// 0600 in a 0700 folder, replaced atomically. One record per settings file (Claude Code's default
// folder has two): the app, the home and its file, the instance, account and space the entry
// names, the entry TTasks writes there, what its write made beside it (the file, the servers'
// table, the bytes around the entry), and the agent-home grant. setupRecords reads it, saveRecord
// and dropRecord put a record in its place.
//
// No copy of a file and no other key's value: these files hold other servers' secrets, and A3 3.13.1
// step 5 forbids whole-file backups. What the record holds is TTasks's own entry as it intended to
// write it, which `--remove` compares with the file to take back only what is still exactly
// TTasks's.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, ensurePrivateDir, type Judged } from "../hub/files.ts";

/**
 * The apps setup registers TTasks in, by the name the bridge's `--app` carries (A3 3.13.2-3.13.4).
 * The Codex app and T3 Code read these apps' homes, so they have no entry of their own.
 */
export const AGENT_APPS = ["claude-code", "codex", "claude-desktop"] as const;
export type AgentApp = (typeof AGENT_APPS)[number];

export const isAgentApp = (value: unknown): value is AgentApp =>
  (AGENT_APPS as readonly unknown[]).includes(value);

export const SETUP_DIR = "setup";
const SETUP_FILE = "agents.json";
export const SETUP_LOCK = "agents.lock";
export const SETUP_FORMAT = 2;

/** The record is read back whole; it holds a few entries, so this bound is generous. */
const MAX_STATE_BYTES = 4 * 1024 * 1024;

export interface HomeRecord {
  readonly app: AgentApp;
  readonly home: string;
  readonly file: string;
  readonly is_default: boolean;
  readonly instance: string;
  readonly account: string;
  readonly space: string;
  /**
   * `applying`: written before anything changes in the home. `applied`: the entry was found in
   * place, then the home got its access (`grant`). `removing`: setup decided to take it back (the
   * person turned it off, or an apply failed), and the entry may still wait to come out. A record
   * that is not `applied` when setup takes its lock was left by a run that ended midway, and is
   * finished as a removal.
   */
  readonly state: "applying" | "applied" | "removing";
  /**
   * Whether this record may take the home's access back, once, when its apply fails or a run that
   * ended midway is settled. `true`: its apply found the access off and asks for it. `false` or
   * absent (an `applied` record): its apply attached to access that was there, or its one revoke
   * is done; it takes nothing back.
   */
  readonly gives_access?: boolean;
  /** The entry TTasks writes there, as it intended it: never what it read back. */
  readonly entry: Readonly<Record<string, unknown>>;
  /** Other entries that are TTasks's own there: the one a repair left midway replaces. */
  readonly also: readonly unknown[];
  /** What the write made beside the entry, which its removal gives back (entry.ts `Made`). */
  readonly made: {
    /** TTasks created the file: it goes when nothing else is left in it. */
    readonly file: boolean;
    readonly parent: boolean;
    readonly spacing: string | null;
    readonly ended?: string;
  };
  /** The agent-home row in the service's grants table (A2 3.2.5), when the service made one. */
  readonly grant: string | null;
  readonly at: string;
}

/** Setup's record cannot be read: nothing is changed until it can. */
export class SetupStateInvalid extends Error {
  override readonly name = "SetupStateInvalid";
  constructor() {
    super("Setup's record of the agent homes cannot be read");
  }
}

/** A record that setup could not read back is never written: the one before it stays. */
export class SetupStateTooLarge extends Error {
  override readonly name = "SetupStateTooLarge";
  constructor() {
    super("Setup's record of the agent homes would be larger than it can read back");
  }
}

/** The folder for setup's record can be changed by other users: nothing is written into it. */
export class SetupStateUnsafe extends Error {
  override readonly name = "SetupStateUnsafe";
  constructor() {
    super("Setup's folder can be changed by other users");
  }
}

/**
 * A file in setup's folder could not be written: the file, its folder or the temporary file beside
 * it is read-only, held, or the disk is full. `file` says which file setup was writing.
 */
export class SetupStateUnwritable extends Error {
  override readonly name = "SetupStateUnwritable";
  readonly file: string;
  constructor(file: string, cause: unknown) {
    super(`Setup's file ${file} could not be written`, { cause });
    this.file = file;
  }
}

export const setupDir = (stateDir: string): string => join(stateDir, SETUP_DIR);

/**
 * Setup's folder, made when it is missing and judged on Linux and macOS before `file` is written
 * there: one other users can change throws SetupStateUnsafe, and one this user cannot make or
 * write in throws SetupStateUnwritable for `file`.
 */
export function setupFolder(stateDir: string, file: string): string {
  const dir = setupDir(stateDir);
  let judged: Judged | undefined;
  try {
    judged = ensurePrivateDir(dir);
  } catch (error) {
    throw new SetupStateUnwritable(join(dir, file), error);
  }
  if (judged?.problem === "no_access") throw new SetupStateUnwritable(join(dir, file), judged);
  if (judged !== undefined) throw new SetupStateUnsafe();
  return dir;
}

const text = (value: unknown): value is string => typeof value === "string";
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isRecord(value: unknown): value is HomeRecord {
  if (!isObject(value)) return false;
  const made = value["made"];
  return (
    isAgentApp(value["app"]) &&
    text(value["home"]) &&
    text(value["file"]) &&
    typeof value["is_default"] === "boolean" &&
    text(value["instance"]) &&
    text(value["account"]) &&
    text(value["space"]) &&
    (value["grant"] === null || text(value["grant"])) &&
    text(value["at"]) &&
    (value["state"] === "applying" ||
      value["state"] === "applied" ||
      value["state"] === "removing") &&
    isObject(value["entry"]) &&
    Array.isArray(value["also"]) &&
    isObject(made) &&
    typeof made["file"] === "boolean" &&
    typeof made["parent"] === "boolean" &&
    (made["spacing"] === null || text(made["spacing"])) &&
    (made["ended"] === undefined || text(made["ended"])) &&
    (value["gives_access"] === undefined || typeof value["gives_access"] === "boolean")
  );
}

/** The records, read once. */
export interface SetupRecords {
  readonly all: readonly HomeRecord[];
  /** `agents.json` cannot be read: no record is known, and nothing but the access may change. */
  readonly blind: boolean;
  /** The record file when it is there and cannot be read, by its full path. */
  readonly unreadable: readonly string[];
}

/** The records in `agents.json`. A missing file is none; a damaged one throws. */
function readStore(stateDir: string): HomeRecord[] {
  const doc = readStateFile(join(setupDir(stateDir), SETUP_FILE));
  if (doc === undefined) return [];
  const homes = stateField(doc, "homes");
  if (stateField(doc, "format") !== SETUP_FORMAT || !Array.isArray(homes)) {
    throw new SetupStateInvalid();
  }
  if (!homes.every(isRecord)) throw new SetupStateInvalid();
  return homes;
}

/** Reads the records: the only way to read them. */
export function setupRecords(stateDir: string): SetupRecords {
  try {
    return { all: readStore(stateDir), blind: false, unreadable: [] };
  } catch (error) {
    if (!(error instanceof SetupStateInvalid)) throw error;
    return { all: [], blind: true, unreadable: [join(setupDir(stateDir), SETUP_FILE)] };
  }
}

/**
 * Puts a file's record in place of the one it has, else after the others: a home's first file
 * is recorded first. A record file that cannot be read throws SetupStateInvalid: nothing is
 * written into it.
 */
export function saveRecord(
  stateDir: string,
  record: HomeRecord,
  sameFile: (record: HomeRecord) => boolean,
): void {
  const records = readStore(stateDir);
  const at = records.findIndex(sameFile);
  writeStore(stateDir, at === -1 ? [...records, record] : records.with(at, record));
}

/**
 * Drops a file's record. A record file that cannot be read is left as it is; one that cannot be
 * written throws SetupStateUnwritable.
 */
export function dropRecord(stateDir: string, sameFile: (record: HomeRecord) => boolean): void {
  let records: HomeRecord[];
  try {
    records = readStore(stateDir);
  } catch (error) {
    if (error instanceof SetupStateInvalid) return;
    throw error;
  }
  const kept = records.filter((r) => !sameFile(r));
  if (kept.length !== records.length) writeStore(stateDir, kept);
}

/** A top-level field of a record file's document, or undefined. */
export function stateField(doc: unknown, key: string): unknown {
  return typeof doc === "object" && doc !== null && !Array.isArray(doc)
    ? (doc as Record<string, unknown>)[key]
    : undefined;
}

/**
 * One of setup's record files, parsed: undefined when it is not there. One that cannot be read,
 * is too large or is not JSON throws SetupStateInvalid: setup then changes nothing.
 */
export function readStateFile(path: string): unknown {
  let fd: number;
  try {
    fd = openSync(path, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new SetupStateInvalid();
  }
  let raw: string;
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_STATE_BYTES) throw new SetupStateInvalid();
    const buffer = Buffer.alloc(info.size);
    let read = 0;
    while (read < buffer.length) {
      const n = readSync(fd, buffer, read, buffer.length - read, read);
      if (n === 0) break;
      read += n;
    }
    raw = buffer.subarray(0, read).toString("utf8");
  } finally {
    closeSync(fd);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new SetupStateInvalid();
  }
}

/** Replaces the records. */
function writeStore(stateDir: string, records: readonly HomeRecord[]): void {
  writeStateFile(stateDir, SETUP_FILE, { format: SETUP_FORMAT, homes: records });
}

/**
 * Replaces one of setup's record files, 0600 in its user-only folder. Whatever keeps it from being
 * written throws SetupStateUnwritable naming it, but a folder other users can change
 * (SetupStateUnsafe) and a record too large to read back (SetupStateTooLarge).
 */
export function writeStateFile(stateDir: string, file: string, doc: unknown): void {
  const text = `${JSON.stringify(doc, null, 2)}\n`;
  if (Buffer.byteLength(text, "utf8") > MAX_STATE_BYTES) throw new SetupStateTooLarge();
  const path = join(setupFolder(stateDir, file), file);
  try {
    atomicWrite(path, text, 0o600);
  } catch (error) {
    throw new SetupStateUnwritable(path, error);
  }
}
