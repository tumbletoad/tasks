// The crash test of the tree writer: a real child process (tree-child.ts) writes to a disposable
// tree space, by the tree's own commands and by today's operations as the service sends them, and
// is killed for real, before a COMMIT, after one, and by a timer, also inside a request of several
// operations. Each kill is followed by a round that sends the killed request again with its
// request ID, as a client whose reply was lost does. After every round the space must hold every
// result the child saw, no decision a kill took before its COMMIT, each request applied at most
// once, and every row exactly its history played back, with each commit's receipt.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { checkedDriver, tempFolders } from "../../packages/storage/test/space-helpers.ts";
import { openTree, treeHistoryProblems } from "../../packages/storage/test/tree-helpers.ts";
import type { TreeMessage, TreePlan, TreePlanned } from "./tree-child.ts";

const CHILD = fileURLToPath(new URL("./tree-child.ts", import.meta.url));
const ROUND_LIMIT_MS = 60_000;

const temp = tempFolders("tree-crash");
afterAll(temp.cleanup);

interface RoundEnd {
  messages: TreeMessage[];
  killed: boolean;
}

/**
 * Runs one child with `plan`, killing it at its armed point, or `afterMs` after its first send. A
 * round that begins with a resend arms its timer only once the resend is answered (`resend`), so
 * the answer to a lost reply is checked in every run, however slow the machine.
 */
async function round(plan: TreePlan, afterMs?: number, resend?: string): Promise<RoundEnd> {
  const child = spawn(process.execPath, [CHILD], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const messages: TreeMessage[] = [];
  let killed = false;
  const kill = (): void => {
    killed = child.kill("SIGKILL") || killed;
  };
  const watchdog = setTimeout(kill, ROUND_LIMIT_MS);
  let timer: NodeJS.Timeout | undefined;
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = JSON.parse(line) as TreeMessage;
    messages.push(message);
    if (message.t === "at") kill();
    const starts =
      resend === undefined
        ? message.t === "send"
        : message.t === "ack" && message.request_id === resend;
    if (starts && afterMs !== undefined) timer ??= setTimeout(kill, afterMs);
  });
  child.stdin.on("error", () => undefined);
  child.stdin.end(JSON.stringify(plan));
  await new Promise((resolve) => child.on("close", resolve));
  clearTimeout(watchdog);
  clearTimeout(timer);
  return { messages, killed };
}

/** Request `k` of a round, by its ID's end. */
const requestOf = (k: number) => `-request-${String(k)}`;

/**
 * The requests of round `n`. By the tree's own commands: adds, a finish with follow-ups, edits on
 * fresh and stale bases, an Undo, a page with an edit of its words, a note on the page, a capture
 * and a launch. By today's operations, each request one commit of several: a capture by two keys
 * with its log, a second capture that finds the task and gives it one more source, a setting, a
 * finish with its wrap-up and a follow-up of the same ticket, the Trash and a restore, a launch.
 */
