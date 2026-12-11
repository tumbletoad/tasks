// The space verbs' storage work that needs a SQLite connection of its own and no writer of a live
// space: create a space folder, take a manual backup, export a bundle,
// restore a backup or a bundle into a new folder. Each job runs in a worker thread of its own
// (space-admin-entry.ts), as the maintenance worker does: the main thread holds no SQLite
// connection. Content-free replies: an error crosses as its code only, never a message
// that could name a path.
import { Worker } from "node:worker_threads";
import type { BackupHistory, Id } from "@ttasks/storage";

export type AdminJob =
  | {
      readonly kind: "create";
      readonly folder: string;
      readonly name: string;
      readonly refPrefix?: string;
      readonly takenPrefixes: readonly string[];
      readonly machineId: Id<"m">;
      /** The label of the space's human, `user`. */
      readonly ownerLabel: string;
    }
  | {
      readonly kind: "backup";
      readonly folder: string;
      readonly backupDir: string;
      /**
       * The space's database is damaged: a copy that fails its check is made again from its tables,
       * whole or with every row that still reads (storage's rebuild).
       */
      readonly rebuild?: "whole" | "readable";
    }
  | {
      readonly kind: "export";
      readonly folder: string;
      readonly mode: "backup" | "fork";
      readonly withJsonl: boolean;
      /** Folders no file of the bundle may come from: the secrets folder. */
      readonly secretFolders: readonly string[];
    }
  | {
      readonly kind: "restore";
      readonly backupFile: string;
      readonly target: string;
      /** The space the backup must be of, when the person named it. */
      readonly spaceId?: Id<"sp">;
    }
  | {
      /** The newest backup of the space that verifies, into a new folder. */
      readonly kind: "restore-latest";
      readonly backupDir: string;
      readonly spaceId: Id<"sp">;
      readonly target: string;
      /** The incarnation of the copy this machine serves, when known: its history is taken first. */
      readonly incarnation?: Id<"ai">;
    }
  /** The rows that can still be read, into `exchange/rescued/`. */
  | {
      readonly kind: "rescue";
      readonly folder: string;
      /** The space the folder is registered as: another space's rows are refused. */
      readonly spaceId?: Id<"sp">;
      /** This service has the space open: it is read beside its writer (rescue.ts). */
      readonly served: boolean;
    };

interface AdminBackup {
  readonly name: string;
  readonly kind: string;
  readonly created_at: string;
  readonly epoch: number;
  readonly seq: number;
  readonly size: number;
  readonly compressed_size: number;
}

/**
 * One history of a space's backups (storage's backupHistories) as a person tells it apart: when it
 * was last written to and how far it goes, by its newest backup. Its incarnation is for programs.
 */
export interface AdminHistory {
  readonly incarnation: string;
  readonly last_written_at: string;
  readonly newest: string;
  readonly seq: number;
  readonly backups: number;
}

/** A history as AdminHistory. */
export const historyView = (history: BackupHistory): AdminHistory => ({
  incarnation: history.incarnation,
  last_written_at: new Date(history.lastWrittenAt).toISOString(),
  newest: history.backups[0]?.name ?? "",
  seq: history.backups[0]?.seq ?? 0,
  backups: history.backups.length,
});

/** A published export bundle, as the CLI shows it. */
interface AdminExport {
  readonly name: string;
  readonly file: string;
  readonly mode: string;
  readonly epoch: number;
  readonly seq: number;
  readonly size: number;
  readonly sha256: string;
  /**
   * The secret-shaped strings the bundle holds: each kind and place (`<table>.<column>` or `an
   * attachment`) once. Words only, never text.
   */
  readonly secrets: readonly { readonly kind: string; readonly place: string }[];
  /** The files the bundle leaves out because the space lost them, by name. */
  readonly missing?: readonly string[];
}

export type AdminResult =
  | { readonly kind: "create"; readonly spaceId: Id<"sp">; readonly refPrefix: string }
  | {
      readonly kind: "backup";
      readonly backup: AdminBackup;
      /** The backup found the space's search index damaged (BackupRecord.searchIndexRemade). */
      readonly searchIndexDamaged?: true;
      /** Made again from the damaged space's tables (BackupRecord.rebuilt). */
      readonly rebuilt?: true;
      /** "readable": the tables that lost rows (BackupRecord.short). */
      readonly short?: readonly string[];
      /** The files neither the space nor its backups hold, by name. */
      readonly missing?: readonly string[];
    }
  | { readonly kind: "export"; readonly export: AdminExport }
  | {
      readonly kind: "restore";
      readonly spaceId: Id<"sp">;
      /** Restore latest's: the backup, its history, and the space's other histories. */
      readonly backup?: string;
      readonly history?: AdminHistory & { readonly this_copy: boolean };
      readonly others?: readonly AdminHistory[];
      /** The files restored without their bytes, which neither copy held, by name. */
      readonly missing?: readonly string[];
    }
  | {
      readonly kind: "rescue";
      readonly file: string;
      readonly tables: number;
      readonly rows: number;
      /** Tables that could not be read to their end: names from the schema, never content. */
      readonly failed: readonly string[];
      /** Whether the database said it holds the space the rescue was for (rescue.ts). */
      readonly identity: "confirmed" | "unconfirmed";
      /** The folder beside the rows that holds the files they name, when any was copied. */
      readonly files?: string;
      /** The files the rescued rows name that could not be copied, by name. */
      readonly missing?: readonly string[];
    };

export type AdminReply =
  | { readonly ok: true; readonly result: AdminResult }
  | {
      readonly ok: false;
      readonly code?: string;
      readonly backup?: string;
      readonly limit?: string;
      readonly causeCode?: string;
    };

/** A job that failed: its storage code, which maps to an error body. */
export class AdminFailed extends Error {
  override readonly name = "AdminFailed";
  readonly code: string | undefined;
  /** The backup's file name, for BACKUP_NOT_BROUGHT_FORWARD. */
  readonly backup: string | undefined;
  /** Which limit, for BUNDLE_LIMIT_EXCEEDED. */
  readonly limit: string | undefined;
  /** What a BACKUP_FAILED wraps (StorageError.causeCode). */
  readonly causeCode: string | undefined;
  constructor(code: string | undefined, backup?: string, limit?: string, causeCode?: string) {
    super("The space's storage work failed");
    this.code = code;
    this.backup = backup;
    this.limit = limit;
    this.causeCode = causeCode;
  }
}

const ENTRY = new URL("./space-admin-entry.ts", import.meta.url);

/** Runs one job in a worker thread of its own. Rejects with AdminFailed. */
export function runAdmin(job: AdminJob): Promise<AdminResult> {
  const worker = new Worker(ENTRY, { workerData: job });
  return new Promise<AdminResult>((resolve, reject) => {
    let settled = false;
    worker.once("message", (reply: AdminReply) => {
      settled = true;
      if (reply.ok) resolve(reply.result);
      else reject(new AdminFailed(reply.code, reply.backup, reply.limit, reply.causeCode));
      void worker.terminate();
    });
    worker.once("error", () => {
      if (settled) return;
      settled = true;
      reject(new AdminFailed("STORAGE_WORKER_FAILED"));
    });
    worker.once("exit", () => {
      if (settled) return;
      settled = true;
      reject(new AdminFailed("STORAGE_WORKER_FAILED"));
    });
  });
}

/** Names of files a job left without their bytes, when there are any. */
export const missingNames = (
  missing: readonly { readonly name: string }[],
): { missing?: string[] } => (missing.length === 0 ? {} : { missing: missing.map((f) => f.name) });
