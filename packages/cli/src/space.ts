// `ttasks space`: local commands that the service carries out
// through its `space/*` methods. The CLI opens no space database itself. Paths are resolved here,
// against the CLI's working folder, and sent absolute.
//
//   ttasks space list
//   ttasks space create <name> [--path <folder>] [--prefix <P>]
//   ttasks space open <folder> [--excluded] [--retry-migration]
//   ttasks space close [<space>]
//   ttasks space forget <space>                       a closed space off the list; its folder stays
//   ttasks space backup [<space>]
//   ttasks space backups [list] [<space>] [--all]
//   ttasks space export [<space>] [--mode backup|fork] [--with-jsonl]
//   ttasks space restore <backup> --to <folder>       a read-only copy until it is claimed
//   ttasks space restore <backup> --in-place [<space>]
//                                                    <backup> is a backup or an export bundle
//   ttasks space restore latest [<space>] --to <folder>
//   ttasks space restore latest --in-place [<space>]
//   ttasks space rescue [<space>]                     the readable rows into exchange/rescued
//   ttasks space claim [<space>]
//   ttasks space recover [<space>]
//   ttasks space use <space>                          the machine's default space
//
// <space> is an ID, a name or a folder; without one, --space, else the one space the service has.
// Which copy of a space an ID or a name means is the service's one rule: the writable
// copy, and a read-only copy by its folder.
//
// The service records what create, open, close, restore and claim do in machine.toml, so it holds
// after a restart. When it cannot, the answer's `not_remembered` line says why, on stderr.
import { existsSync } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import { CLI_NAME, PRODUCT_NAME } from "@ttasks/brand";
import { AppError, type ErrorBody } from "@ttasks/contracts";
import { findSpace, onlySpace } from "@ttasks/service/copies";
import { claimable, isReplacedFolder } from "@ttasks/service/space-ways";
import { defaultSpaceFolder, hostFacts, resolveLayout } from "@ttasks/service/paths";
import { UsageError, type Globals } from "./args.ts";
import { connectService, type ConnectOptions, type Session } from "./connect.ts";
import { currentFolder, shownFolder, type Io } from "./io.ts";
import { local, migratedLine, type Migrated } from "./migrations.ts";
import { bodyOf, columns, printError, printUsage, str } from "./output.ts";
import { asAppError } from "./verbs.ts";

/** `ttasks space --help` and `ttasks help space`. */
export const SPACE_HELP = `Usage: ${CLI_NAME} space <command> [arguments] [--json]

  list
      The spaces of the service, with their state and folder
  create <name> [--path <folder>] [--prefix <P>]
  open <folder> [--excluded] [--retry-migration]
      Serve a space folder; --excluded: its synced folder is excluded from
      sync, so it opens for writing; --retry-migration: try a migration that
      failed again
  close [<space>]
      Close a space while the service keeps running
  forget <space>
      Take a closed space off the list. Its folder and files stay; space open
      <folder> lists it again
  backup [<space>]
      Take a backup now
  backups [list] [<space>]
      The backups of a space in each backups folder, newest first
  backups --all
      The backups of every space, also of spaces no longer listed
  export [<space>] [--mode backup|fork] [--with-jsonl]
      Write an export bundle into the space's exports folder, the copy to keep
      off this computer; --with-jsonl adds every table as JSON lines
  restore <backup> [<space>] --to <folder>
      Restore a backup or a bundle into a new folder: a read-only copy. A
      <backup> given by its name is one of <space>'s; a file named with <space>
      or --space must be of that space
  restore latest [<space>] --to <folder>
      Restore the space's newest backup that verifies
  restore latest --in-place [<space>]
      Replace the space with its newest backup that restores, keeping the old
      folder. A damaged space first gets a new backup of all it still holds
  restore <backup> --in-place [<space>]
      Replace the space with the backup, keeping the old folder. Name the space
      when several are open: this one does not take the default
  rescue [<space>]
      Write the rows that can still be read into the space's exchange/rescued
      folder
  claim [<space>]
      Make a restored copy, or a space another computer used last, this
      computer's where it is, behind a backup
  recover [<space>]
      Play back a space's rollback journal
  use <space>
      Make it the default: what a new tab and a command without --space open

<space> is an ID, a name or a folder. Without one: --space, TTASKS_SPACE, the
default space (${CLI_NAME} space use), else the one space the service serves;
recover takes the space that needs it, and claim the restored copy or the space
another computer used last. One copy of a space is open at a time: an ID or a
name means the folder that serves it, and a closed copy is named by its folder.
<backup> is a file, or a name ${CLI_NAME} space backups prints. A space stays open
or closed as you left it, also after a restart: the service records it in
machine.toml. Only the user can run these, from a terminal; list and backups
work everywhere. Where backups go, and deleting them: Settings > Backups.
`;