function requests(n: number): TreePlanned[] {
  const id = (k: number) => `round-${String(n)}-request-${String(k)}`;
  const task = (k: number) => `t_${String(k + n + 1).padStart(26, "0")}` as const;
  const parent = task(0);
  const [captured, again, follow] = [task(100), task(200), task(300)];
  const page = `pg_${String(n + 1).padStart(26, "0")}`;
  const ticket = { kind: "ticket", title: "T-2", key: `crash:P-${String(n)}` } as const;
  const mail = { kind: "email", title: "About it", key: `crash:M-${String(n)}` } as const;
  const order = { kind: "ticket", title: "T-3", key: `crash:N-${String(n)}` } as const;
  return [
    {
      request_id: id(1),
      agent: false,
      base: "none",
      send: {
        command: "tasks.add",
        input: { tasks: [{ id: parent, title: `Round ${String(n)}` }] },
      },
    },
    {
      request_id: id(2),
      agent: true,
      base: "fresh",
      send: { command: "tasks.add", input: { tasks: [{ under: parent, title: "A part" }] } },
    },
    {
      request_id: id(3),
      agent: false,
      base: "fresh",
      send: {
        command: "task.update",
        input: { task: parent, set: { title: "Renamed" } },
      },
    },
    {
      request_id: id(4),
      agent: true,
      base: "stale",
      send: { command: "task.update", input: { task: parent, set: { title: "Stale" } } },
    },
    // The person's Undo takes back their edit of the title. An edit of words alone is a step; a
    // finish that also makes a follow-up is none, and after it Undo would find nothing to take.
    { request_id: id(6), agent: false, base: "none", send: { command: "undo", input: {} } },
    {
      request_id: id(5),
      agent: false,
      base: "fresh",
      send: {
        command: "task.finish",
        input: { task: parent, subtasks: "all", outcome: "Done", follow_ups: [{ title: "Next" }] },
      },
    },
    {
      request_id: id(7),
      agent: true,
      base: "fresh",
      send: {
        command: "page.create",
        input: {
          id: page,
          on: "space",
          title: `Notes ${String(n)}`,
          body: "First line. Second line.",
        },
      },
    },
    {
      request_id: id(8),
      agent: true,
      base: "none",
      send: { command: "page.edit", input: { page, old: "First line.", new: "The first line." } },
    },
    {
      request_id: id(9),
      agent: false,
      base: "fresh",
      send: { command: "note.add", input: { on: page, body: "Read it" } },
    },
    {
      request_id: id(10),
      agent: true,
      base: "none",
      send: {
        command: "tasks.add",
        input: {
          tasks: [
            { title: "Captured", sources: [{ kind: "ticket", title: "T-1", key: "crash:T-1" }] },
          ],
        },
      },
    },
    {
      request_id: id(11),
      agent: false,
      base: "none",
      send: {
        command: "launch.create",
        input: {
          task: parent,
          instance: "codex-work",
          route: "terminal",
          folder: null,
          task_version: 1,
          brief_hash: "a1b2c3d4".repeat(8),
        },
      },
    },
    {
      request_id: id(12),
      agent: true,
      base: "none",
      send: {
        ops: [
          { kind: "task.create", id: captured, title: "From a ticket" },
          { kind: "source.add", task: captured, source: ticket },
          { kind: "source.add", task: captured, source: mail },
          { kind: "log.add", task: captured, body: "Reported" },
        ],
      },
    },
    {
      request_id: id(13),
      agent: true,
      base: "none",
      send: {
        ops: [
          { kind: "task.create", id: again, title: "By its mail", link_sources: true },
          { kind: "source.add", task: again, source: mail },
          { kind: "source.add", task: again, source: order },
        ],
      },
    },
    {
      request_id: id(14),
      agent: false,
      base: "fresh",
      send: { ops: [{ kind: "pref.set", key: "tasks.dedupe_window_days", value: 30 + n }] },
    },
    {
      request_id: id(15),
      agent: false,
      base: "fresh",
      send: {
        ops: [
          { kind: "task.complete", task: captured, if_active: true },
          { kind: "task.wrap_up", task: captured, outcome: "Done", once: true },
          { kind: "task.create", id: follow, title: "Next from the ticket" },
          { kind: "source.add", task: follow, source: ticket },
        ],
      },
    },
    {
      request_id: id(16),
      agent: false,
      base: "fresh",
      send: { ops: [{ kind: "task.delete", task: follow }] },
    },
    {
      request_id: id(17),
      agent: false,
      base: "fresh",
      send: { ops: [{ kind: "task.restore", task: follow }] },
    },
    {
      request_id: id(18),
      agent: false,
      base: "none",
      send: {
        ops: [
          {
            kind: "launch.create",
            task: parent,
            instance: "codex-work",
            route: "terminal",
            place: null,
            task_version: 1,
            brief_hash: "a1b2c3d4".repeat(8),
          },
        ],
      },
    },
  ];
}

