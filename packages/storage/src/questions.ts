// What a question that waits for the person is, in SQL over a task `t`: one an agent logged, or
// the last words of a background run that ended asking. The rows, their reads, Dismiss and the
// writer, which keeps with a new run the questions it replies to, share it.
import { OPEN_RUN_STATES } from "@ttasks/contracts/runs";

/** The run `r` may still hold processes (contracts' `isOpenRun`). */
const openRun = (r: string): string =>
  `(${r}.state IN (${OPEN_RUN_STATES.map((s) => `'${s}'`).join(", ")}) OR ` +
  `(${r}.state = 'unknown' AND ${r}.reason = 'stop_timed_out'))`;

/** A run that may still hold processes (contracts' `isOpenRun`). */
export const OPEN_RUN = openRun("r");

/**
 * Whether a question on the task `t` that arrived with the commit `asked` is still unanswered: no
 * note of the person's came after it, and it arrived after the question the person last dismissed
 * (`reviewed_at` holds that one's arrival, the service's `readReviewedMark`) or after the
 * dismissal itself. Arrival is the commit's time, which only moves forward and can stand still, so
 * a question committed after the dismissal waits by its place in history whatever the clock said.
 */
const unanswered = (asked: string, owner: Owner, s = ""): string =>
  `(t.reviewed_at IS NULL OR (SELECT at FROM ${s}commits WHERE seq = ${asked}) > t.reviewed_at ` +
  `OR ${asked} > json_extract(t.fp, '$.reviewed_at')) ` +
  `AND NOT EXISTS (SELECT 1 FROM ${s}notes n JOIN ${s}actors na ON na.id = n.author_id WHERE ` +
  `n.${owner} = t.id AND n.deleted_at IS NULL AND na.kind = 'human' AND ` +
  `n.created_seq > ${asked})`;

/**
 * The column that names a note's task: today's `task_id`, the tree's `owner_id`. `s` is a schema
 * prefix (`main.`) for a reader whose plain names are today's views over the tree.
 */
type Owner = "task_id" | "owner_id";

/**
 * Whether the log entry `q` is a question that waits for the person on the task `t`, whatever the
 * task's lifecycle: an agent or a routine asked it and it is `unanswered`. The entry's own
 * `created_at` may be dated back, so its commit decides.
 */
const waits = (owner: Owner, s = ""): string =>
  `q.${owner} = t.id AND q.kind = 'question' AND q.deleted_at IS NULL AND ` +
  `(SELECT kind FROM ${s}actors WHERE id = q.author_id) IN ('agent', 'routine') AND ` +
  unanswered("q.created_seq", owner, s);

export const WAITS = waits("task_id");

/** The commit that ended the run `r`: its state's. */
export const runAsked = (r: string): string =>
  `COALESCE(json_extract(${r}.fv, '$.state'), ${r}.version)`;

/**
 * Whether the run `r` ended with a question that waits for the person on the task `t`: it ended
 * needing the person, the question is `unanswered`, and no run of the task queued after it carries
 * a reply: one that works, or got as far as running. A reply that never ran (stopped while queued,
 * or never started) answers nothing.
 */
const runWaits = (owner: Owner, s = ""): string =>
  "r.task_id = t.id AND r.state = 'failed' AND r.reason = 'needs_input' AND " +
  `${unanswered(runAsked("r"), owner, s)} AND NOT EXISTS (SELECT 1 FROM ${s}runs a WHERE ` +
  `a.task_id = t.id AND a.created_seq > ${runAsked("r")} AND (${openRun("a")} OR ` +
  "a.started_at IS NOT NULL))";

export const RUN_WAITS = runWaits("task_id");

/**
 * Whether a question waits for the person on the tree's task or routine `t`, its tables named with
 * the prefix `s`.
 */
export const treeQuestionWaits = (s = ""): string =>
  `EXISTS (SELECT 1 FROM ${s}notes q WHERE ${waits("owner_id", s)}) OR ` +
  `EXISTS (SELECT 1 FROM ${s}runs r WHERE ${runWaits("owner_id", s)})`;

export const TREE_QUESTION_WAITS = treeQuestionWaits();

/** The runs whose questions wait on the task `$task`, oldest question first: what a reply answers. */
export const REPLIED_SQL =
  `SELECT r.id AS id FROM tasks t JOIN runs r ON ${RUN_WAITS} WHERE t.id = $task ` +
  `ORDER BY ${runAsked("r")}, r.id`;

/** The same on the tree, whose notes name their owner `owner_id`: its task or routine `$task`. */
export const TREE_REPLIED_SQL =
  `SELECT r.id AS id FROM tasks t JOIN runs r ON ${runWaits("owner_id")} WHERE t.id = $task ` +
  `ORDER BY ${runAsked("r")}, r.id`;