/** A size in the unit that fits it: 950 B, 9.5 kB, 312 kB, 3.1 MB. */
function sizeText(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"] as const;
  let value = bytes;
  let unit = 0;
  while (unit < units.length - 1 && Math.round(value) >= 1000) {
    value /= 1000;
    unit += 1;
  }
  const shown = unit === 0 || value >= 9.95 ? String(Math.round(value)) : value.toFixed(1);
  return `${shown} ${units[unit] ?? ""}`;
}

/**
 * One copy's backups, as `space backups` and `restore latest` give them: each claim and each restore
 * in place starts a copy's own history, and two copies' backups say nothing of each other.
 */
interface History {
  readonly incarnation: string;
  readonly last_written_at: string;
  readonly newest: string;
  readonly seq: number;
  readonly backups: number;
  readonly this_copy?: boolean;
}

/** How far a history goes and when it was last written to: what tells two apart for a person. */
const reach = (h: History): string =>
  `up to seq ${String(h.seq)}, the last made ${local(h.last_written_at)}`;

const historyLine = (h: History): string =>
  `${h.this_copy === undefined ? "One copy's backups" : h.this_copy ? "This copy's backups" : "Another copy's backups"}, ${reach(h)}`;

/** One folder's backups of a space, as `space/backups` gives them. */
interface Backups {
  readonly folder: string;
  readonly histories: readonly History[];
  readonly backups: readonly Record<string, unknown>[];
  readonly leftovers: readonly string[];
}

/** A space's backups in one backups folder, or that folder named as not there. */
type FolderBackups = (Backups | { readonly folder: string; readonly away: true }) & {
  /** The folder the space's backups go to now. */
  readonly current?: true;
};

/** One space's backups in `space backups --all`, in every folder that holds them. */
interface SpaceBackups {
  readonly id: string;
  readonly name?: string;
  readonly listed: boolean;
  readonly folders: readonly FolderBackups[];
}

const BACKUP_HEADER = ["Made", "Kind", "Size", "State", "Name"] as const;

/** A backup's row: when it was made, its kind, the size of its file, its state and its name. */
const backupRow = (b: Record<string, unknown>): string[] => [
  typeof b["created_at"] === "string" ? local(b["created_at"]) : "",
  str(b["kind"]),
  typeof b["compressed_size"] === "number" ? sizeText(b["compressed_size"]) : "",
  str(b["state"]),
  str(b["name"]),
];

/**
 * The lines of one folder's backups, indented under its heading: the column names, then each
 * backup. Several copies' backups are told apart by when each was last written to and how far it
 * goes; one copy's need no heading.
 */
function backupLines(listing: Backups, widthsOf: readonly (readonly string[])[]): string[] {
  const groups: [string | undefined, readonly Record<string, unknown>[]][] =
    listing.histories.length > 1
      ? [
          ...listing.histories.map((h): [string, Record<string, unknown>[]] => [
            `${historyLine(h)}:`,
            listing.backups.filter((b) => b["history"] === h.incarnation),
          ]),
          [
            "Whose sidecar does not read, of no known copy:",
            listing.backups.filter((b) => b["history"] === undefined),
          ],
        ]
      : [[undefined, listing.backups]];
  // The rows of every folder shown together set the widths, so all of them line up.
  const all = [[...BACKUP_HEADER], ...widthsOf];
  const aligned = columns([...all, ...listing.backups.map(backupRow)], SIZE_COLUMN);
  const lineOf = new Map(listing.backups.map((b, i) => [b, aligned[all.length + i] ?? ""]));
  const lines = [`  ${aligned[0] ?? ""}`];
  for (const [heading, of] of groups) {
    if (of.length === 0) continue;
    if (heading !== undefined) lines.push(`  ${heading}`);
    for (const b of of) lines.push(`  ${lineOf.get(b) ?? ""}`);
  }
  for (const name of listing.leftovers) lines.push(`  Leftover: ${name}`);
  return lines;
}

const SIZE_COLUMN: ReadonlySet<number> = new Set([2]);

export interface SpaceRow {
  entry: number;
  id?: string;
  /** The ID the entry names, also before the space has been served (closed, unavailable). */
  registered?: string;
  name?: string;
  ref_prefix?: string;
  state: string;
  reason?: string;
  folder?: string;
  leftovers?: string[];
  /**
   * Why a read-only space is read-only, in the service's words: for a synced or network
   * folder, or a failed migration's (what happened, and the barrier backup's name).
   */
  message?: string;
  /** The newest migration this machine ran on the space, with the backup from just before it. */
  migrated?: Migrated;
  /** An open space whose backups are not working: what happened and what to do. */
  backup?: { why?: string; message?: string };
  /** A restored copy not claimed: when it was restored, and from which backup file. */
  restored?: { at: string; backup?: string };
  /** Where the space's backups are written. */
  backups_folder?: string;
}