describe("[S2.tree.crash] the tree writer survives a kill at each write point and a lost reply", () => {
  test(
    "before and after a COMMIT and by a timer, in a command and in a request of today's operations, each followed by a resend: nothing lost, nothing twice",
    { timeout: 300_000 },
    async () => {
      const checked = await checkedDriver();
      const folder = temp.make();
      openTree(checked, folder, true).close();
      // A kill at a write point of a round's `nth` request, at one of today's requests by its
      // number, or by a timer; the last round runs to its end.
      type Kill = TreePlan["arm"] | { point: "before-commit" | "after-commit"; request: number };
      const kills: (Kill | number)[] = [
        { point: "before-commit", nth: 3 },
        { point: "after-commit", nth: 4 },
        5,
        { point: "before-commit", request: 12 },
        { point: "after-commit", request: 15 },
        null,
      ];
      const acked = new Map<string, { seq: number; commit?: string }>();
      let resend: TreePlanned | undefined;
      let resent = 0;
      let previous: Extract<TreeMessage, { t: "at" }> | undefined;
      const replays = { fresh: 0, stored: 0 };
      for (const [n, kill] of kills.entries()) {
        const planned = [...(resend === undefined ? [] : [resend]), ...requests(n)];
        if (resend !== undefined) resent += 1;
        // Every request reaches each write point once, in the order it is sent.
        const arm =
          typeof kill === "number" || kill === null
            ? null
            : "nth" in kill
              ? kill
              : {
                  point: kill.point,
                  nth: planned.findIndex((p) => p.request_id.endsWith(requestOf(kill.request))) + 1,
                };
        const end = await round(
          { folder, arm, requests: planned },
          typeof kill === "number" ? kill : undefined,
          resend?.request_id,
        );
        expect(end.messages.filter((m) => m.t === "error")).toEqual([]);
        // Every request is one the writer takes: a shape it refuses would test nothing.
        expect(
          end.messages.flatMap((m) =>
            m.t === "ack" && m.status === "rejected" ? [`${m.request_id}: ${m.code ?? ""}`] : [],
          ),
        ).toEqual([]);
        const at = end.messages.find((m) => m.t === "at");
        // The resend of the request a kill left unanswered: one killed before its COMMIT is decided
        // again and applies once; one killed after its COMMIT replays the stored answer.
        if (resend !== undefined && previous !== undefined) {
          const again = end.messages.find(
            (m) => m.t === "ack" && m.request_id === resend?.request_id,
          ) as Extract<TreeMessage, { t: "ack" }> | undefined;
          if (previous.point === "before-commit") {
            expect(again).toMatchObject({ status: "applied" });
            expect(again?.replayed).toBeUndefined();
            replays.fresh += 1;
          } else if (previous.point === "after-commit") {
            expect(again).toMatchObject({ status: previous.status, replayed: true });
            replays.stored += 1;
          }
        }
        previous = at?.t === "at" ? at : undefined;
        if (arm !== null) expect(at).toMatchObject({ point: arm.point, status: "applied" });
        let committed = 0;
        for (const m of end.messages) {
          if (m.t === "ack" && m.status === "applied" && m.commit !== undefined) {
            acked.set(m.request_id, { seq: m.seq, commit: m.commit });
            committed += 1;
          }
        }
        const sent = end.messages
          .filter((m) => m.t === "send")
          .map((m) => (m as { request_id: string }).request_id);
        const answered = new Set(
          end.messages
            .filter((m) => m.t === "ack")
            .map((m) => (m as { request_id: string }).request_id),
        );
        const lost = sent.find((r) => !answered.has(r));
        // Where a round stops is fixed unless a timer kills it: then it stops at the armed request,
        // or runs to its end, with commits the walk compares below. A timer round may stop anywhere.
        if (typeof kill !== "number") {
          expect(committed).toBeGreaterThan(0);
          expect(lost).toBe(at?.t === "at" ? at.request_id : undefined);
        }
        const first = planned.find((p) => p.request_id === lost);
        const based = end.messages.find((m) => m.t === "send" && m.request_id === lost);
        const as_of = based?.t === "send" ? based.base : undefined;
        resend =
          first === undefined
            ? undefined
            : { ...first, base: as_of === undefined ? "none" : { as_of } };

        const fx = openTree(checked, folder, false);
        const problems = treeHistoryProblems(fx.conn);
        const commit = (request: string) =>
          fx.conn
            .prepare("SELECT seq, id FROM commits WHERE request_id = $request")
            .all({ request });
        const receipt = (request: string) =>
          fx.conn.prepare("SELECT seq FROM receipts WHERE request_id = $request").get({ request });
        const kept = [...acked].filter(([request, a]) => {
          const rows = commit(request);
          return rows.length === 1 && rows[0]?.["seq"] === a.seq && rows[0]["id"] === a.commit;
        }).length;
        const twice = fx.conn
          .prepare(
            "SELECT count(*) AS n FROM (SELECT request_id FROM commits GROUP BY request_id HAVING count(*) > 1)",
          )
          .get()?.["n"];
        const before =
          at?.t === "at" && at.point === "before-commit" ? receipt(at.request_id) : undefined;
        const afterCommit =
          at?.t === "at" && at.point === "after-commit" && at.status === "applied"
            ? commit(at.request_id).length
            : 1;
        fx.close();
        expect(problems).toEqual([]);
        expect(kept).toBe(acked.size);
        expect(twice).toBe(0);
        expect(before).toBeUndefined();
        expect(afterCommit).toBe(1);
        if (kill !== null) expect(end.killed).toBe(true);
      }
      // The rounds after a kill at a named point each began with the request it left unanswered.
      expect(resent).toBeGreaterThanOrEqual(4);
      expect(replays).toEqual({ fresh: 2, stored: 2 });
    },
  );
});
