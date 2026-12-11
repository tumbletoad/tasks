// Settings > Backups' model: each folder's backups as the service read them, grouped by space, and
// what a delete of a choice of them takes. A space is known by its ID; a folder only says where its
// backups are. Pure, so the page and its tests share it.
import type { BackupRow, BackupsRead, BackupsView } from "@ttasks/contracts/backups";

/** One folder of a space's backups, as far as it was read. */
export interface GroupFolder {
  readonly key: string;
  readonly path: string;
  /** The folder the space's backups go to now. */
  readonly current: boolean;
  readonly state: "reading" | "away" | "unreadable" | "read";
  readonly backups: readonly BackupRow[];
  /** The bytes of the attached files these backups share. */
  readonly filesSize: number;
}

/** A space's backups, in every folder that holds them. */
export interface Group {
  readonly id: string;
  /** None once this computer no longer knows the space's name. */
  readonly name: string | undefined;
  /** A space on this computer; else one removed, whose backups are all it left here. */
  readonly listed: boolean;
  /** When its newest backup known to pass a trial restore was made. */
  readonly checked: string | undefined;
  readonly folders: readonly GroupFolder[];
}

const folderOf = (
  key: string,
  path: string,
  current: boolean,
  read: BackupsRead | undefined,
  id: string,
): GroupFolder => {
  const mine = read?.state === "read" ? read.spaces.find((s) => s.space === id) : undefined;
  return {
    key,
    path,
    current,
    state: read === undefined ? "reading" : read.state,
    backups: mine?.backups ?? [],
    filesSize: mine?.files_size ?? 0,
  };
};

/** A folder holds something of a space: backups, or attached files that only Delete all takes. */
const holds = (folder: GroupFolder): boolean => folder.backups.length > 0 || folder.filesSize > 0;

/** The newest backup's time in a group, for ordering removed spaces. */
const newestOf = (group: Group): string =>
  group.folders
    .flatMap((f) => f.backups)
    .reduce((at, b) => (b.created_at > at ? b.created_at : at), "");

/**
 * The spaces' backups: each space on this computer with its folder now first (also while it is read,
 * empty or not there) and every other folder that holds some of its backups or attached files; then
 * the removed spaces whose backups or attached files a folder holds, newest first.
 */
export function groupsOf(view: BackupsView, reads: ReadonlyMap<string, BackupsRead>): Group[] {
  const listed = view.spaces.map((space): Group => {
    const folders = view.folders.flatMap((f) => {
      // By key, never by path: the service says which folder is the one in use.
      const current = f.key === space.key;
      const folder = folderOf(f.key, f.path, current, reads.get(f.key), space.id);
      return current || holds(folder) ? [folder] : [];
    });
    return {
      id: space.id,
      name: space.name,
      listed: true,
      checked: space.checked,
      folders: [...folders.filter((f) => f.current), ...folders.filter((f) => !f.current)],
    };
  });
  const known = new Set(view.spaces.map((s) => s.id));
  const others = new Set<string>();
  for (const read of reads.values()) {
    if (read.state !== "read") continue;
    for (const s of read.spaces)
      if (!known.has(s.space) && (s.backups.length > 0 || s.files_size > 0)) others.add(s.space);
  }
  const removed = [...others]
    .map((id): Group => ({
      id,
      name: view.removed.find((r) => r.id === id)?.name,
      listed: false,
      checked: undefined,
      folders: view.folders.flatMap((f) => {
        const folder = folderOf(f.key, f.path, false, reads.get(f.key), id);
        return holds(folder) ? [folder] : [];
      }),
    }))
    .sort((a, b) => newestOf(b).localeCompare(newestOf(a)));
  return [...listed, ...removed];
}

/**
 * Whether a folder's backups can all go with their attached files: a removed space's, or one a
 * space's backups no longer go to. Attached files with no backup left go the same way.
 */
export const leftBehind = (folder: GroupFolder): boolean =>
  !folder.current && folder.state === "read" && holds(folder);

/** What deleting a choice of backups takes, for its confirmation. */
export interface Deletion {
  readonly count: number;
  /** The bytes of the chosen backups, and of the attached files when they go too. */
  readonly size: number;
  /** Each space's chosen backups, by when they were made, oldest first. */
  readonly spaces: readonly { readonly group: Group; readonly picked: readonly BackupRow[] }[];
  /** The spaces on this computer whose newest complete backup is in the choice. */
  readonly newest: readonly Group[];
  /** The spaces on this computer that keep no complete backup after it. */
  readonly all: readonly Group[];
  /** A space's newest backup known to restore is in the choice. */
  readonly unchecked: boolean;
  /**
   * The folders that have not given their backups (still read, away or unreadable), where the
   * choice takes a space's backups: `newest` and `all` count without them.
   */
  readonly uncounted: readonly Unread[];
}

/** A backups folder that has not given its backups. */
export interface Unread {
  readonly key: string;
  readonly path: string;
  readonly state: "reading" | "away" | "unreadable";
}

/** The folders of the list that have not given all their backups. */
export const unreadOf = (view: BackupsView, reads: ReadonlyMap<string, BackupsRead>): Unread[] =>
  view.folders.flatMap((f) => {
    const read = reads.get(f.key);
    const state =
      read === undefined
        ? "reading"
        : read.state !== "read"
          ? read.state
          : read.incomplete === true
            ? "unreadable"
            : undefined;
    return state === undefined ? [] : [{ key: f.key, path: f.path, state }];
  });

export function deletionOf(
  groups: readonly Group[],
  chosen: ReadonlySet<string>,
  files: GroupFolder | undefined,
  unread: readonly Unread[] = [],
): Deletion {
  const spaces: { group: Group; picked: BackupRow[] }[] = [];
  const newest: Group[] = [];
  const all: Group[] = [];
  let count = 0;
  let size = files?.filesSize ?? 0;
  let unchecked = false;
  let claims = false;
  for (const group of groups) {
    const rows = group.folders.flatMap((f) => f.backups);
    const picked = rows.filter((b) => chosen.has(b.id));
    if (picked.length === 0) continue;
    count += picked.length;
    size += picked.reduce((sum, b) => sum + b.size, 0);
    spaces.push({
      group,
      picked: [...picked].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    });
    if (!group.listed) continue;
    claims = true;
    const complete = rows.filter((b) => b.state === "ok");
    const top = complete.reduce<BackupRow | undefined>(
      (best, b) => (best === undefined || b.created_at > best.created_at ? b : best),
      undefined,
    );
    if (complete.length > 0 && complete.every((b) => chosen.has(b.id))) all.push(group);
    else if (top !== undefined && chosen.has(top.id)) newest.push(group);
    if (group.checked !== undefined && picked.some((b) => b.created_at === group.checked)) {
      unchecked = true;
    }
  }
  return { count, size, spaces, newest, all, unchecked, uncounted: claims ? unread : [] };
}

/** A size in the unit that fits it: 950 B, 9.5 kB, 312 kB, 3.1 MB. */
export function sizeText(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const shown = unit === 0 || value >= 9.95 ? String(Math.round(value)) : value.toFixed(1);
  return `${shown} ${units[unit] ?? ""}`;
}
