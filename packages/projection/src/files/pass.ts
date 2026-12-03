// The readable files of a tree space, kept equal to a fresh render of its latest snapshot.
//
// A pass reads one snapshot, renders every file, and compares each file's hash with the record.
// Only a path whose bytes differ, or whose file went missing or was found edited, is written; only
// a recorded path the snapshot no longer renders is removed; then folders left empty go. The
// README, which says which commit the files show, is placed last and only when every other file
// was, so it never claims more than is there. A path that could not be written (held by another
// program) keeps its record and is tried at the next pass, which the loop runs soon without
// waiting for a commit.
//
// **A kill.** Before a pass acts, the record gains each new hash as pending; after, it keeps what
// was placed. The next start looks at what reached the disk before it drops either hash: a path
// that holds the pending bytes has them placed, one that holds the old bytes keeps those, one that
// holds neither is a person's. Only then does it read a snapshot, so nothing of its own is rescued
// and nothing of a person's is taken for its own.
//
// **A person's files.** A file a person adds at a path the record does not know stays. A file of
// ours that a person changed is rescued when a pass must replace it, and left where it is when its
// path is no longer used. Edits are found at the start, before a file is replaced, and by a full
// check (`rebuild`); a file that went missing is found by its folder's listing before every pass
// and whenever the loop sweeps. A machine that took the space over has no record of it: there a
// file that holds what the space's former owner would show now is taken as ours at the start.
//
// **A project's folder** that a pass finds in another place than the record holds (a refresh of
// the names, a move) is moved there whole before anything is written, so a person's own files in
// it go along. The move is recorded before the rename, so a stop between the two is finished at
// the next start. A rename that fails stops the pass before it writes: the next pass tries again.
// Where something already stands at the new place, the project keeps its folder and nothing of
// it is written there; the pass says what is in the way, and moves it once the way is free.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formerOwner, type Connection } from "@ttasks/storage";
import { sha256, type Hook } from "../tree.ts";
import { Disk, foldersOf, newStem, newTag, Rescue, type Owned } from "./disk.ts";
import { layoutOf, type Layout } from "./layout.ts";
import { allowedOf, FilesRecord } from "./record.ts";
import { readmeText, renderTree } from "./render.ts";
import { readSnapshot } from "./snapshot.ts";

const README = "README.md";

export interface FilesOptions {
  /** A connection of the tree space; the projector only reads through it. */
  readonly conn: Connection;
  /** This machine: its folders are the ones shown. */
  readonly machine: string;
  /** The tree's root: the space's `view/`. */
  readonly dir: string;
  /** The space's folder: what a person changed is rescued to its `rescued/`. */
  readonly spaceFolder: string;
  /** The record's file, in the product's machine state. */
  readonly record: string;
  readonly timeZone?: string;
  readonly now?: () => number;
  readonly platform?: NodeJS.Platform;
  /** Tests only: runs before every act on disk; throwing is a kill. */
  readonly at?: Hook;
}

/** What a start found. Counts only. */
export interface StartReport {
  /** Paths whose pending bytes were found placed after a kill. */
  readonly recovered: number;
  /** Temporary files a kill left, removed. */
  readonly temps: number;
  /** Files of the record found changed or missing. */
  readonly suspect: number;
  /** With no record: files that hold what the space's former owner would show, taken as ours. */
  readonly adopted: number;
}

/** What one pass did. Counts and a code only, and the folder in a project's way. */
export interface PassReport {
  /** The snapshot's commit. */
  readonly seq: number;
  readonly written: number;
  readonly removed: number;
  /** Entries a person changed, moved aside. */
  readonly rescued: number;
  /** Relative to the space's folder, when something was rescued. */
  readonly rescueFolder?: string;
  /** Paths that could not be written or removed: the next pass tries them again. */
  readonly failed: number;
  readonly code?: string;
  /** The README now says the files show `seq`. */
  readonly stamped: boolean;
  /**
   * What stands where a project's folder must go, relative to the tree's root: for the person who
   * asked for a refresh, never for the log.
   */
  readonly inTheWay?: string;
}

const depth = (folder: string): number => folder.split("/").length;

/** A project that cannot be at its place yet. */
interface Waiting {
  /** Where the record holds its folder; none for a project not written yet. */
  readonly from?: string;
  readonly to: string;
  /** Something not a project's is at its place; another project's folder is; its parent waits. */
  readonly why: "taken" | "held" | "parent";
}

