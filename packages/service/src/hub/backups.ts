// Where this computer's backups go, the backups TTasks finds, and deleting them: Settings > Backups.
//
// Every backups folder holds a folder per space, `<backups folder>/<space ID>`: TTasks' own folder
// beside its home, the default the person chose (machine.toml `[backups] folder`) and a space's own
// (space-settings.ts). A space is known by its ID; a folder only says where its backups are. The
// list looks in TTasks' own folder, the chosen default and each space's own folder, once each.
//
// A change of folder is proved before it is kept: a small file is written there and removed, then
// each open space it concerns makes a backup into the new folder, with its trial restore. Nothing
// moves: the earlier backups stay where they are. The change counts from the next
// backup, upgrade, claim or restore: each reads its folder once, when it starts.
//
// Only the person reaches these, through the page: an agent can neither change where backups go nor
// delete one. The page names a folder by its key and a backup by the ID its listing gave, never by a
// path of its own.
import { createHash, randomBytes } from "node:crypto";
import { closeSync, fsyncSync, realpathSync, unlinkSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { Worker } from "node:worker_threads";
import { PRODUCT_NAME } from "@ttasks/brand";
import { AppError } from "@ttasks/contracts";
import type {
  BackupsChanged,
  BackupsDeleted,
  BackupsFolderRef,
  BackupsOfSpace,
  BackupsRead,
  BackupsView,
} from "@ttasks/contracts/backups";
import {
  backupIdentity,
  FREE_DISK_SPACE,
  isId,
  listBackups,
  removeEmptyFolder,
  removeListedBackup,
  removeStore,
  type Id,
} from "@ttasks/storage";
import { commitEdit, prepareEditOf } from "../config/edit.ts";
import { storedForm } from "../ops/folders.ts";
import { createFile } from "./files.ts";
import type { Logger } from "./log.ts";
import {
  backupsFolderOf,
  isFolder,
  readSpaceSettings,
  readyBackupsFolder,
  recordBackupsFolder,
  type BackupRoots,
  type SpaceBackups,
} from "./space-settings.ts";
import type { SpaceView } from "./spaces.ts";

/** One backups folder as the reader found it (backups-read-entry.ts). */
export type FolderRead =
  | {
      readonly state: "read";
      readonly spaces: readonly BackupsOfSpace[];
      readonly incomplete?: true;
    }
  | { readonly state: "away" | "unreadable" };

export interface BackupsHost {
  /** TTasks' own backups folder (paths.ts Layout.backups). */
  readonly own: string;
  /** machine.toml's `[backups] folder` when the service started. */
  readonly chosen: string | undefined;
  readonly configDir: string;
  /** The state folder: each space's settings (space-settings.ts). */
  readonly state: string;
  /** TTasks' home: no backups folder is inside it. */
  readonly data: string;
  readonly platform: NodeJS.Platform;
  /** The person's home folder, for a folder typed with `~`. */
  readonly home: string | undefined;
  readonly log: Logger;
  /** A path as a person reads it: the home as `~`. */
  readonly shown: (path: string) => string;
  /** The spaces on this computer, forgotten ones too (spaces.ts named). */
  readonly spaces: () => readonly SpaceView[];
  readonly folderOf: (entry: number) => string;
  /** Makes a backup of the open space `entry` into `dir`, with its trial restore. */
  readonly backUp: (
    entry: number,
    dir: string,
  ) => Promise<{ readonly at: number; readonly missing: readonly string[] }>;
  /** When the open space's newest backup known to restore was made (spaces.ts lastGoodOf). */
  readonly lastGood: (entry: number) => number | undefined;
  /** The space's backups are proven by its backup at `at` (spaces.ts backedUp). */
  readonly proven: (entry: number, at: number, missing: readonly string[]) => void;
  /** Shows a folder in this computer's file manager. */
  readonly show?: (path: string) => Promise<string>;
  /** Reads one backups folder. Default: in a worker thread (backups-read-entry.ts). */
  readonly readFolder?: (key: string, path: string) => Promise<FolderRead>;
}

const ENTRY = new URL("./backups-read-entry.ts", import.meta.url);

/** How fully this computer serves a copy: open for changes, read only, or not. */
const served = (view: SpaceView): number =>
  view.state === "open" ? 2 : view.state === "read_only" ? 1 : 0;

function readInWorker(key: string, path: string): Promise<FolderRead> {
  return new Promise((done) => {
    const worker = new Worker(ENTRY, { workerData: { key, path } });
    let settled = false;
    const settle = (read: FolderRead): void => {
      if (settled) return;
      settled = true;
      done(read);
      void worker.terminate();
    };
    worker.once("message", (read: FolderRead) => {
      settle(read);
    });
    worker.once("error", () => {
      settle({ state: "unreadable" });
    });
    worker.once("exit", () => {
      settle({ state: "unreadable" });
    });
  });
}

const invalid = (path: string, message: string): AppError =>
  new AppError({
    code: "invalid_input",
    message: `${message}.`,
    data: { issues: [{ path, message }] },
  });

/** Why a folder was not taken, with the words the page and the log say it in. */
type Refusal =
  | "not_there"
  | "inside_home"
  | "inside_space"
  | "inside_backups"
  | "not_writable"
  | "full"
  | "proof_failed";

/** Why a proof backup failed, in a person's words: after the folder took a file, it is the space's. */
function proofCause(error: unknown): { readonly reason: Refusal; readonly why: string } {
  const { code, limit } = (error ?? {}) as { code?: unknown; limit?: unknown };
  if (limit === FREE_DISK_SPACE)
    return { reason: "full", why: "there is not enough free room on it" };
  if (
    code === "STORAGE_CORRUPT" ||
    code === "SPACE_MANIFEST_DAMAGED" ||
    code === "SPACE_INVALID" ||
    code === "SPACE_NEEDS_RECOVERY"
  ) {
    return { reason: "proof_failed", why: "the space's own files are damaged" };
  }
  return { reason: "proof_failed", why: "the backup did not read back whole" };
}

/** Why a folder did not take a small file. */
const writeCause = (error: unknown): { readonly reason: Refusal; readonly why: string } => {
  const code = (error as { code?: unknown } | undefined)?.code;
  return code === "ENOSPC" || code === "EDQUOT"
    ? { reason: "full", why: "there is no free room on it" }
    : { reason: "not_writable", why: "it cannot be written" };
};

/**
 * A folder as the file system names it, through any link, where it is there; else as written. Read
 * only where a change or a Delete all is about to touch that disk anyway: a drive that answers
 * slowly holds back only that request.
 */
function realOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** The most backups one delete names: a page's whole list. */
const MAX_DELETE = 10_000;

export class Backups {
  readonly #o: BackupsHost;
  #chosen: string | undefined;
  readonly #reads = new Map<string, Promise<FolderRead>>();
  readonly #fold: (path: string) => string;

  constructor(host: BackupsHost) {
    this.#o = host;
    this.#chosen = host.chosen;
    this.#fold =
      host.platform === "win32" || host.platform === "darwin"
        ? (path) => resolve(path).toLowerCase()
        : (path) => resolve(path);
  }

  roots(): BackupRoots {
    return { own: this.#o.own, chosen: this.#chosen };
  }

  /** The key the page names a backups folder by. */
  #key(path: string): string {
    return createHash("sha256").update(this.#fold(path), "utf8").digest("hex").slice(0, 16);
  }

  /** Compared as written: a chosen folder is stored as the file system names it (realOf). */
  #same(a: string, b: string): boolean {
    return this.#fold(a) === this.#fold(b);
  }

  #within(outer: string, inner: string): boolean {
    const o = this.#fold(outer);
    const i = this.#fold(inner);
    return i === o || i.startsWith(o.endsWith(sep) ? o : `${o}${sep}`);
  }

  /** The spaces on this computer, one per ID: the copy open for changes first, then one read only. */
  #spaces(): SpaceView[] {
    const byId = new Map<string, SpaceView>();
    for (const view of this.#o.spaces()) {
      if (view.forgotten === true) continue;
      const id = view.id ?? view.registered;
      if (id === undefined) continue;
      const known = byId.get(id);
      if (known === undefined || served(view) > served(known)) byId.set(id, view);
    }
    return [...byId.values()];
  }

  #backupsOf(id: Id<"sp">): SpaceBackups {
    return backupsFolderOf(readSpaceSettings(this.#o.state, id), this.roots(), id);
  }

  /** TTasks' own folder, the chosen default and each space's own folder, once each. */
  rootFolders(): string[] {
    return this.#folders();
  }

  #folders(): string[] {
    const folders: string[] = [];
    const add = (path: string | undefined): void => {
      if (path !== undefined && !folders.some((f) => this.#same(f, path))) folders.push(path);
    };
    add(this.#o.own);
    add(this.#chosen);
    for (const view of this.#spaces()) {
      const id = view.id ?? view.registered;
      if (id !== undefined) add(readSpaceSettings(this.#o.state, id).backupsFolder);
    }
    return folders;
  }

  view(): BackupsView {
    const { shown } = this.#o;
    const spaces = this.#spaces();
    return {
      own: shown(this.#o.own),
      ...(this.#chosen === undefined ? {} : { chosen: shown(this.#chosen) }),
      key: this.#key(this.#chosen ?? this.#o.own),
      spaces: spaces.map((view) => {
        const id = (view.id ?? view.registered) as Id<"sp">;
        const settings = readSpaceSettings(this.#o.state, id);
        const folder = settings.backupsFolder;
        const checked = this.#o.lastGood(view.entry);
        return {
          id,
          key: this.#key(backupsFolderOf(settings, this.roots(), id).root),
          ...(view.name === undefined ? {} : { name: view.name }),
          ...(folder === undefined ? {} : { folder: shown(folder) }),
          ...(checked === undefined ? {} : { checked: new Date(checked).toISOString() }),
          ...(view.state === "open" || view.state === "read_only" ? { open: true as const } : {}),
        };
      }),
      removed: this.#o.spaces().flatMap((view) => {
        const id = view.id ?? view.registered;
        return view.forgotten === true &&
          id !== undefined &&
          view.name !== undefined &&
          !spaces.some((s) => (s.id ?? s.registered) === id)
          ? [{ id, name: view.name }]
          : [];
      }),
      folders: this.#folders().map((path): BackupsFolderRef => ({
        key: this.#key(path),
        path: shown(path),
      })),
    };
  }

  #folderOfKey(key: unknown): string {
    const path =
      typeof key === "string" ? this.#folders().find((f) => this.#key(f) === key) : undefined;
    if (path === undefined) throw invalid("key", "Expected a backups folder the list shows");
    return path;
  }

  /** One backups folder's backups. A read that still runs is shared, however long it takes. */
  async read(input: Record<string, unknown>): Promise<BackupsRead> {
    const key = input["key"];
    const path = this.#folderOfKey(key);
    const k = key as string;
    let reading = this.#reads.get(path);
    if (reading === undefined) {
      reading = (this.#o.readFolder ?? readInWorker)(k, path).finally(() => {
        this.#reads.delete(path);
      });
      this.#reads.set(path, reading);
    }
    return { key: k, ...(await reading) };
  }

  /**
   * The folders a space's backups can be in, its folder now first, each with whether it is there:
   * what `restore latest` and `space backups` look in.
   */
  foldersOf(id: Id<"sp">): { readonly dir: string; readonly present: boolean }[] {
    const now = this.#backupsOf(id);
    const others = this.#folders().filter((root) => !this.#same(root, now.root));
    return [now.root, ...others].map((root) => ({
      dir: join(root, id),
      present: root === this.#o.own || isFolder(root),
    }));
  }

  /** The current folder of each space on this computer, by ID. */
  #currentDirs(): Map<string, string> {
    const dirs = new Map<string, string>();
    for (const view of this.#spaces()) {
      const id = (view.id ?? view.registered) as Id<"sp">;
      dirs.set(id, this.#backupsOf(id).dir);
    }
    return dirs;
  }

  /**
   * Changes the default backups folder (no `space`) or a space's own (`space`), or with `folder`
   * null goes back: the default to TTasks' own, a space to the default. Proved first (see the
   * header); a refused change leaves the setting as it was and says what it left.
   */
  async change(input: Record<string, unknown>): Promise<BackupsChanged> {
    const spaceRef = input["space"];
    const spaces = this.#spaces();
    let space: SpaceView | undefined;
    if (spaceRef !== undefined) {
      space = spaces.find((v) => (v.id ?? v.registered) === spaceRef);
      if (space === undefined) throw invalid("space", "Expected a space on this computer");
    }
    const given = input["folder"];
    let folder: string | undefined;
    if (given !== null) {
      if (typeof given !== "string" || given.length > 4096)
        throw invalid("folder", "Expected a folder");
      const home = this.#o.home ?? this.#o.data;
      const form = storedForm(given.trim(), home, this.#o.platform);
      if (typeof form === "string") throw invalid("folder", "Expected a full path to a folder");
      // Stored as the file system names it, so two names of one folder never stand in the settings.
      folder = isFolder(form.absolute) ? realOf(form.absolute) : form.absolute;
    }
    // The folder that is the default anyway is no choice of its own.
    const fallback = space === undefined ? this.#o.own : (this.#chosen ?? this.#o.own);
    if (folder !== undefined && this.#same(folder, realOf(fallback))) folder = undefined;

    const concerned = (
      space === undefined
        ? spaces.filter((v) => {
            const id = (v.id ?? v.registered) as Id<"sp">;
            return readSpaceSettings(this.#o.state, id).backupsFolder === undefined;
          })
        : [space]
    ).map((view) => ({ view, id: (view.id ?? view.registered) as Id<"sp"> }));
    const setting =
      space === undefined
        ? this.#chosen
        : readSpaceSettings(this.#o.state, concerned[0]?.id as Id<"sp">).backupsFolder;
    const before =
      space === undefined
        ? (this.#chosen ?? this.#o.own)
        : this.#backupsOf(concerned[0]?.id as Id<"sp">).root;
    const after = folder ?? fallback;
    if (this.#same(before, after)) {
      // The folder in use stays, and needs no proof; a setting that now names it anyway goes.
      if ((setting === undefined) !== (folder === undefined))
        this.#record(space, concerned, folder);
      return { view: this.view(), proved: 0 };
    }

    const root = after;
    const own = this.#same(root, this.#o.own);
    if (!own) this.#refuseWhere(root);
    const proofs = await this.#prove(root, own, concerned);

    try {
      this.#record(space, concerned, folder);
    } catch (error) {
      if (proofs.length === 0) throw error;
      const made =
        proofs.length === 1
          ? "The backup made there to check it stays"
          : `The ${String(proofs.length)} backups made there to check it stay`;
      throw new AppError({
        code: "invalid_input",
        message: `${space === undefined ? "machine.toml" : "The space's settings"} could not be changed, so backups go where they went. ${made} in ${this.#o.shown(root)}.`,
        hint: "Run ttasks doctor.",
        data: { reason: "not_recorded", folder: this.#o.shown(root), proved: proofs.length },
      });
    }
    for (const proof of proofs) proof.done();
    this.#o.log.log("backups.folder_set", {
      of: space === undefined ? "default" : "space",
      chosen: folder !== undefined,
      proved: proofs.length,
    });
    const listed = this.#folders().some((f) => this.#same(f, before));
    const missing = [...new Set(proofs.flatMap((p) => p.missing))];
    return {
      view: this.view(),
      proved: proofs.length,
      earlier: { path: this.#o.shown(before), listed },
      ...(missing.length === 0 ? {} : { missing }),
    };
  }

  /** Refuses a folder that is not there, or that stands where backups must not. */
  #refuseWhere(root: string): void {
    const shown = this.#o.shown(root);
    if (!isFolder(root)) this.#refused("not_there", `${shown} is not there`, root);
    const data = realOf(this.#o.data);
    if (this.#within(data, root) || this.#within(root, data)) {
      this.#refused(
        "inside_home",
        `${shown} holds ${PRODUCT_NAME}'s own folder or is inside it`,
        root,
      );
    }
    for (const view of this.#o.spaces()) {
      const folder = realOf(this.#o.folderOf(view.entry));
      if (this.#within(folder, root) || this.#within(root, folder)) {
        this.#refused("inside_space", `${shown} holds a space's folder or is inside one`, root);
      }
    }
    for (const other of this.#folders().map(realOf)) {
      if (!this.#within(other, root) || this.#same(other, root)) continue;
      const [first] = this.#fold(root).slice(this.#fold(other).length).split(sep).filter(Boolean);
      if (isId(first, "sp")) {
        this.#refused("inside_backups", `${shown} is inside a space's backups`, root);
      }
    }
  }

  #refused(reason: Refusal, message: string, root: string, proved = 0): never {
    throw new AppError({
      code: "invalid_input",
      message: `${message}, so backups go where they went.`,
      data: { reason, folder: this.#o.shown(root), proved },
    });
  }

  /**
   * A backup of each open space `concerned` into `root`, or, when none is open, a small file
   * written there and removed. Each proof's `done` tells the space its backup proved it, once the
   * change is written. Throws the refusal when one fails: the backups made before it stay.
   */
  async #prove(
    root: string,
    own: boolean,
    concerned: readonly { readonly view: SpaceView; readonly id: Id<"sp"> }[],
  ): Promise<{ readonly done: () => void; readonly missing: readonly string[] }[]> {
    const open = concerned.filter(
      ({ view }) => view.state === "open" || view.state === "read_only",
    );
    const shown = this.#o.shown(root);
    if (!own) this.#probe(root);
    const proofs: { readonly done: () => void; readonly missing: readonly string[] }[] = [];
    const after = () =>
      proofs.length === 0
        ? ""
        : proofs.length === 1
          ? ". The backup made there before it stays"
          : `. The ${String(proofs.length)} backups made there before it stay`;
    for (const { view, id } of open) {
      const dir = readyBackupsFolder({ root, dir: join(root, id), own });
      if (dir === undefined) {
        this.#refused("not_writable", `${shown} cannot be written${after()}`, root, proofs.length);
      }
      const there = new Set(listBackups(dir).backups.map((b) => b.name));
      try {
        const { at, missing } = await this.#o.backUp(view.entry, dir);
        proofs.push({
          done: () => {
            this.#o.proven(view.entry, at, missing);
          },
          missing,
        });
      } catch (error) {
        const { reason, why } = proofCause(error);
        const name = view.name === undefined ? "" : ` of ${view.name}`;
        // Written, and then its trial restore failed, whatever the cause: it is kept where it went.
        const stayed = listBackups(dir).backups.some((b) => !there.has(b.name));
        this.#refused(
          reason,
          stayed
            ? `A backup${name} into ${shown} failed after it was written: ${why}. It stays there${after()}`
            : `A backup${name} into ${shown} failed: ${why}${after()}`,
          root,
          proofs.length,
        );
      }
    }
    return proofs;
  }

  /** Writes a small file into `root` and removes it: the folder takes files, and has room. */
  #probe(root: string): void {
    const path = join(root, `.ttasks-check-${randomBytes(8).toString("hex")}`);
    try {
      const fd = createFile(path, 0o600);
      try {
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      unlinkSync(path);
    } catch (error) {
      const { reason, why } = writeCause(error);
      this.#refused(reason, `${this.#o.shown(root)} takes no backups: ${why}`, root);
    }
  }

  /** Writes the default's setting (no `space`) or the space's own. */
  #record(
    space: SpaceView | undefined,
    concerned: readonly { readonly id: Id<"sp"> }[],
    folder: string | undefined,
  ): void {
    if (space === undefined) this.#setDefault(folder);
    else recordBackupsFolder(this.#o.state, concerned[0]?.id as Id<"sp">, folder);
  }

  #setDefault(folder: string | undefined): void {
    const prepared = prepareEditOf(this.#o.configDir, () =>
      folder === undefined
        ? [{ op: "unset", table: ["backups"], key: "folder" }]
        : [{ op: "set", table: ["backups"], key: "folder", value: folder }],
    );
    if (!prepared.ok || !commitEdit(prepared.edit).ok) {
      throw new AppError({
        code: "invalid_input",
        message: "machine.toml could not be changed, so backups go where they went.",
        hint: "Run ttasks doctor.",
      });
    }
    this.#chosen = folder;
  }

  /**
   * Deletes the backups `backups` names, each only while it is still the one listed. With `files`
   * (`<folder key>/<space ID>`), the backups are all of one space in one folder that is not the
   * space's own now (a removed space's, or one it left): its attached files and its folder go too,
   * also when no backup is left there.
   */
  async remove(input: Record<string, unknown>): Promise<BackupsDeleted> {
    const ids = input["backups"];
    const filesOf = input["files"];
    let files: string | undefined;
    if (filesOf !== undefined) {
      const [key, space, ...more] = typeof filesOf === "string" ? filesOf.split("/") : [];
      const root = this.#folders().find((f) => this.#key(f) === key);
      if (root === undefined || !isId(space, "sp") || more.length > 0) {
        throw invalid("files", "Expected a folder the list shows");
      }
      files = join(root, space);
      // A drive that went away lists as empty: nothing is claimed of a folder that is not there.
      if (!isFolder(files)) {
        throw new AppError({
          code: "invalid_input",
          message: `${this.#o.shown(files)} is not there, so nothing was deleted.`,
          data: { reason: "not_there" },
        });
      }
    }
    if (
      !Array.isArray(ids) ||
      (ids.length === 0 && files === undefined) ||
      ids.length > MAX_DELETE
    ) {
      throw invalid("backups", "Expected the backups to delete");
    }
    const wanted = new Map<string, { dir: string; names: Map<string, string> }>();
    if (files !== undefined) wanted.set(files, { dir: files, names: new Map() });
    const kept: string[] = [];
    for (const id of ids as unknown[]) {
      const parts = typeof id === "string" ? id.split("/") : [];
      const [key, space, name, identity] = parts;
      if (
        parts.length !== 4 ||
        !isId(space, "sp") ||
        name === undefined ||
        identity === undefined
      ) {
        throw invalid("backups", "Expected backups the list shows");
      }
      const root = this.#folders().find((f) => this.#key(f) === key);
      if (root === undefined) {
        kept.push(name);
        continue;
      }
      const dir = join(root, space);
      const group = wanted.get(dir) ?? { dir, names: new Map<string, string>() };
      group.names.set(name, identity);
      wanted.set(dir, group);
    }
    if (files !== undefined) {
      const current = [...this.#currentDirs().values()];
      // By the real path: a link to a folder in use is that folder.
      const real = realOf(files);
      if (wanted.size > 1 || current.some((dir) => this.#same(realOf(dir), real))) {
        throw invalid(
          "files",
          "Attached files go only with all of a space's backups in a folder it left",
        );
      }
    }
    let removed = 0;
    let freed = 0;
    let filesGone = false;
    for (const { dir, names } of wanted.values()) {
      const listing = listBackups(dir);
      for (const [name, identity] of names) {
        const listed = listing.backups.find((b) => b.name === name);
        const gone =
          listed === undefined || backupIdentity(listed) !== identity
            ? undefined
            : await removeListedBackup(listed);
        if (gone !== undefined) freed += gone.freed;
        // A backup whose data a program holds open stays, listed as incomplete.
        if (gone?.whole === true) removed += 1;
        else kept.push(name);
      }
      if (files !== undefined) {
        const after = listBackups(dir);
        if (after.backups.length === 0 && after.leftovers.length === 0) {
          const store = removeStore(dir);
          freed += store.freed;
          filesGone = store.whole;
          if (store.whole) removeEmptyFolder(dir);
        }
      }
    }
    this.#o.log.log("backups.deleted", { removed, kept: kept.length, files: filesGone });
    return { removed, freed, kept, ...(filesGone ? { files: true as const } : {}) };
  }

  /** Shows a backups folder the list shows in this computer's file manager. */
  async show(input: Record<string, unknown>): Promise<string> {
    const path = this.#folderOfKey(input["key"]);
    const show = this.#o.show;
    if (show === undefined || !isFolder(path)) {
      throw new AppError({
        code: "invalid_input",
        message: `${this.#o.shown(path)} is not there.`,
        data: { reason: "not_there" },
      });
    }
    return show(path);
  }
}