/** Options of a space command: `--name value` or `--flag`. Values are never shown in errors. */
function options(
  args: readonly string[],
  valued: readonly string[],
  flags: readonly string[],
): { positional: string[]; values: Map<string, string>; set: Set<string> } {
  const positional: string[] = [];
  const values = new Map<string, string>();
  const set = new Set<string>();
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i] ?? "";
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const name = eq > 0 ? token.slice(0, eq) : token;
      if (flags.includes(name) && eq < 0) {
        set.add(name);
        continue;
      }
      if (!valued.includes(name))
        throw new UsageError(
          `${CLI_NAME} space has no option ${/^--[a-z-]{1,30}$/.test(name) ? name : "like that"}`,
        );
      const value = eq > 0 ? token.slice(eq + 1) : args[(i += 1)];
      if (value === undefined) throw new UsageError(`${name} needs a value`);
      values.set(name, value);
      continue;
    }
    positional.push(token);
  }
  return { positional, values, set };
}

const absolute = (io: Io, path: string): string =>
  isAbsolute(path) ? resolve(path) : resolve(currentFolder(io), path);

const defaultFolder = (io: Io, name: string): string =>
  defaultSpaceFolder(resolveLayout(hostFacts(io.env, io.platform)), name);

const EXCLUDED = `If this folder is excluded from sync, open it for writing: ${CLI_NAME} space open <folder> --excluded`;

/**
 * The ways out of a space that is read-only for its folder, as the person
 * runs them: confirm a synced folder is excluded from sync, or restore a backup into a new local
 * folder and claim the copy, which leaves the old folder where it is. A space in a synced folder
 * that waits for its upgrade makes no backup, so the confirmation is its one way out. A damaged
 * space's way out is in the service's own words.
 */
export function wayOut(row: Pick<SpaceRow, "state" | "reason"> & Partial<SpaceRow>): string[] {
  if (row.state === "unavailable" && row.reason === "synced_folder") return [EXCLUDED];
  if (row.state !== "read_only") return [];
  if (row.reason !== "synced_folder" && row.reason !== "network_filesystem") return [];
  const backup = [
    "To move the space, restore a backup into a new local folder and claim the copy:",
    `  ${CLI_NAME} space backup <folder>`,
    `  ${CLI_NAME} space close <folder>`,
    `  ${CLI_NAME} space restore <name> <folder> --to <new folder>`,
    `  ${CLI_NAME} space claim <new folder>`,
    "<name> is the name the backup prints. <new folder> must not exist yet.",
    "The old folder stays where it is, closed, and keeps all its files.",
    "The copy opens at every start from now on.",
  ];
  return row.reason === "network_filesystem" ? backup : [EXCLUDED, ...backup];
}

/** What a restored copy is. Its way out, the claim among it, is the row's message. */
function restoredLine(restored: NonNullable<SpaceRow["restored"]>): string {
  const from = restored.backup === undefined ? "" : ` from ${restored.backup}`;
  return `A copy restored ${local(restored.at)}${from}, to look inside.`;
}

/** What a claim did with the former owner's folders of projects and tasks, in a line. */
function keptFolders(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { kept, not_here: notHere } = value as Record<string, unknown>;
  if (typeof kept !== "number" || typeof notHere !== "number") return undefined;
  if (notHere === 0) return `The projects' and tasks' folders came along (${String(kept)}).`;
  if (kept === 0) {
    return `None of the projects' and tasks' folders (${String(notHere)}) is on this computer.`;
  }
  return `${String(kept)} of the projects' and tasks' folders came along; ${String(notHere)} ${notHere === 1 ? "is" : "are"} not on this computer.`;
}

// A space whose space.json cannot be read, such as one whose folder is gone, is named by its folder.
const nameOf = (row: SpaceRow): string =>
  row.name ?? (row.folder === undefined ? "" : basename(row.folder));

const stateOf = (row: SpaceRow, isDefault: boolean): string =>
  `${row.reason === undefined ? row.state : `${row.state}: ${row.reason}`}${isDefault ? ", default" : ""}`;

/** What a person must know of a space besides its row: what it is, what went wrong, the way out. */
function spaceNotes(row: SpaceRow): string[] {
  return [
    ...(row.restored === undefined ? [] : [restoredLine(row.restored)]),
    ...(row.message === undefined ? [] : [row.message]),
    ...(row.migrated === undefined ? [] : [migratedLine(row.migrated)]),
    ...(row.backup?.message === undefined ? [] : [row.backup.message]),
    ...wayOut(row),
  ];
}

