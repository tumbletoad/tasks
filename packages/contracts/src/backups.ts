// What Settings > Backups reads and sends: where this computer's backups go, the backups TTasks
// finds, and the person's changes. Only the page reaches these, as the person: an agent can neither
// change where backups go nor delete one. A path starts with `~` where it is under the person's
// home folder. Every backups folder holds a folder per space, `<backups folder>/<space ID>`.

/** A space on this computer, and the backups folder it has of its own, when it has one. */
export interface BackupsSpace {
  readonly id: string;
  /** The key of the backups folder its backups go to now (BackupsFolderRef). */
  readonly key: string;
  readonly name?: string;
  readonly folder?: string;
  /** When its newest backup known to pass a trial restore was made, while it is open. */
  readonly checked?: string;
  /** It is open on this computer, so a backup of it can be made now. */
  readonly open?: true;
}

/** A backups folder the list looks in. The page names it by `key`, never by its path. */
export interface BackupsFolderRef {
  readonly key: string;
  readonly path: string;
}

/** The folders, from the settings alone: nothing here reads the disk. */
export interface BackupsView {
  /** TTasks' own backups folder, beside its home: the default until the person chooses one. */
  readonly own: string;
  /** The default backups folder the person chose. */
  readonly chosen?: string;
  /** The key of the default backups folder: the chosen one, else TTasks' own. */
  readonly key: string;
  readonly spaces: readonly BackupsSpace[];
  /** The spaces this computer no longer lists whose name it still knows, for their backups. */
  readonly removed: readonly { readonly id: string; readonly name: string }[];
  /** TTasks' own folder, the chosen default and each space's own, once each. */
  readonly folders: readonly BackupsFolderRef[];
}

type BackupKindName = "daily" | "manual" | "pre-migrate" | "pre-claim";

/** A backup's state as its files show it, without a restore: `ok` is complete. */
type BackupStateName =
  "ok" | "missing_data" | "size_mismatch" | "invalid_sidecar" | "missing_sidecar";

export interface BackupRow {
  /** What the page sends to delete it: it binds the delete to the backup as it was listed. */
  readonly id: string;
  readonly name: string;
  /** Unknown when its sidecar does not read. */
  readonly kind?: BackupKindName;
  readonly created_at: string;
  readonly state: BackupStateName;
  /** The bytes of its files. */
  readonly size: number;
}

/** One space's backups in one backups folder, newest first. */
export interface BackupsOfSpace {
  readonly space: string;
  readonly backups: readonly BackupRow[];
  /** The bytes of the files attached to notes that these backups share. */
  readonly files_size: number;
}

/** One backups folder as it was read. */
export type BackupsRead =
  | {
      readonly key: string;
      readonly state: "read";
      readonly spaces: readonly BackupsOfSpace[];
      /** A space's folder in it could not be read: what it holds is not listed. */
      readonly incomplete?: true;
    }
  /** Not there: a drive that is not connected. */
  | { readonly key: string; readonly state: "away" }
  /** There, and it could not be read. */
  | { readonly key: string; readonly state: "unreadable" };

/** A folder changed: the folders now, and where the earlier backups stay. */
export interface BackupsChanged {
  readonly view: BackupsView;
  /** The backups made into the new folder to prove it, one per open space it concerns. */
  readonly proved: number;
  /** The folder the earlier backups stay in, and whether the list still looks there. */
  readonly earlier?: { readonly path: string; readonly listed: boolean };
  /** Attached files a proof could not find, which neither the space nor its backups hold, by name. */
  readonly missing?: readonly string[];
}

/** What a delete did: it removes what was listed and nothing else. */
export interface BackupsDeleted {
  readonly removed: number;
  /** The bytes really freed. */
  readonly freed: number;
  /**
   * Backups not removed whole: they changed or went away since they were listed, or a program
   * holds a file of theirs open.
   */
  readonly kept: readonly string[];
  /** The attached files went, every one, when the person deleted them with Delete all. */
  readonly files?: true;
}
