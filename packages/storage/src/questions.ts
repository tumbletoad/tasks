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
 * reply of the person's came after it, and it arrived after the question the person last dismissed
 * (`reviewed_at` holds that one's arrival, the service's `readReviewedMark`) or after the
 * dismissal itself. Arrival is the commit's time, which only moves forward and can stand still, so
 * a question committed after the dismissal waits by its place in history whatever the clock said.
 * `s` is a schema prefix (`main.`) for a reader whose plain names are views; `replies` narrows the
 * person's entries that answer.
 */
const unanswered = (asked: string, s: string, replies: string): string =>
  `(t.reviewed_at IS NULL OR (SELECT at FROM ${s}commits WHERE seq = ${asked}) > t.reviewed_at ` +
  `OR ${asked} > json_extract(t.fp, '$.reviewed_at')) ` +
  `AND NOT EXISTS (SELECT 1 FROM ${s}notes reply JOIN ${s}actors who ON who.id = reply.author_id ` +
  `WHERE reply.owner_id = t.id${replies} AND reply.deleted_at IS NULL AND who.kind = 'human' AND ` +
  `reply.created_seq > ${asked})`;

/** A task's question is answered by the person's note; a routine's by any entry of theirs. */
const TASK_REPLIES = " AND reply.kind = 'note'";

/**
 * Whether the entry `q` is a question that waits for the person on the task `t`, whatever the
 * task's lifecycle: an agent or a routine asked it and it is `unanswered`. The entry's own
 * `created_at` may be dated back, so its commit decides.
 */
const waits = (s: string, replies: string): string =>
  "q.owner_id = t.id AND q.kind = 'question' AND q.deleted_at IS NULL AND " +
  `(SELECT kind FROM ${s}actors WHERE id = q.author_id) IN ('agent', 'routine') AND ` +
  unanswered("q.created_seq", s, replies);

/** Whether the `main.notes` row `q` is a question that waits for the person on the task `t`. */
export const WAITS = waits("main.", TASK_REPLIES);

/** The commit that ended the run `r`: its state's. */
export const runAsked = (r: string): string =>
  `COALESCE(json_extract(${r}.fv, '$.state'), ${r}.version)`;

/**
 * Whether the run `r` ended with a question that waits for the person on the task `t`: it ended
 * needing the person, the question is `unanswered`, and no run of the task queued after it carries
 * a reply: one that works, or got as far as running. A reply that never ran (stopped while queued,
 * or never started) answers nothing.
 */
const runWaits = (s: string, replies: string): string =>
  "r.node_id = t.id AND r.state = 'failed' AND r.reason = 'needs_input' AND " +
  `${unanswered(runAsked("r"), s, replies)} AND NOT EXISTS (SELECT 1 FROM ${s}runs a WHERE ` +
  `a.node_id = t.id AND a.created_seq > ${runAsked("r")} AND (${openRun("a")} OR ` +
  "a.started_at IS NOT NULL))";

/** Whether the `main.runs` row `r` ended with a question that waits on the task `t`. */
export const RUN_WAITS = runWaits("main.", TASK_REPLIES);

/**
 * Whether a question waits for the person on the tree's task or routine `t`, its tables named with
 * the prefix `s`.
 */
export const treeQuestionWaits = (s = ""): string =>
  `EXISTS (SELECT 1 FROM ${s}notes q WHERE ${waits(s, "")}) OR ` +
  `EXISTS (SELECT 1 FROM ${s}runs r WHERE ${runWaits(s, "")})`;

export const TREE_QUESTION_WAITS = treeQuestionWaits();

/**
 * Whether the run `r` waits for the person on the project or the space `node`, which keep no
 * dismissal and whose notes agents write all day: it ended asking, and no run there started since.
 */
const nodeRunWaits = (node: string, s: string): string =>
  `r.node_id = ${node} AND r.state = 'failed' AND r.reason = 'needs_input' AND NOT EXISTS ` +
  `(SELECT 1 FROM ${s}runs a WHERE a.node_id = ${node} AND a.created_seq > ${runAsked("r")} ` +
  `AND (${openRun("a")} OR a.started_at IS NOT NULL))`;

/** Whether the `main.runs` row `r` waits for the person on the project or the space `node`. */
export const NODE_RUN_WAITS = (node: string): string => nodeRunWaits(node, "main.");

/**
 * The runs whose question waits on the tree's node `$task`: on a task or routine as `runWaits`
 * says, on a project or the space as `nodeRunWaits` does.
 */
export const TREE_REPLIED_SQL =
  `SELECT id FROM (SELECT r.id AS id, ${runAsked("r")} AS asked FROM tasks t ` +
  `JOIN runs r ON ${runWaits("", "")} WHERE t.id = $task UNION ALL ` +
  `SELECT r.id, ${runAsked("r")} FROM runs r WHERE ${nodeRunWaits("$task", "")} ` +
  "AND NOT EXISTS (SELECT 1 FROM tasks x WHERE x.id = $task)) ORDER BY asked, id";
