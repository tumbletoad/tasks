// @ttasks/contracts: the one place where shapes live (AGENTS.md). Registry entries with Zod 4
// schemas, their metadata, error codes and the generated faces.
export * from "./a1-errors.ts";
export type * from "./about.ts";
export type * from "./backups.ts";
export * from "./define.ts";
export * from "./errors.ts";
export * from "./files.ts";
export * from "./http.ts";
export * from "./user-only.ts";
export * from "./operations.ts";
export * from "./preferences.ts";
export * from "./query-terms.ts";
export * from "./day.ts";
export * from "./registry.ts";
export type * from "./remote.ts";
export * from "./monitor.ts";
export * from "./runs.ts";
export * from "./safe-text.ts";
export * from "./schemas.ts";
export { LIMITS } from "./check.ts";
export { agentGivesBase } from "./cli.ts";
export { outputJsonSchema, resultTokens, BYTES_PER_TOKEN, type McpTool } from "./json-schema.ts";
export { EntryAddResult } from "./entries/entry-add.ts";
export { HistoryRedoResult } from "./entries/history-redo.ts";
export { HistoryUndoResult } from "./entries/history-undo.ts";
export { GROUP_CURSOR, GROUP_PAGE, GroupListResult } from "./entries/group-manage.ts";
export { FolderManageResult } from "./entries/folder-manage.ts";
export { PrefsManageResult, PrefsReadResult } from "./entries/prefs-manage.ts";
export { newerWorkJson, ReceiptGetResult, receiptResult } from "./entries/receipt-get.ts";
export { SpaceStatusResult } from "./entries/space-status.ts";
export { TaskAddResult } from "./entries/task-add.ts";
export { RESTORE_MAX } from "./entries/task-delete.ts";
export { ActivityListResult } from "./entries/activity-list.ts";
export { TRASH_CURSOR } from "./entries/task-trash.ts";
export { TaskFinishResult } from "./entries/task-finish.ts";
export { FINISHED_CURSOR, FinishedRow, TaskFinishedResult } from "./entries/task-finished.ts";
export {
  REMOVED_NOTES,
  REQUEST_CHARS,
  SUBTASKS,
  REQUEST_LAUNCHES,
  TASK_CHANGES,
  TaskGetResult,
} from "./entries/task-get.ts";
export { TaskReopenResult } from "./entries/task-reopen.ts";
export {
  CURSOR_PATTERN,
  SEARCH_IDS,
  SEARCH_SOURCES,
  SEARCH_SCOPES,
  TaskSearchResult,
} from "./entries/task-search.ts";
export { CLEARABLE, TaskUpdateResult } from "./entries/task-update.ts";
// Step 1's pages: shapes and examples first; each entry joins the registry with its handler.
export * from "./pages.ts";
export { PAGE_CONFLICT_EXAMPLE, PAGE_FEED_EXAMPLES } from "./entries/page-examples.ts";
export { pageHistory } from "./entries/page-history.ts";
export { PageReadResult, pageRead } from "./entries/page-read.ts";
export { pageTrashed } from "./entries/page-trashed.ts";
export { PageWriteResult } from "./entries/page-write.ts";
export { TREE_DEPTH, TREE_PAGE } from "./entries/tree-list.ts";
export * from "./tree-map.ts";