function printSpace(io: Io, row: SpaceRow, verb: string): void {
  const id = row.id ?? row.registered;
  const shown = shownFolder(io);
  io.stdout(
    `${verb}${nameOf(row)}${row.ref_prefix === undefined ? "" : ` (${row.ref_prefix})`}  ${stateOf(row, false)}${id === undefined ? "" : `  ${id}`}${row.folder === undefined ? "" : `  ${shown(row.folder)}`}\n`,
  );
  const notes = [
    ...spaceNotes(row),
    ...(row.backups_folder === undefined ? [] : [`Backups: ${shown(row.backups_folder)}`]),
  ];
  for (const line of notes) io.stdout(`  ${line}\n`);
}

/**
 * A folder or file beside a space or in it, by what it is: the space as a restore in place found it
 * is the person's work, kept on purpose; the rest is what a crash left.
 */
const leftoverLine =
  (shown: (path: string) => string) =>
  (path: string): string =>
    isReplacedFolder(path)
      ? `The space as it was before a restore: ${shown(path)}`
      : `Leftover: ${shown(path)}`;

/** `space list`: a row per space in aligned columns, each followed by what to know of it. */
function printSpaces(io: Io, spaces: readonly SpaceRow[], isDefault: (row: SpaceRow) => boolean) {
  const shown = shownFolder(io);
  const lines = columns(
    [
      ["Space", "Prefix", "State", "ID", "Folder"],
      ...spaces.map((row) => [
        nameOf(row),
        row.ref_prefix ?? "",
        stateOf(row, isDefault(row)),
        row.id ?? row.registered ?? "",
        row.folder === undefined ? "" : shown(row.folder),
      ]),
    ],
    new Set(),
  );
  io.stdout(`${lines[0] ?? ""}\n`);
  spaces.forEach((row, i) => {
    io.stdout(`${lines[i + 1] ?? ""}\n`);
    for (const line of [...spaceNotes(row), ...(row.leftovers ?? []).map(leftoverLine(shown))])
      io.stdout(`  ${line}\n`);
  });
}

/**
 * What the service could not record in machine.toml: the verb was done for this run,
 * and this line says what a restart does instead, and why. On stderr, beside the result.
 */
function printNotRemembered(io: Io, result: Record<string, unknown>): void {
  const line = result["not_remembered"];
  if (typeof line === "string") io.stderr(`${line}\n`);
}

/** How a command picks its space when none is named. */
export interface Unnamed {
  /**
   * False: the machine's default space is not taken, only the one space the service serves. For a
   * command that replaces a space's contents, which a wrong default would aim at the wrong one.
   */
  readonly useDefault?: boolean;
  /** When exactly one served space passes this, that one: `recover` finds the space that needs it. */
  readonly prefer?: (row: Pick<SpaceRow, "state" | "reason" | "restored">) => boolean;
}

/**
 * The space a command names itself: its argument, --space, else TTASKS_SPACE. A folder is made
 * absolute here, so the service never reads it against its own working folder. A name may hold a
 * slash too, so a relative path is a folder only when a folder is there.
 */
export function namedSpace(io: Io, globals: Globals, given?: string): string | undefined {
  const fromEnv = io.env["TTASKS_SPACE"];
  const named = given ?? globals.space ?? (fromEnv === "" ? undefined : fromEnv);
  if (named === undefined) return undefined;
  if (isAbsolute(named) || named === "." || named === "..") return absolute(io, named);
  if (!named.includes("/") && !named.includes("\\")) return named;
  const folder = absolute(io, named);
  return existsSync(folder) ? folder : named;
}

/** Whether TTASKS_SPACE is what names the command's space: no argument and no --space. */
const fromVariable = (io: Io, globals: Globals, given: string | undefined): boolean =>
  given === undefined && globals.space === undefined && (io.env["TTASKS_SPACE"] ?? "") !== "";

/**
 * The refusal of a named space the service does not have. A name from TTASKS_SPACE says so, since
 * a variable left set in a shell is no name the person just typed.
 */
export function noSuchSpace(
  io: Io,
  globals: Globals,
  given: string | undefined,
  named: string,
): ErrorBody {
  if (fromVariable(io, globals, given)) {
    return {
      code: "not_found",
      message: "TTASKS_SPACE names a space the service does not have.",
      hint: `Clear TTASKS_SPACE to use the default space, or set it to one of ${CLI_NAME} space list.`,
    };
  }
  return {
    code: "not_found",
    message: isAbsolute(named)
      ? "The service has no space in that folder."
      : "The service has no space by that ID or name.",
    hint: `Run ${CLI_NAME} space list.`,
  };
}

/**
 * The space a command names (namedSpace). One that only TTASKS_SPACE names is looked up first, so
 * a variable that names no space is refused as that, whatever the command then asks.
 */
export async function checkedSpace(
  io: Io,
  globals: Globals,
  given: string | undefined,
  call: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>,
): Promise<string | undefined> {
  const named = namedSpace(io, globals, given);
  if (named === undefined || !fromVariable(io, globals, given)) return named;
  const rows = ((await call("space/list", {}))["spaces"] as SpaceRow[]).map((s) => ({
    ...s,
    id: s.id ?? s.registered,
  }));
  if (findSpace(rows, named) === undefined) {
    throw new AppError(noSuchSpace(io, globals, given, named));
  }
  return named;
}

