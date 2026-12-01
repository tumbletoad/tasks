// A folder a person or an agent names, made into the form the space stores, and the checks made at
// bind: only this machine's service can look at this machine's folders, so these checks live here
// and the writer checks the form alone.
//
// The stored form: the path as this machine spells it, absolute, with the person's home written as
// `~`. Only the separators are normalised (no doubled or trailing one, `\` on Windows, an upper-case
// drive letter); the Unicode form is kept as given, since a composed and a decomposed `é` are two
// folders on Linux, and a link stays a link, so retargeting it moves the folder.
//
// The checks at bind, each cheap and each about a person's work:
// - the folder exists and is a folder (a link to one counts);
// - it is not inside TTasks's own data: the TTasks home or a space folder this machine registers, or
//   one of those folders itself. Judged by what the folders are on disk: each folder from the
//   candidate's real path up to its root is compared by identity with each of them.
// Any number of projects may share a folder: `sharers` finds the others, so an answer can say so.
//
// Every look is bounded, so a folder on a share that does not answer never hangs a call. A look
// whose late answer would refuse or lose what a person asked for (a folder set, Open, a move, the
// folder picker, the call's own working folder) waits as long as a drive takes to wake (LOOK_MS).
// A look whose late answer only leaves something unsaid (whether a listed folder is missing,
// another project folder's identity, a repository's name) waits briefly (GLANCE_MS), and a late
// answer is not known: never "missing". The look itself runs in Node's file system threads, which
// a share that never answers keeps busy until the OS gives up.
import { realpath, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { PRODUCT_NAME } from "@ttasks/brand";
import { AppError } from "@ttasks/contracts";
import { carriedTo, FOLDER_PATH_MAX, rebased, segmentsOf, type FolderOs } from "@ttasks/storage";

/** Why a folder is not bound. */
export type FolderReason =
  | "no_cwd"
  | "not_absolute"
  | "invalid_path"
  | "folder_missing"
  | "not_a_directory"
  | "folder_unreadable"
  | "folder_reserved"
  | "not_answering";

/** How long a look a person waits on may take: a drive that wakes up answers within it. */
export const LOOK_MS = 10_000;
/** How long a look that only adds to what is shown may take before its answer is not known. */
export const GLANCE_MS = 2_000;

let patience = 1;

/**
 * Gives every look of this process `times` its limit. For a test that compares answers and not
 * the limit: on a loaded machine a look at a folder that is fine can take longer than the limit,
 * and the answer would be the machine's.
 */
export function lookPatience(times: number): void {
  patience = times;
}

const SENTENCES: Readonly<Record<FolderReason, string>> = {
  no_cwd: 'A folder given as "cwd" needs your working folder',
  not_absolute: "Not an absolute folder, nor one under ~",
  invalid_path: "A folder path this machine cannot store as given",
  folder_missing: "The folder is not there",
  not_a_directory: "Not a folder",
  folder_unreadable: "The folder could not be read",
  folder_reserved: `A folder inside ${PRODUCT_NAME}'s own data: an agent working there would change it`,
  not_answering: "The folder did not answer in time",
};

const HINTS: Partial<Record<FolderReason, string>> = {
  no_cwd: "Pass cwd, your working folder as an absolute path, or give the folder itself.",
  not_absolute: "Give an absolute path, or one that starts with ~.",
  folder_missing: "Make the folder first, then name it.",
  folder_reserved: `Choose a folder outside the ${PRODUCT_NAME} home and the space folders.`,
  not_answering: "Check that its drive or share is connected, then try again.",
};

/**
 * The refusal of a folder at input path `at`: `invalid_input` with the reason. Never the path
 * itself: the caller sent it.
 */
export function folderRefused(
  at: string,
  reason: FolderReason,
  extra: { task?: string } = {},
): AppError {
  const message = SENTENCES[reason];
  const hint = HINTS[reason];
  return new AppError({
    code: "invalid_input",
    message: `${message}.`,
    ...(hint === undefined ? {} : { hint }),
    data: {
      issues: [{ path: at, message }],
      reason,
      ...(extra.task === undefined ? {} : { task: extra.task }),
    },
  });
}

export const osOf = (platform: NodeJS.Platform): FolderOs =>
  platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux";

const pathFor = (platform: NodeJS.Platform) => (platform === "win32" ? win32 : posix);

// eslint-disable-next-line no-control-regex -- the controls are what this refuses.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** A folder as the space stores it, and as this machine opens it. */
export interface Folder {
  /** The stored form: the home as `~`. */
  readonly stored: string;
  /** The absolute path this machine opens. */
  readonly absolute: string;
}

/**
 * The stored form of `given` (an absolute path, or `~` and a path under the home) on this machine,
 * or the reason it has none. `home` is this machine's home folder for the person.
 */
export function storedForm(
  given: string,
  home: string,
  platform: NodeJS.Platform,
): Folder | FolderReason {
  if (!given.isWellFormed() || CONTROL.test(given)) return "invalid_path";
  const path = pathFor(platform);
  const windows = platform === "win32";
  const sep = windows ? "\\" : "/";
  let text = windows ? given.replaceAll("/", "\\") : given;
  if (text === "~" || text.startsWith(`~${sep}`)) text = `${home}${text.slice(1)}`;
  else if (!path.isAbsolute(text)) return "not_absolute";
  // A drive-relative Windows path (`C:x`, `\x`) names a folder that depends on the current one.
  if (windows && !/^([A-Za-z]:\\|\\\\[^\\])/u.test(text)) return "not_absolute";
  const unc = windows && text.startsWith("\\\\");
  const body = unc ? text.slice(2) : text;
  const parts = body.split(sep);
  // A root keeps its own separator: `/` and `C:\`.
  const head = parts[0] ?? "";
  const rest = parts.slice(1).filter((part) => part !== "" && part !== ".");
  // `a/link/..` is not `a` when `link` is a link, so `..` is not folded away by its text.
  if (rest.includes("..")) return "invalid_path";
  let absolute: string;
  if (unc) {
    if (head === "" || rest.length === 0) return "not_absolute";
    absolute = `\\\\${[head, ...rest].join(sep)}`;
  } else if (windows) {
    const drive = head.toUpperCase();
    absolute = rest.length === 0 ? `${drive}\\` : `${drive}\\${rest.join(sep)}`;
  } else {
    absolute = rest.length === 0 ? "/" : `/${rest.join(sep)}`;
  }
  if (Array.from(absolute).length > FOLDER_PATH_MAX) return "invalid_path";
  const os = osOf(platform);
  const homeParts = home.split(sep).filter((part, k) => part !== "" || k === 0);
  const own = absolute.split(sep);
  const fold = (s: string): string => (os === "linux" ? s : s.toLowerCase());
  const under =
    own.length >= homeParts.length &&
    homeParts.every((part, k) => fold(part) === fold(own[k] ?? ""));
  const stored = under ? ["~", ...own.slice(homeParts.length)].join(sep) : absolute;
  if (Array.from(stored).length > FOLDER_PATH_MAX) return "invalid_path";
  return { stored, absolute };
}

/** The longest project name a folder's name gives (organize's names take as many). */
const NAME_MAX = 120;

/** A folder's own name, as a project made from it is called: none for a drive or a root. */
export function folderName(absolute: string, platform: NodeJS.Platform): string | undefined {
  const name = pathFor(platform).basename(absolute);
  return name === "" ? undefined : Array.from(name).slice(0, NAME_MAX).join("");
}

/** A stored path of this machine as it opens it: `~` expanded with the home. */
export function expanded(stored: string, home: string, platform: NodeJS.Platform): string {
  const sep = platform === "win32" ? "\\" : "/";
  return stored === "~" || stored.startsWith(`~${sep}`) ? `${home}${stored.slice(1)}` : stored;
}

/**
 * The absolute path a stored folder opens on this machine: `~` expanded with the home, or
 * undefined for a home path when the home is not known.
 */
export function openPath(
  stored: string,
  home: string | undefined,
  platform: NodeJS.Platform,
): string | undefined {
  const sep = platform === "win32" ? "\\" : "/";
  if (stored !== "~" && !stored.startsWith(`~${sep}`)) return stored;
  return home === undefined ? undefined : expanded(stored, home, platform);
}

/**
 * Whether a stored folder is a folder on this machine now, for a list or a digest to show: `here`
 * when it is there and is a folder, a link to one included; `missing` when it is not; `unknown`
 * when the look did not answer in GLANCE_MS, which the list shows as nothing.
 */
export async function folderState(
  stored: string,
  home: string | undefined,
  platform: NodeJS.Platform,
): Promise<"here" | "missing" | "unknown"> {
  const open = openPath(stored, home, platform);
  if (open === undefined) return "missing";
  const found = await bounded(async () => {
    try {
      return (await stat(open)).isDirectory();
    } catch {
      return false;
    }
  }, GLANCE_MS);
  return found === "not_answering" ? "unknown" : found ? "here" : "missing";
}

/** How many ticks a look's limit is counted in: a stall of this process counts as one of them. */
const TICKS = 20;

/** Calls `late` once a look had `ms` of this process's time; the function it returns stops that. */
export type LookClock = (ms: number, late: () => void) => () => void;

/**
 * The process's own clock: a stall of this process, however long, counts as one tick of `ms / 20`,
 * so a look of several steps still gets its whole limit after the service was held up between them.
 */
const processClock: LookClock = (ms, late) => {
  let left = Math.max(1, Math.min(TICKS, Math.floor(ms)));
  const timer = setInterval(
    () => {
      left -= 1;
      if (left > 0) return;
      clearInterval(timer);
      late();
    },
    Math.ceil(ms / left),
  );
  return () => {
    clearInterval(timer);
  };
};

let clock = processClock;

/** Gives every look of this process `next` as its clock, the process's own when none: for a test. */
export function lookClock(next?: LookClock): void {
  clock = next ?? processClock;
}

/**
 * Runs a look at the disk, or answers `not_answering` once it had `ms` of the time this process
 * was running (LookClock), and aborts the signal it was given.
 */
export async function bounded<T>(
  look: (signal: AbortSignal) => Promise<T>,
  ms = LOOK_MS,
): Promise<T | "not_answering"> {
  const giveUp = new AbortController();
  let stop = (): void => undefined;
  const late = new Promise<"not_answering">((resolve) => {
    stop = clock(ms * patience, () => {
      giveUp.abort();
      resolve("not_answering");
    });
  });
  try {
    return await Promise.race([look(giveUp.signal), late]);
  } finally {
    stop();
  }
}

/** What a folder is on disk: its file identity, or its real path where the volume gives none. */
async function identityOf(path: string, platform: NodeJS.Platform): Promise<string | undefined> {
  try {
    const found = await stat(path, { bigint: true });
    if (found.ino !== 0n) return `id:${String(found.dev)}:${String(found.ino)}`;
    const real = await realpath(path);
    return `path:${osOf(platform) === "linux" ? real : real.toLowerCase()}`;
  } catch {
    return undefined;
  }
}

/** The folders from `real` up to its root. */
function ancestors(real: string, platform: NodeJS.Platform): string[] {
  const path = pathFor(platform);
  const list = [real];
  for (let at = real; path.dirname(at) !== at; at = path.dirname(at)) list.push(path.dirname(at));
  return list;
}

/** A live project's folder on this machine. */
export interface ProjectFolder {
  readonly project: string;
  readonly name: string;
  readonly stored: string;
}

export interface BindFacts {
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** TTasks's own data: the TTasks home and the folder of each space this machine registers. */
  readonly reserved: readonly string[];
}

/**
 * The checks at bind (the module header) on a folder in stored form: undefined when it may be
 * bound, else the reason.
 */
export async function checkFolder(
  folder: Folder,
  facts: BindFacts,
): Promise<FolderReason | undefined> {
  const looked = await bounded(async () => {
    try {
      const found = await stat(folder.absolute);
      return found.isDirectory() ? "ok" : "not_a_directory";
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === "ENOENT" || code === "ENOTDIR" ? "folder_missing" : "folder_unreadable";
    }
  });
  if (looked !== "ok") return looked;
  return reservedBy(folder.absolute, facts);
}

/**
 * The projects whose folder holds `folder` most closely: the folder itself, or the deepest of the
 * project folders it lies in, every project that has that folder. A project folder holds it by its
 * stored text with the machine's case rule, or by identity, so a folder reached through a link
 * still belongs to its project. The folder's own identities decide where a capture is filed and are
 * waited for (LOOK_MS); a project folder that does not answer within GLANCE_MS is judged by its
 * text alone.
 * `exact`: the folder is theirs. `looks` keeps the project folders' identities for the next folder
 * of the same call.
 */
export async function deepestProject<P extends ProjectFolder>(
  folder: Folder,
  projects: readonly P[],
  facts: Pick<BindFacts, "home" | "platform">,
  looks: Map<string, Promise<string | undefined>> = new Map(),
): Promise<{ projects: P[]; exact: boolean } | undefined> {
  if (projects.length === 0) return undefined;
  const { platform } = facts;
  const os = osOf(platform);
  const depth = segmentsOf(folder.stored, os).length;
  // How many folders up from `folder` each project's folder is, by its text.
  const byText = projects.map((p) =>
    rebased(folder.stored, p.stored, p.stored, os) === undefined
      ? undefined
      : depth - segmentsOf(p.stored, os).length,
  );
  const up = await bounded(async () => {
    try {
      const real = await realpath(folder.absolute);
      return await Promise.all(ancestors(real, platform).map((at) => identityOf(at, platform)));
    } catch {
      return [];
    }
  });
  const byIdentity = await Promise.all(
    projects.map(async (p) => {
      if (up === "not_answering" || up.length === 0) return undefined;
      let look = looks.get(p.stored);
      if (look === undefined) {
        look = bounded(
          () => identityOf(expanded(p.stored, facts.home, platform), platform),
          GLANCE_MS,
        ).then((found) => (found === "not_answering" ? undefined : found));
        looks.set(p.stored, look);
      }
      const theirs = await look;
      if (theirs === undefined) return undefined;
      const k = up.indexOf(theirs);
      return k === -1 ? undefined : k;
    }),
  );
  const distances = projects.map((_, k) => {
    const found = [byText[k], byIdentity[k]].filter((d): d is number => d !== undefined);
    return found.length === 0 ? Infinity : Math.min(...found);
  });
  const best = Math.min(...distances);
  if (best === Infinity) return undefined;
  return { projects: projects.filter((_, k) => distances[k] === best), exact: best === 0 };
}

/** The projects of `projects` whose folder is `folder` itself (deepestProject's `exact`). */
export async function sharers<P extends ProjectFolder>(
  folder: Folder,
  projects: readonly P[],
  facts: Pick<BindFacts, "home" | "platform">,
): Promise<P[]> {
  const found = await deepestProject(folder, projects, facts);
  return found?.exact === true ? found.projects : [];
}

/** A folder inside the one that changed, and where it goes. */
export interface Follower {
  readonly kind: "project" | "task";
  readonly owner: string;
  readonly label: string;
  readonly from: string;
  readonly to: string;
}

/** Why the folders inside an owner's old folder stayed where they are (moveOf). */
export type Stayed = "old_folder_there" | "old_folder_unseen" | "unchecked" | "not_in_new_folder";

/** Why `n` folders inside the old one stayed, as the end of a sentence for an agent. */
export function stayedWhy(because: Stayed, n: number): string {
  switch (because) {
    case "old_folder_there":
      return "the old folder is still there";
    case "old_folder_unseen":
      return "the old folder cannot be seen and nothing shows that the new one is it";
    case "unchecked":
      return "a folder could not be checked";
    case "not_in_new_folder":
      return n === 1 ? "it is not in the new folder" : "they are not in the new folder";
  }
}

/** What a folder change does to the folders inside the old one: which move along, which stay. */
export interface Move {
  readonly moved: readonly Follower[];
  readonly stayed: readonly Follower[];
  /** Why `stayed` stayed, when any did. */
  readonly because?: Stayed;
}

/**
 * What a folder change from `old` to `next` does to the folders inside the old one (`here`, every
 * live folder on this machine, the owner's own among them). They move along only when the old
 * folder was moved: it is gone, `next` is that folder (`movedHere`), and each is there inside
 * `next`, as a move in a file manager takes everything inside it; one that is not there stays.
 * Otherwise every one stays: the old folder is still there, so the owner was given another; or it
 * is not seen (a drive unplugged, a share offline) and nothing shows that `next` is it, for an
 * absence is no proof of a move; or a look did not answer, and nothing moves on a guess. None is
 * inside when the change names the folder itself, one inside it or one around it.
 */
export async function moveOf(
  old: string | undefined,
  next: Folder,
  self: { readonly kind: "project" | "task"; readonly owner: string },
  here: readonly { kind: "project" | "task"; owner: string; label: string; path: string }[],
  facts: Pick<BindFacts, "home" | "platform">,
  movedHere: () => Promise<boolean | "not_answering">,
): Promise<Move> {
  if (old === undefined) return { moved: [], stayed: [] };
  const os = osOf(facts.platform);
  const inside: Follower[] = [];
  for (const folder of here) {
    if (folder.kind === self.kind && folder.owner === self.owner) continue;
    const to = carriedTo(folder.path, old, next.stored, os);
    if (to === undefined || to === folder.path) continue;
    inside.push({ ...folder, from: folder.path, to });
  }
  if (inside.length === 0) return { moved: [], stayed: [] };
  const stay = (because: Stayed): Move => ({ moved: [], stayed: inside, because });
  const gone = await lookAt(expanded(old, facts.home, facts.platform));
  if (gone === "unchecked") return stay("unchecked");
  // Only a folder there is the old folder; a file at its path is not.
  if (gone === "folder") return stay("old_folder_there");
  const moved = await movedHere();
  if (moved === "not_answering") return stay("unchecked");
  if (!moved) return stay("old_folder_unseen");
  const found = await Promise.all(
    inside.map((f) => lookAt(expanded(f.to, facts.home, facts.platform))),
  );
  if (found.includes("unchecked")) return stay("unchecked");
  const missing = inside.filter((_, k) => found[k] !== "folder");
  return {
    moved: inside.filter((_, k) => found[k] === "folder"),
    stayed: missing,
    ...(missing.length === 0 ? {} : { because: "not_in_new_folder" as const }),
  };
}

/** What is at a path: a folder, something else, nothing, or no answer to the look. */
type Found = "folder" | "other" | "none" | "unchecked";

async function lookAt(absolute: string): Promise<Found> {
  const found = await bounded(async (): Promise<Found> => {
    try {
      return (await stat(absolute)).isDirectory() ? "folder" : "other";
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === "ENOENT" || code === "ENOTDIR" ? "none" : "unchecked";
    }
  });
  return found === "not_answering" ? "unchecked" : found;
}

/**
 * Whether the folder at `absolute` is TTasks's own data or inside it, by identity: undefined when it
 * is not or is not there, `folder_reserved` when it is.
 */
export async function reservedBy(
  absolute: string,
  facts: Pick<BindFacts, "platform" | "reserved">,
): Promise<"folder_reserved" | "not_answering" | undefined> {
  const { platform } = facts;
  const found = await bounded(async () => {
    let real: string;
    try {
      real = await realpath(absolute);
    } catch {
      return undefined;
    }
    const own = new Set<string>();
    for (const folder of facts.reserved) {
      const id = await identityOf(folder, platform);
      if (id !== undefined) own.add(id);
    }
    if (own.size === 0) return undefined;
    for (const folder of ancestors(real, platform)) {
      const id = await identityOf(folder, platform);
      if (id !== undefined && own.has(id)) return "folder_reserved" as const;
    }
    return undefined;
  });
  return found;
}
