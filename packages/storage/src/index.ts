// @ttasks/storage: the SQLite storage adapter and its worker threads.
//
// Worker-side code (the writer, reader and maintenance workers) loads a driver with loadDriver(),
// passes it through CheckedDriver.check() and opens space connections with openWriter() and
// openReader(), and creates or opens a space folder with createSpace() and openSpace(). The main
// thread uses StorageWorker and never holds a connection. This module does not import node:sqlite
// itself.
export {
  type Connection,
  type NotPromise,
  type Params,
  type Row,
  type SqlValue,
  type SqliteDriver,
  type TransactionMode,
} from "./driver.ts";
export { DEFAULT_DRIVER, loadDriver } from "./drivers.ts";
export {
  STORAGE_ERROR_CODES,
  StorageError,
  UnexpectedSpace,
  type MigrationAttempt,
  type MissingFile,
} from "./errors.ts";
export { openSpaceConnection } from "./open.ts";
export { encodeIdBody, ID_ALPHABET, isId, newId, type Id, type IdPrefix } from "./ids.ts";
export {
  compareAppVersions,
  DATABASE_FILE,
  isAppVersion,
  MANIFEST_FILE,
  readManifest,
  type ManifestRead,
} from "./manifest.ts";
export { defaultRefPrefix, formatEntryRef, formatTaskRef, parseTaskRef } from "./refs.ts";
export { decodeSpaceRow, formerOwner, RANGES, type SpaceRow } from "./rows.ts";
export { encodeRevision, type SchemaStep } from "./schema.ts";
export {
  createSpace,
  moveIntoPlace,
  openSpace,
  SOURCE_APP_VERSION,
  type CreateSpaceOptions,
} from "./space.ts";
export { checkSpacePath } from "./space-path.ts";
export {
  decodeRowsByIds,
  FINISHED_AT_SQL,
  UNDER_PATH,
  ROWS_BY_IDS_SQL,
  TASK_NODE,
  UNDER,
  type FrozenEntry,
  type FrozenKind,
} from "./search/rows.ts";
export {
  HAS_SEARCH_TABLES_SQL,
  hasSearchTables,
  isSearchObject,
  SEARCH_WORDS,
} from "./search/tables.ts";
export { SCHEMA_STEPS } from "../migrations/index.ts";
export { CheckedDriver } from "./startup-check.ts";
export { StorageWorker, WorkerConnection } from "./worker/client.ts";
export { CALL_KINDS } from "./worker/protocol.ts";
export { SpaceWriterHandle } from "./worker/client.ts";
export type { LockedFile, Query, QueryResult } from "./worker/protocol.ts";
export {
  NODE_RUN_WAITS,
  OPEN_RUN,
  RUN_WAITS,
  runAsked,
  treeQuestionWaits,
  WAITS,
} from "./questions.ts";
export { EFFORT_HOLDERS_SQL, inTrashSql, removalSeqSql } from "./write/trash.ts";
export { appliedSql, UNDO_TARGET_SQL } from "./write/steps.ts";
// One writer per space across processes: writer.lock and writer.json, which every
// StorageWorker route that opens a space for writing takes. takeFileLock is the same technique for
// another lock file, the service's.
export {
  fileIdentity,
  LOCK_SETTLE_MS,
  readWriterHolder,
  SpaceLockedElsewhere,
  takeFileLock,
  WRITER_HOLDER_FILE,
  WRITER_LOCK_FILE,
  type FileIdentity,
  type FileLock,
  type WriterHolder,
} from "./writer-lock.ts";
// Migrations, backups and restore, which the CLI's verbs call. Everything that
// writes a live space or moves its folder goes through a StorageWorker under the space's claim:
// openSpaceWriter (which migrates first), claimSpace, restoreInPlace and recoverSpace. The
// functions below read a space or write only new files.
export { NODE_IO, type FileIo } from "./files.ts";
// The files attached to notes and runs: a caller streams a file into the space's store, its
// writer publishes it, and a reader copies one out.
export {
  copyStored,
  hashFile,
  receiveFile,
  removeStore,
  servedType,
  storeBytes,
  storedPath,
} from "./attachments/store.ts";
export { lostNames } from "./attachments/named.ts";
export { backupSpace, makeDurableFolder } from "./backup/backup.ts";
export {
  backupHistories,
  compareInHistory,
  historiesAcross,
  listBackups,
  removeBackupLeftovers,
  type BackupHistory,
  type ListedBackup,
} from "./backup/list.ts";
export { backupIdentity, removeEmptyFolder, removeListedBackup } from "./backup/remove.ts";
export { applyRetention, dailyBackupDue, planRetention } from "./backup/retention.ts";
export { finishInterruptedRestore } from "./restore/folders.ts";
export { READ_ONLY_COPY, restoreBackup } from "./restore/restore.ts";
export { backupFault } from "./restore/fault.ts";
// The ways out of a space whose check failed.
export { restoreLatest, rescueSpace } from "./restore/rescue.ts";
// Export bundles: the exporter, and the reader every side that opens a bundle shares.
export { exportBundle, exportsFolder } from "./bundle/export.ts";
export { TASK_FIELDS } from "./write/fields.ts";
// A title as a folder name, which a path names a project by too.
export { folderForm } from "./write/slugs.ts";
// Folders (schema 0.5): their form on each OS, the case rule, and the folder a launch uses.
export {
  carriedTo,
  decideLaunchFolder,
  FOLDER_PATH_MAX,
  folderKey,
  folderProblem,
  folderView,
  rebased,
  segmentsOf,
  separatorOf,
  type FolderOs,
  type FolderView,
} from "./write/folders.ts";
export { PAGE_SHOWN } from "./write/pages.ts";
export {
  formatAsOf,
  normaliseSourceKey,
  normaliseStored,
  SOURCE_KINDS,
  WRITE_LIMITS,
  byFolder,
  insideKept,
  type Credential,
  type EffortMove,
  type PageOwner,
  type OpResult,
  type Origin,
  type SourceFields,
  type InsideFolder,
  type WriteRequest,
  type WriteResult,
} from "./write/request.ts";
export { storedPreference } from "./preferences.ts";
export { decodeRun as decodeRunRow, type RunResultRow } from "./write/runs.ts";
export {
  decodeReceipt,
  intentFingerprint,
  RECEIPT_SQL,
  type Receipt,
  type ReceiptLookup,
} from "./write/receipts.ts";
export { provenBackup } from "./backup/barrier.ts";
export { rehearseMigration, type RehearsalOutcome } from "./migrate/rehearse.ts";
export { backupShortWords } from "./migrate/runner.ts";
export { FREE_DISK_SPACE } from "./backup/policy.ts";
// The tree's writer, and what it answers.
export { commandStands } from "./tree/core.ts";
export { TreeSpaceWriter, type MachineInfo, type MachineOs } from "./tree/space-writer.ts";
export { claimRequestId } from "./tree/routines.ts";
