// A task's logical fields (A1 3.4): each maps to one or more columns and changes as a unit. Field
// versions (`fv`), provenance (`fp`), bases, conflicts and change rows are all per logical field.
// The column names here are the only ones the write path puts into SQL text, so no input can reach
// a statement's text.

/** Every logical field of a task row, with its columns in a fixed order. */
export const TASK_FIELDS = {
  title: ["title"],
  brief: ["brief"],
  description: ["description"],
  status: ["status"],
  inbox: ["inbox"],
  priority: ["priority"],
  effort: ["effort"],
  planned_for: ["planned_for"],
  focus: ["focus_on"],
  owner: ["owner"],
  waiting_on: ["waiting_on"],
  source_at: ["source_at"],
  reviewed_at: ["reviewed_at"],
  due: ["due_date", "due_at", "due_tz"],
  grouping: ["area_id", "project_id", "position"],
  lifecycle: ["lifecycle", "completed_at", "completed_by", "archived_reason"],
  wrap: ["wrap_state", "outcome", "wrapped_at", "wrapped_by"],
  deleted: ["deleted_at", "deleted_by"],
} as const satisfies Record<string, readonly string[]>;

export type TaskField = keyof typeof TASK_FIELDS;

/** The fields `task.patch` sets and unsets. Lifecycle, wrap and grouping are not patchable. */
export const PATCHABLE_FIELDS = [
  "title",
  "brief",
  "description",
  "status",
  "inbox",
  "priority",
  "effort",
  "planned_for",
  "focus",
  "owner",
  "waiting_on",
  "source_at",
  "reviewed_at",
  "due",
] as const satisfies readonly TaskField[];

export type PatchableField = (typeof PATCHABLE_FIELDS)[number];

/**
 * The tables whose rows hold an `ext` map: each key of it is one logical field `ext.<key>` (A1
 * 3.4), whose versions sit in `fv` and `fp` like any field's. Only the prototype import wrote one,
 * so no operation writes them now, but a row it imported still holds their versions.
 */
export const EXT_TABLES: ReadonlySet<string> = new Set(["tasks", "areas", "projects", "sources"]);

/** Whether `field` is a logical field `ext.<key>` of an `ext` map. */
export const isExtField = (field: string): boolean =>
  field.startsWith("ext.") && /^ext\.[a-z][a-z0-9_]{0,39}$/.test(field);

/** A value of the given columns: the column's value for one, else an object in their order. */
export function columnsValue(
  row: Readonly<Record<string, unknown>>,
  columns: readonly string[],
): unknown {
  if (columns.length === 1) return row[columns[0] ?? ""] ?? null;
  return Object.fromEntries(columns.map((column) => [column, row[column] ?? null]));
}

/** The one spelling of a field value, for equality and storage. */
export const fieldJson = (value: unknown): string => JSON.stringify(value);