/**
 * The space a command names, in the order op/call takes it: its argument, --space, TTASKS_SPACE,
 * the machine's default space (`ttasks space use`), else the one space the service has. The
 * folder that serves it is sent, never its ID, so the service acts on the folder chosen here.
 * `ttasks view` names its space the same way.
 */
export async function whichSpace(
  io: Io,
  globals: Globals,
  given: string | undefined,
  call: (method: string, params: Record<string, unknown>) => Promise<Record<string, unknown>>,
  unnamed: Unnamed = {},
): Promise<string> {
  const named = await checkedSpace(io, globals, given, call);
  if (named !== undefined) return named;
  const result = await call("space/list", {});
  const live = (result["spaces"] as SpaceRow[])
    .filter((s) => s.state !== "closed")
    .map((s) => ({ ...s, id: s.id ?? s.registered }));
  const folderOf = (rows: typeof live): string | undefined => {
    const found = onlySpace(rows);
    return found === "several" ? undefined : found?.folder;
  };
  const preferred = unnamed.prefer === undefined ? [] : live.filter(unnamed.prefer);
  if (preferred.length === 1 && preferred[0]?.folder !== undefined) return preferred[0].folder;
  const defaultId = result["default"];
  if (unnamed.useDefault !== false && typeof defaultId === "string") {
    const folder = folderOf(live.filter((s) => s.id === defaultId));
    if (folder !== undefined) return folder;
  }
  const folder = folderOf(live);
  if (folder !== undefined) return folder;
  throw new UsageError(
    unnamed.useDefault === false
      ? "Name the space: an ID, a name or a folder. This command does not take the default space, since it replaces the space's contents"
      : `Name the space: an ID, a name or a folder, or make one the default: ${CLI_NAME} space use <space>`,
  );
}