const same = (a: Owned | undefined, b: Owned | undefined): boolean =>
  a !== undefined && b !== undefined && a.sha256 === b.sha256 && a.size === b.size;

const codeOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z_0-9]{2,40}$/.test(code) ? code : "EIO";
};

export class FilesProjector {
  readonly #options: FilesOptions;
  readonly #disk: Disk;
  #record = new FilesRecord();
  /** Paths whose file on disk is not what the record says: written at the next pass. */
  readonly #suspect = new Set<string>();

  constructor(options: FilesOptions) {
    this.#options = options;
    this.#disk = new Disk({
      dir: options.dir,
      spaceFolder: options.spaceFolder,
      ...(options.platform === undefined ? {} : { platform: options.platform }),
      ...(options.at === undefined ? {} : { at: options.at }),
    });
  }

  #save(): void {
    this.#options.at?.("record", "");
    this.#record.save(this.#options.record);
  }

  /** How many files the record holds as placed or meant to be. */
  get size(): number {
    return this.#record.files.size;
  }

  /** The space's latest commit, the one a pass would show. */
  seq(): number {
    return Number(
      this.#options.conn.prepare("SELECT last_seq FROM space").get()?.["last_seq"] ?? 0,
    );
  }

  /**
   * Before the first pass: what a kill left is settled from the disk, temporary files go, and
   * every recorded file is checked.
   */
  start(): StartReport {
    this.#record = FilesRecord.load(this.#options.record);
    const adopted = this.#record.files.size === 0 ? this.#adopt() : 0;
    this.#settleMove();
    let recovered = 0;
    let changed = false;
    for (const [path, entry] of this.#record.files) {
      if (entry.pending === undefined) continue;
      const found = this.#disk.look(path);
      // Held by another program: both hashes stay ours until it can be read.
      if (found.kind === "busy") continue;
      const bytes = found.kind === "file" ? { sha256: found.sha256, size: found.size } : undefined;
      if (same(bytes, entry.pending)) {
        entry.placed = entry.pending;
        recovered += 1;
      }
      delete entry.pending;
      if (entry.placed === undefined) this.#record.files.delete(path);
      changed = true;
    }
    if (changed) this.#save();
    const temps = this.#disk.cleanTemps();
    return { recovered, temps, suspect: this.check(), adopted };
  }

  /**
   * A space this machine has no record of, taken over from another machine: each file that holds
   * what that machine would show now, its folders included, is recorded as ours. Only a file that
   * holds something else can be a person's edit, so only that one is rescued when it is replaced.
   */
  #adopt(): number {
    const { conn, timeZone } = this.#options;
    const former = formerOwner(
      conn.prepare("SELECT lineage, authority_incarnation FROM space").get(),
    );
    if (former === undefined) return 0;
    const files = renderTree(
      readSnapshot(conn, former),
      timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    // The README says which commit the files show, and the space has moved on since.
    const readme = this.#shownReadme();
    if (readme === undefined) files.delete(README);
    else files.set(README, readme);
    let adopted = 0;
    for (const [path, content] of files) {
      const own = { sha256: sha256(content), size: Buffer.byteLength(content) };
      const found = this.#disk.look(path);
      if (found.kind === "file" && found.links === 1 && same(found, own)) {
        this.#record.files.set(path, { placed: own });
        adopted += 1;
      }
    }
    if (adopted > 0) this.#save();
    return adopted;
  }

  /** The README as a pass would have written it for the commit the one on disk names. */
  #shownReadme(): string | undefined {
    let text: string;
    try {
      text = readFileSync(join(this.#options.dir, README), "utf8");
    } catch {
      return undefined;
    }
    const shown = /^As of commit (\d+), (\S+)\.$/mu.exec(text);
    const at = Date.parse(shown?.[2] ?? "");
    return shown === null || Number.isNaN(at) ? undefined : readmeText(Number(shown[1]), at);
  }

  /**
   * Every recorded file read: one changed, missing or held by another program is written at the
   * next pass, which tries a held one again until it can tell what the file holds.
   */
  check(): number {
    for (const [path, entry] of this.#record.files) {
      const found = this.#disk.look(path);
      const ok =
        found.kind === "file" &&
        found.links === 1 &&
        allowedOf(entry).some((own) => own.sha256 === found.sha256 && own.size === found.size);
      if (!ok) this.#suspect.add(path);
    }
    return this.#suspect.size;
  }

  /** Recorded files not in their folder's listing. They are written at the next pass. */
  missing(): number {
    const gone = this.#disk.absent(this.#record.files.keys());
    for (const path of gone) this.#suspect.add(path);
    return gone.length;
  }

  /** The record's paths at or below folder `from`, and its projects' folders, now below `to`. */
  #moved(from: string, to: string): void {
    const at = (path: string): string | undefined =>
      path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : undefined;
    for (const [path, entry] of [...this.#record.files]) {
      const next = at(path);
      if (next === undefined) continue;
      this.#record.files.delete(path);
      this.#record.files.set(next, entry);
    }
    for (const path of [...this.#suspect]) {
      const next = at(path);
      if (next === undefined) continue;
      this.#suspect.delete(path);
      this.#suspect.add(next);
    }
    for (const [id, folder] of this.#record.folders) {
      this.#record.folders.set(id, at(folder) ?? folder);
    }
  }

  /**
   * The folder move a stop interrupted: done when its folder is at `to` and no longer at `from`,
   * else not begun. Either way the record says where the folders are, and forgets the move.
   */
  #settleMove(): void {
    const move = this.#record.moving;
    if (move === undefined) return;
    if (!this.#disk.isFolder(move.from) && this.#disk.isFolder(move.to)) {
      this.#moved(move.from, move.to);
    }
    this.#record.moving = undefined;
    this.#save();
  }

  /**
   * Each project's folder brought to its place in `layout`, parents first: a project is settled
   * when the record holds it at its place. One settles when its parent has, and its place is
   * free: held by no other project in the record, and on disk nothing there (a new project, or one
   * whose folder is gone, is written anew; another's folder is moved there). A project that cannot
   * settle waits where the record holds it, with everything below it, and nothing of it is written
   * at its place; it settles in a later round of the same pass when a move frees its place. One
   * folder holds one project, and a folder moves at most once a pass. A rename that fails returns
   * what it threw, the move recorded as begun.
   */
  #moveFolders(layout: Layout): { readonly waiting: Waiting[] } | { readonly error: unknown } {
    this.#settleMove();
    const folders = this.#record.folders;
    const wanted = new Map<string, { readonly to: string; readonly parent: string | null }>();
    for (const [id, node] of layout.nodes) {
      const place = layout.places.get(id);
      if (node.kind === "project" && place !== undefined) {
        const parent = node.parent !== null && layout.nodes.get(node.parent)?.kind === "project";
        wanted.set(id, { to: place.folder, parent: parent ? node.parent : null });
      }
    }
    let changed = false;
    for (const id of [...folders.keys()]) {
      if (wanted.has(id)) continue;
      folders.delete(id);
      changed = true;
    }
    const order = [...wanted].sort(
      ([, a], [, b]) => depth(a.to) - depth(b.to) || (a.to < b.to ? -1 : 1),
    );
    const settled = new Set<string>();
    const why = new Map<string, Waiting["why"]>();
    for (let progress = true; progress;) {
      progress = false;
      for (const [id, { to, parent }] of order) {
        if (settled.has(id)) continue;
        const from = folders.get(id);
        if (parent !== null && !settled.has(parent)) {
          why.set(id, "parent");
          continue;
        }
        if (from !== to) {
          if ([...folders].some(([other, at]) => other !== id && at === to)) {
            why.set(id, "held");
            continue;
          }
          const can = from === undefined ? "gone" : this.#disk.canMove(from, to);
          if (can === "taken") {
            why.set(id, "taken");
            continue;
          }
          if (can === "yes" && from !== undefined) {
            this.#record.moving = { from, to };
            this.#save();
            try {
              this.#disk.moveFolder(from, to);
            } catch (error) {
              return { error };
            }
            this.#settleMove();
          } else {
            folders.set(id, to);
            changed = true;
          }
        }
        settled.add(id);
        why.delete(id);
        progress = true;
      }
    }
    if (changed) this.#save();
    const waiting: Waiting[] = [];
    for (const [id, { to }] of order) {
      const reason = why.get(id);
      if (reason === undefined) continue;
      const from = folders.get(id);
      waiting.push({ to, why: reason, ...(from === undefined ? {} : { from }) });
    }
    return { waiting };
  }

  /** One pass, from the snapshot as it is now. */
  pass(): PassReport {
    const { conn, machine, timeZone } = this.#options;
    const snapshot = readSnapshot(conn, machine);
    const files = renderTree(
      snapshot,
      timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    this.#disk.root();
    const moved = this.#moveFolders(layoutOf(snapshot));
    if ("error" in moved) {
      return {
        seq: snapshot.seq,
        written: 0,
        removed: 0,
        rescued: 0,
        failed: 1,
        code: codeOf(moved.error),
        stamped: false,
      };
    }
    const { waiting } = moved;
    this.missing();

    // A project that waits keeps its folder as it is, and nothing of it goes to its place.
    const held = (path: string, side: "from" | "to"): boolean =>
      waiting.some((w) => {
        const folder = w[side];
        return folder !== undefined && path.startsWith(`${folder}/`);
      });
    const wanted = new Map<string, { content: string; own: Owned }>();
    for (const [path, content] of files) {
      if (held(path, "to")) continue;
      wanted.set(path, {
        content,
        own: { sha256: sha256(content), size: Buffer.byteLength(content) },
      });
    }
    const due = (path: string): boolean => {
      const entry = this.#record.files.get(path);
      const own = wanted.get(path)?.own;
      return this.#suspect.has(path) || entry?.pending !== undefined || !same(entry?.placed, own);
    };
    const writes = [...wanted.keys()].filter((path) => path !== README && due(path)).sort();
    const retired = [...this.#record.files.keys()]
      .filter((path) => !wanted.has(path) && !held(path, "from"))
      .sort();

    let written = 0;
    let removed = 0;
    let failed = waiting.length === 0 ? 0 : 1;
    let code: string | undefined = waiting.length === 0 ? undefined : "EEXIST";
    const fail = (error: unknown): void => {
      failed += 1;
      code ??= codeOf(error);
    };
    const rescue = new Rescue(
      this.#options.spaceFolder,
      newStem((this.#options.now ?? Date.now)()),
    );
    const tag = newTag();
    const place = (path: string): boolean => {
      const want = wanted.get(path);
      if (want === undefined) return false;
      const entry = this.#record.files.get(path) ?? {};
      try {
        if (this.#disk.place(path, want.content, allowedOf(entry), rescue, tag) === "written") {
          written += 1;
        }
        this.#record.files.set(path, { placed: want.own });
        this.#suspect.delete(path);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    };

    if (writes.length > 0) {
      for (const path of writes) {
        const entry = this.#record.files.get(path) ?? {};
        const own = wanted.get(path)?.own;
        if (own !== undefined && !same(entry.placed, own)) entry.pending = own;
        this.#record.files.set(path, entry);
      }
      this.#save();
    }
    for (const path of writes) place(path);

    const emptied: string[] = [];
    for (const path of retired) {
      try {
        const done = this.#disk.remove(path, allowedOf(this.#record.files.get(path)));
        if (done === "removed") removed += 1;
        this.#record.files.delete(path);
        this.#suspect.delete(path);
        emptied.push(...foldersOf(path));
      } catch (error) {
        fail(error);
      }
    }
    const needed = new Set([...wanted.keys()].flatMap((path) => foldersOf(path)));
    this.#disk.prune(emptied.filter((folder) => !needed.has(folder)));

    const inTheWay = waiting.find((w) => w.why === "taken");
    let stamped = false;
    let readme = false;
    if (failed === 0) {
      readme = due(README);
      if (readme) {
        const own = wanted.get(README)?.own;
        const entry = this.#record.files.get(README) ?? {};
        if (own !== undefined) entry.pending = own;
        this.#record.files.set(README, entry);
        this.#save();
        stamped = place(README);
      } else {
        stamped = true;
      }
    }
    if (writes.length > 0 || retired.length > 0 || failed > 0 || readme) this.#save();
    return {
      seq: snapshot.seq,
      written,
      removed,
      rescued: rescue.count,
      ...(rescue.folder === undefined ? {} : { rescueFolder: rescue.folder }),
      failed,
      ...(code === undefined ? {} : { code }),
      ...(inTheWay === undefined ? {} : { inTheWay: inTheWay.to }),
      stamped,
    };
  }
}