export async function spaceCommand(
  io: Io,
  globals: Globals,
  args: readonly string[],
  connect: ConnectOptions,
): Promise<number> {
  const [sub, ...rest] = args;
  let session: Session | undefined;
  const call = async (
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    session ??= await connectService(io, connect);
    return (await session.call(method, params, {
      timeoutMs: Math.max(globals.timeoutS, 120) * 1000,
    })) as Record<string, unknown>;
  };
  const which = (given: string | undefined): Promise<string> =>
    whichSpace(io, globals, given, call);
  const out = (result: Record<string, unknown>, text: () => void): void => {
    if (globals.json) io.stdout(`${JSON.stringify(result)}\n`);
    else text();
  };
  try {
    switch (sub) {
      case undefined:
      case "list": {
        const result = await call("space/list", {});
        out(result, () => {
          const spaces = result["spaces"] as SpaceRow[];
          if (spaces.length === 0)
            io.stdout(`No spaces. Create one with: ${CLI_NAME} space create <name>\n`);
          else
            printSpaces(io, spaces, (row) => row.id !== undefined && row.id === result["default"]);
        });
        return 0;
      }
      case "create": {
        const o = options(rest, ["--path", "--prefix"], []);
        const name = o.positional[0];
        if (name === undefined || o.positional.length > 1)
          throw new UsageError(`${CLI_NAME} space create takes one <name>`);
        const path = o.values.get("--path");
        const result = await call("space/create", {
          name,
          path: path === undefined ? defaultFolder(io, name) : absolute(io, path),
          ...(o.values.has("--prefix") ? { ref_prefix: o.values.get("--prefix") } : {}),
        });
        out(result, () => {
          printSpace(io, result["space"] as SpaceRow, "Created ");
          printNotRemembered(io, result);
        });
        return 0;
      }
      case "open": {
        const o = options(rest, [], ["--excluded", "--retry-migration"]);
        const folder = o.positional[0];
        if (folder === undefined || o.positional.length > 1)
          throw new UsageError(`${CLI_NAME} space open takes one <folder>`);
        const result = await call("space/open", {
          path: absolute(io, folder),
          ...(o.set.has("--excluded") ? { excluded: true } : {}),
          ...(o.set.has("--retry-migration") ? { retry_migration: true } : {}),
        });
        const row = result["space"] as SpaceRow;
        // A space the open left unavailable is not open: its row and why, and a failure to a script.
        const notOpen = row.state === "unavailable";
        out(result, () => {
          printSpace(io, row, notOpen ? "" : "Opened ");
          printNotRemembered(io, result);
        });
        return notOpen ? 1 : 0;
      }
      case "close":
      case "backup":
      case "claim":
      case "recover": {
        const o = options(rest, [], []);
        if (o.positional.length > 1)
          throw new UsageError(`${CLI_NAME} space ${sub} takes one <space>`);
        // Unnamed, `recover` takes the one space that needs a recovery and `claim` the one it takes,
        // before the default.
        const prefer: Unnamed["prefer"] =
          sub === "recover"
            ? (row) => row.reason === "needs_recovery"
            : sub === "claim"
              ? claimable
              : undefined;
        const space = await whichSpace(io, globals, o.positional[0], call, {
          ...(prefer === undefined ? {} : { prefer }),
        });
        const result = await call(`space/${sub}`, { space });
        out(result, () => {
          if (sub === "backup") {
            const backup = result["backup"] as Record<string, unknown>;
            io.stdout(
              `Backed up to ${String(backup["name"])} (seq ${String(backup["seq"])})${typeof backup["folder"] === "string" ? ` in ${shownFolder(io)(backup["folder"])}` : ""}\n`,
            );
            if (result["rebuilt"] === true) {
              io.stdout(
                `The space's database file is damaged: this backup was made again from its tables. ${PRODUCT_NAME} found nothing missing in it.\n`,
              );
            }
            printMissing(io, result["missing"], "The backup leaves out");
          } else if (sub === "recover" && result["recovered"] === false) {
            const row = result["space"] as SpaceRow;
            io.stdout(`${row.name ?? row.folder ?? "The space"} needs no recovery.\n`);
          } else {
            const verb = { close: "Closed ", claim: "Claimed ", recover: "Recovered " }[sub];
            printSpace(io, result["space"] as SpaceRow, verb);
            if (typeof result["backup"] === "string") {
              io.stdout(`The space as it was before the claim is in the backup ${result["backup"]}
`);
            }
            const folders = keptFolders(result["folders"]);
            if (folders !== undefined) io.stdout(`${folders}\n`);
            // The warning at a claim, in the service's words.
            if (typeof result["warning"] === "string") io.stdout(`${result["warning"]}\n`);
            printNotRemembered(io, result);
          }
        });
        return 0;
      }
      case "forget": {
        const o = options(rest, [], []);
        const wanted = o.positional[0];
        if (wanted === undefined || o.positional.length > 1)
          throw new UsageError(`${CLI_NAME} space forget takes one <space>`);
        const result = await call("space/forget", { space: await which(wanted) });
        out(result, () => {
          const row = result["space"] as SpaceRow;
          io.stdout(
            `Forgot ${row.name ?? "the space"}${row.folder === undefined ? "" : ` in ${shownFolder(io)(row.folder)}`}. Its folder and files are kept: ${CLI_NAME} space open <folder> lists it again.\n`,
          );
        });
        return 0;
      }
      case "backups": {
        const o = options(rest[0] === "list" ? rest.slice(1) : rest, [], ["--all"]);
        const every = o.set.has("--all");
        if (o.positional.length > (every ? 0 : 1))
          throw new UsageError(
            every
              ? `${CLI_NAME} space backups --all takes no <space>`
              : `${CLI_NAME} space backups takes one <space>`,
          );
        const result = await call(
          "space/backups",
          every ? {} : { space: await which(o.positional[0]) },
        );
        const shown = shownFolder(io);
        // Each folder of a space's backups: its heading, then its backups, or why there are none.
        const print = (who: string, folders: readonly FolderBackups[], rows: string[][]) => {
          for (const f of folders) {
            if ("away" in f) {
              io.stdout(
                `${who}${shown(f.folder)}: the folder is not there. If it is on a drive that is not connected, connect it.\n`,
              );
            } else if (f.backups.length === 0 && f.leftovers.length === 0) {
              io.stdout(`${who}${shown(f.folder)}: no backups yet.\n`);
            } else {
              io.stdout(`${who}${shown(f.folder)}:\n`);
              for (const line of backupLines(f, rows)) io.stdout(`${line}\n`);
            }
          }
        };
        const backupsOf = (folders: readonly FolderBackups[]) =>
          folders.flatMap((f) => ("away" in f ? [] : f.backups));
        out(result, () => {
          if (!every) {
            const folders = result["folders"] as FolderBackups[];
            print("In ", folders, backupsOf(folders).map(backupRow));
            return;
          }
          const spaces = result["spaces"] as SpaceBackups[];
          if (spaces.length === 0) io.stdout("No backups.\n");
          const rows = spaces.flatMap((s) => backupsOf(s.folders).map(backupRow));
          spaces.forEach((s, i) => {
            if (i > 0) io.stdout("\n");
            print(
              `${s.name ?? s.id}${s.listed ? "" : " (no longer listed)"}, in `,
              s.folders,
              rows,
            );
          });
        });
        return 0;
      }
      case "export": {
        const o = options(rest, ["--mode"], ["--with-jsonl"]);
        if (o.positional.length > 1)
          throw new UsageError(`${CLI_NAME} space export takes one <space>`);
        const result = await call("space/export", {
          space: await which(o.positional[0]),
          ...(o.values.has("--mode") ? { mode: o.values.get("--mode") } : {}),
          ...(o.set.has("--with-jsonl") ? { with_jsonl: true } : {}),
        });
        out(result, () => {
          const bundle = result["export"] as Record<string, unknown>;
          io.stdout(
            `Exported to ${shownFolder(io)(str(bundle["file"]))} (seq ${str(bundle["seq"])}, ${sizeText(Number(bundle["size"]))})\n`,
          );
          // The export screen says that a bundle is plaintext.
          io.stdout(
            "The bundle is a plain, unencrypted copy of the space. Keep it where only you can read it.\n",
          );
          printMissing(io, bundle["missing"], "The bundle leaves out");
          const secrets = (bundle["secrets"] ?? []) as { kind: string; place: string }[];
          if (secrets.length > 0) {
            const where = secrets.map((s) => `${s.kind.replaceAll("_", " ")} in ${s.place}`);
            io.stdout(
              `Warning: it holds text shaped like a secret (${where.join(", ")}). Whoever reads the bundle can use it.\n`,
            );
          }
        });
        return 0;
      }
      case "restore": {
        const o = options(rest, ["--to", "--in-place"], ["--in-place", "--without-missing-files"]);
        const backup = o.positional[0];
        if (backup === undefined || o.positional.length > 2)
          throw new UsageError(`${CLI_NAME} space restore takes one <backup>`);
        const to = o.values.get("--to");
        const inPlace = o.set.has("--in-place") || o.values.has("--in-place");
        if ((to === undefined) === !inPlace)
          throw new UsageError(`${CLI_NAME} space restore takes --to <folder> or --in-place`);
        // A path is a file. A bare name is a backup's or a bundle's as `space backups` prints it,
        // in the folders of the space named after it; with --to, a bare file name with its
        // extension stays a file in the working folder.
        const isFile =
          isAbsolute(backup) ||
          backup.includes("/") ||
          backup.includes("\\") ||
          (/\.(?:db\.gz|zip)$/i.test(backup) && to !== undefined);
        const result = await call("space/restore", {
          backup: isFile ? absolute(io, backup) : backup,
          // In place replaces the space's contents: the default space is not taken for it.
          ...(to === undefined
            ? {
                space: await whichSpace(
                  io,
                  globals,
                  o.values.get("--in-place") ?? o.positional[1],
                  call,
                  { useDefault: false },
                ),
              }
            : { to: absolute(io, to) }),
          // `latest` names the space whose newest verified backup it restores, a backup's name the
          // space it is of, and a backup's file named with a space (its argument or --space) the
          // space it must be of. A file named alone restores whatever space it holds: TTASKS_SPACE
          // and the default space are where a terminal works, not a statement about the file.
          ...(to !== undefined &&
          (!isFile || o.positional[1] !== undefined || globals.space !== undefined)
            ? { of: await which(o.positional[1]) }
            : {}),
          ...(o.set.has("--without-missing-files") ? { without_missing_files: true } : {}),
        });
        out(result, () => {
          // In place: the backup it came from, and whether everything came with it.
          if (typeof result["whole"] === "boolean") {
            printSpace(io, result["space"] as SpaceRow, "Restored ");
            const backup = str(result["backup"]);
            // The check is of the database's rows: files left out are named below it.
            const filesOut = Array.isArray(result["missing"]) && result["missing"].length > 0;
            io.stdout(
              result["whole"]
                ? `  From a new backup of everything its database still held (${backup}). ${PRODUCT_NAME} found ${filesOut ? "no row of it missing, and some attached files are not in it" : "nothing missing in it"}.\n`
                : `  From the backup of ${local(str(result["made_at"]))} (${backup}). Changes made after it are not in it.\n`,
            );
            const skipped = (result["skipped"] ?? []) as string[];
            if (skipped.length > 0) {
              io.stdout(`  Newer backups that do not restore, kept: ${skipped.join(", ")}\n`);
            }
            io.stdout(
              `The space as it was is kept in ${shownFolder(io)(str(result["replaced"]))}\n`,
            );
            printMissing(io, result["missing"], "Restored without");
            printNotRemembered(io, result);
            return;
          }
          if (typeof result["backup"] === "string") {
            const history = result["history"] as History | undefined;
            const others = (result["other_histories"] ?? []) as History[];
            if (history?.this_copy === false) {
              io.stdout(
                `No backup of this copy of the space was found, so the copy whose backups were made last was taken: ${reach(history)}.\n`,
              );
            }
            const folder =
              typeof result["backup_folder"] === "string"
                ? ` in ${shownFolder(io)(result["backup_folder"])}`
                : "";
            io.stdout(`The newest backup that verifies: ${result["backup"]}${folder}\n`);
            const away = (result["not_looked_in"] ?? []) as string[];
            for (const dir of away) {
              io.stdout(
                `Not looked in ${shownFolder(io)(dir)}: the folder is not there. If it is on a drive that is not connected, connect it.\n`,
              );
            }
            if (others.length > 0) {
              const copies =
                others.length === 1 ? "another copy" : `${String(others.length)} other copies`;
              io.stdout(
                `The backups folders also hold backups of ${copies} of this space, claimed on another computer or replaced by a restore (${others.map(reach).join("; ")}). ${CLI_NAME} space backups lists them; restore one by its name: ${CLI_NAME} space restore <name> <space> --to <folder>\n`,
              );
            }
          }
          // Another folder serves the space: the copy is made, and not opened beside it.
          if (typeof result["not_opened"] === "string") {
            io.stdout(
              `Restored into ${shownFolder(io)(str(result["folder"]))}\n${result["not_opened"]}\n`,
            );
            printMissing(io, result["missing"], "Restored without");
            return;
          }
          const space = result["space"] as SpaceRow;
          printSpace(io, space, "Restored ");
          if (typeof result["replaced"] === "string") {
            io.stdout(`The space as it was is kept in ${shownFolder(io)(result["replaced"])}\n`);
          }
          printMissing(io, result["missing"], "Restored without");
          printNotRemembered(io, result);
        });
        return 0;
      }
      case "rescue": {
        const o = options(rest, [], []);
        if (o.positional.length > 1)
          throw new UsageError(`${CLI_NAME} space rescue takes one <space>`);
        const result = await call("space/rescue", { space: await which(o.positional[0]) });
        out(result, () => {
          const rescue = result["rescue"] as Record<string, unknown>;
          const failed = rescue["failed"] as string[];
          io.stdout(
            `Rescued ${str(rescue["rows"])} rows of ${str(rescue["tables"])} tables into ${str(rescue["file"])}\n`,
          );
          if (failed.length > 0) io.stdout(`Not read to the end: ${failed.join(", ")}\n`);
          if (typeof rescue["files"] === "string") {
            io.stdout(`Their attached files, by hash, are in ${rescue["files"]}\n`);
          }
          printMissing(io, rescue["missing"], "The rescue leaves out");
          if (rescue["identity"] === "unconfirmed") {
            io.stdout(
              "The damaged database no longer says which space it holds: check that these rows are this space's.\n",
            );
          }
        });
        return 0;
      }
      case "use": {
        const o = options(rest, [], []);
        const wanted = o.positional[0];
        if (wanted === undefined || o.positional.length > 1)
          throw new UsageError(`${CLI_NAME} space use takes one <space>`);
        // The service takes the ID: a name or a folder is resolved here, and two spaces that
        // match are never decided between.
        const listed = (await call("space/list", {}))["spaces"] as SpaceRow[];
        const folder =
          isAbsolute(wanted) || /[/\\]/.test(wanted) ? absolute(io, wanted) : undefined;
        const fold = (s: string) => (io.platform === "linux" ? s : s.toLowerCase());
        const matches = listed.filter((row) =>
          folder !== undefined
            ? row.folder !== undefined && fold(row.folder) === fold(folder)
            : row.id === wanted || row.name?.toLowerCase() === wanted.toLowerCase(),
        );
        const byId = matches.filter((row) => row.id === wanted);
        const chosen = byId.length > 0 ? byId : matches;
        // Copies of one space share its ID, which is what the default names: they are one match.
        if (new Set(chosen.map((row) => row.id)).size > 1)
          throw new UsageError("Several spaces match: name it by its folder");
        const id = chosen[0]?.id;
        if (id === undefined) {
          return printError(io, globals.json, noSuchSpace(io, globals, wanted, folder ?? wanted));
        }
        const result = await call("space/use", { space: id });
        out(result, () => {
          io.stdout(`New tabs and commands without --space now use ${chosen[0]?.name ?? id}.\n`);
        });
        return 0;
      }
      default:
        throw new UsageError(
          `${CLI_NAME} space has list, create, open, close, forget, backup, backups, export, restore, rescue, claim, recover and use`,
        );
    }
  } catch (error) {
    if (error instanceof UsageError) return printUsage(io, globals.json, error.message, "space");
    return printError(io, globals.json, bodyOf(asAppError(error)));
  } finally {
    session?.close();
  }
}

/**
 * The files a restore, an export or a rescue left without their bytes, which no copy held: their
 * notes keep them by name.
 */
function printMissing(io: Io, missing: unknown, what: string): void {
  if (!Array.isArray(missing) || missing.length === 0) return;
  const names = missing.filter((n): n is string => typeof n === "string");
  const files =
    names.length === 1 ? "this file, which" : `these ${String(names.length)} files, which`;
  io.stdout(`${what} ${files} no copy held whole: ${names.join(", ")}\n`);
}
