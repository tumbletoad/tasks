// The rounds of the tree writer's crash runs. A real child process (tree-child.ts) writes to a
// disposable tree space, by the tree's own commands and by today's operations as the service
// sends them, and is killed for real: before a COMMIT, after one, or by a timer. The round after
// a kill begins with the request the kill left unanswered, sent again with its request ID, as a
// client whose reply was lost does. After every round the space must hold every result the child
// saw, no decision a kill took before its COMMIT, each request applied at most once, and every
// row exactly its history played back, with each commit's receipt.
//
// tree.test.ts runs a few rounds with fixed kills in pnpm verify; `pnpm crash --tree` runs rounds
// whose kills come from a seed, for as long as it is given (cli.ts).
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { nodeSqliteDriver } from "../../packages/storage/src/node-sqlite.ts";
import { CheckedDriver } from "../../packages/storage/src/startup-check.ts";
import type { RandomSource } from "../../packages/storage/src/ids.ts";
import { TEST_MACHINE } from "../../packages/storage/test/space-helpers.ts";
import {
  openTree,
  TREE_FILE,
  treeHistoryProblems,
} from "../../packages/storage/test/tree-helpers.ts";
import { Rng } from "../../packages/testkit/src/rng.ts";
import type { TreeMessage, TreePlan, TreePlanned } from "./tree-child.ts";

const CHILD = fileURLToPath(new URL("./tree-child.ts", import.meta.url));
const ROUND_LIMIT_MS = 60_000;

type Point = "before-commit" | "after-commit";
type At = Extract<TreeMessage, { t: "at" }>;
type Ack = Extract<TreeMessage, { t: "ack" }>;

/**
 * How a round ends: at a write point of its own request of this number, by a timer so many
 * milliseconds after its first send, or at its end (null).
 */
export type TreeKill = { point: Point; request: number } | { afterMs: number } | null;

/**
 * Runs one child with `plan`, killing it at its armed point, or `afterMs` after its first send. A
 * round that begins with a resend arms its timer only once the resend is answered (`resend`), so
 * the answer to a lost reply is checked in every run, however slow the machine.
 */
export async function run(
  plan: TreePlan,
  afterMs?: number,
  resend?: string,
): Promise<{ messages: TreeMessage[]; killed: boolean; hung: boolean }> {
  const child = spawn(process.execPath, [CHILD], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const messages: TreeMessage[] = [];
  let killed = false;
  const kill = (): void => {
    killed = child.kill("SIGKILL") || killed;
  };
  let hung = false;
  const watchdog = setTimeout(() => {
    hung = true;
    kill();
  }, ROUND_LIMIT_MS);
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
  return { messages, killed, hung };
}

/** How many requests a round sends of its own. */
export const ROUND_REQUESTS = 19;

/** The ID of request `k` of round `n`. */
const requestId = (n: number, k: number) => `round-${String(n)}-request-${String(k)}`;

/**
 * The requests of round `n`. By the tree's own commands: adds, a finish with follow-ups, edits on
 * fresh and stale bases, an Undo, a page with an edit of its words, a note on the page, a capture
 * and a launch. By today's operations, each request one commit of several: a capture by two keys
 * with its log, a second capture that finds the task and gives it one more source, a setting, a
 * finish with its wrap-up and a follow-up of the same ticket, the Trash and a restore, a launch.
 */
function requests(n: number): TreePlanned[] {
  const id = (k: number) => requestId(n, k);
  const task = (k: number) => `t_${String(k + n + 1).padStart(26, "0")}` as const;
  const parent = task(0);
  const [captured, again, follow, whole] = [task(100), task(200), task(300), task(400)];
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
      // Its log after its sources, in the order the request has always had its results.
      send: {
        commands: [
          {
            command: "tasks.draft",
            input: {
              groups: [],
              drafts: [
                { draft: { id: captured, title: "From a ticket" }, sources: [ticket, mail] },
              ],
              folders: [],
            },
          },
          { command: "note.add", input: { task: captured, body: "Reported", kind: "progress" } },
        ],
      },
    },
    {
      request_id: id(13),
      agent: true,
      base: "none",
      send: {
        commands: [
          {
            command: "tasks.draft",
            input: {
              groups: [],
              drafts: [
                {
                  draft: { id: again, title: "By its mail", on_existing: "add_sources" },
                  sources: [mail, order],
                },
              ],
              folders: [],
            },
          },
        ],
      },
    },
    {
      request_id: id(14),
      agent: false,
      base: "fresh",
      send: {
        commands: [
          { command: "pref.set", input: { key: "tasks.dedupe_window_days", value: 30 + n } },
        ],
      },
    },
    {
      request_id: id(15),
      agent: false,
      base: "fresh",
      send: {
        commands: [
          { command: "task.complete", input: { task: captured, if_active: true } },
          { command: "task.wrap_up", input: { task: captured, outcome: "Done", once: true } },
          {
            command: "tasks.draft",
            input: {
              groups: [],
              drafts: [{ draft: { id: follow, title: "Next from the ticket" }, sources: [ticket] }],
              folders: [],
            },
          },
        ],
      },
    },
    {
      request_id: id(16),
      agent: false,
      base: "fresh",
      send: { commands: [{ command: "task.delete", input: { task: follow } }] },
    },
    {
      request_id: id(17),
      agent: false,
      base: "fresh",
      send: { commands: [{ command: "task.restore", input: { task: follow } }] },
    },
    {
      request_id: id(18),
      agent: false,
      base: "none",
      // As the launch store sends it: the tree's command, known as the operation it sent before.
      send: {
        store: true,
        command: "launch.create",
        input: {
          task: follow,
          instance: "codex-work",
          route: "terminal",
          folder: null,
          task_version: 1,
          brief_hash: "a1b2c3d4".repeat(8),
        },
      },
    },
    {
      request_id: id(19),
      agent: true,
      base: "none",
      // A capture as the service sends one: the draft with its log and its sources in one block.
      send: {
        commands: [
          {
            command: "tasks.draft",
            input: {
              groups: [],
              drafts: [
                {
                  draft: { id: whole, title: "Captured whole" },
                  log: "Reported whole",
                  sources: [
                    { kind: "ticket", title: "T-4", key: `crash:W-${String(n)}` },
                    { kind: "email", title: "About the whole", key: `crash:V-${String(n)}` },
                  ],
                },
              ],
              folders: [],
            },
          },
        ],
      },
    },
  ];
}

export interface TreeRoundEnd {
  /** What the round broke, each in one line that names no task text. Empty when it held. */
  problems: string[];
  /** The child was killed, at its point or by its timer. */
  killed: boolean;
  /** The write point the child was killed at. */
  at: At | undefined;
  /** The requests the child saw applied, with a commit. */
  committed: number;
  /** The request the round left unanswered: the next round sends it first. */
  lost: string | undefined;
  /** The round began with a resend, decided again (`fresh`) or answered as stored. */
  resent: "fresh" | "stored" | "after-timer" | undefined;
}

/** One disposable tree space, and what its rounds have acknowledged so far. */
export class TreeCrashSpace {
  readonly #checked: CheckedDriver;
  readonly #folder: string;
  readonly #acked = new Map<string, { seq: number; commit?: string }>();
  #resend: TreePlanned | undefined;
  #previous: At | undefined;

  readonly #clock: ((n: number) => number) | undefined;

  /**
   * For a space that is the same every run: `random`, what its own IDs are made from, and
   * `clock`, the writer's time in round `n` (round -1 makes the space).
   */
  constructor(
    checked: CheckedDriver,
    folder: string,
    pinned: { random?: RandomSource; clock?: (n: number) => number } = {},
  ) {
    this.#checked = checked;
    this.#folder = folder;
    this.#clock = pinned.clock;
    const made = pinned.clock?.(-1);
    openTree(checked, folder, true, undefined, {
      file: TREE_FILE,
      machine: TEST_MACHINE,
      ...(pinned.random === undefined ? {} : { random: pinned.random }),
      ...(made === undefined ? {} : { clock: () => made }),
    }).close();
  }

  /** Runs round `n` to `kill`, then checks the space as a restart finds it. */
  async round(n: number, kill: TreeKill): Promise<TreeRoundEnd> {
    const resend = this.#resend;
    const previous = this.#previous;
    const planned = [...(resend === undefined ? [] : [resend]), ...requests(n)];
    // Every request reaches each write point once, in the order it is sent.
    const arm =
      kill === null || "afterMs" in kill
        ? null
        : {
            point: kill.point,
            nth: planned.findIndex((p) => p.request_id === requestId(n, kill.request)) + 1,
          };
    const end = await run(
      {
        folder: this.#folder,
        arm,
        requests: planned,
        ...(this.#clock === undefined ? {} : { clock: this.#clock(n) }),
      },
      kill !== null && "afterMs" in kill ? kill.afterMs : undefined,
      resend?.request_id,
    );
    const problems: string[] = [];
    if (end.hung) problems.push(`the round did not end within ${String(ROUND_LIMIT_MS / 1000)} s`);
    for (const m of end.messages) {
      if (m.t === "error") problems.push(`the child failed during ${m.during} (${m.code})`);
      // Every request is one the writer takes: a shape it refuses would test nothing.
      if (m.t === "ack" && m.status === "rejected") {
        problems.push(`${m.request_id} was rejected (${m.code ?? ""})`);
      }
    }
    const at = end.messages.find((m): m is At => m.t === "at");
    if (arm !== null && at?.point !== arm.point) {
      problems.push(`the round did not reach its ${arm.point} of request ${String(arm.nth)}`);
    }
    // The resend of the request a kill left unanswered: one killed before its COMMIT is decided
    // again, to the same end; one killed after its COMMIT replays the stored answer.
    let resent: TreeRoundEnd["resent"];
    if (resend !== undefined) {
      const again = end.messages.find(
        (m): m is Ack => m.t === "ack" && m.request_id === resend.request_id,
      );
      resent =
        previous === undefined
          ? "after-timer"
          : previous.point === "before-commit"
            ? "fresh"
            : "stored";
      if (previous !== undefined && again !== undefined) {
        const stored = previous.point === "after-commit";
        if (again.status !== previous.status || (again.replayed === true) !== stored) {
          problems.push(
            `${resend.request_id}, killed ${previous.point} as ${previous.status}, was answered ${again.status}${again.replayed === true ? " as stored" : ""} when sent again`,
          );
        }
      }
    }
    let committed = 0;
    for (const m of end.messages) {
      if (m.t === "ack" && m.status === "applied" && m.commit !== undefined) {
        this.#acked.set(m.request_id, { seq: m.seq, commit: m.commit });
        committed += 1;
      }
    }
    const answered = new Set(end.messages.flatMap((m) => (m.t === "ack" ? [m.request_id] : [])));
    const sent = end.messages.flatMap((m) => (m.t === "send" ? [m] : []));
    const lost = sent.find((m) => !answered.has(m.request_id));
    const first = planned.find((p) => p.request_id === lost?.request_id);
    this.#resend =
      first === undefined
        ? undefined
        : { ...first, base: lost?.base === undefined ? "none" : { as_of: lost.base } };
    this.#previous = at;

    const fx = openTree(this.#checked, this.#folder, false);
    try {
      problems.push(...treeHistoryProblems(fx.conn));
      const commits = (request: string) =>
        fx.conn.prepare("SELECT seq, id FROM commits WHERE request_id = $request").all({ request });
      for (const [request, a] of this.#acked) {
        const rows = commits(request);
        if (rows.length !== 1 || rows[0]?.["seq"] !== a.seq || rows[0]["id"] !== a.commit) {
          problems.push(`${request} was acknowledged, and the space does not hold its commit`);
        }
      }
      const twice = fx.conn
        .prepare(
          "SELECT count(*) AS n FROM (SELECT request_id FROM commits GROUP BY request_id HAVING count(*) > 1)",
        )
        .get()?.["n"];
      if (twice !== 0) problems.push(`${String(twice)} requests were applied more than once`);
      if (at?.point === "before-commit") {
        const receipt = fx.conn
          .prepare("SELECT seq FROM receipts WHERE request_id = $request")
          .get({ request: at.request_id });
        if (receipt !== undefined) {
          problems.push(`${at.request_id}, killed before its COMMIT, left a receipt`);
        }
      }
      if (at?.point === "after-commit" && at.status === "applied") {
        const held = commits(at.request_id).length;
        if (held !== 1) {
          problems.push(`${at.request_id}, killed after its COMMIT, has ${String(held)} commits`);
        }
      }
    } finally {
      fx.close();
    }
    return { problems, killed: end.killed, at, committed, lost: lost?.request_id, resent };
  }
}

export interface TreeCrashOptions {
  /** Hex text. The same seed plans the same rounds. */
  seed: string;
  /** Start no round after this many minutes. */
  minutes?: number;
  /** Run at most this many rounds. */
  rounds?: number;
  log?: (line: string) => void;
  /** Set to stop after the current round. */
  stop?: { requested: boolean };
}

export interface TreeCrashReport {
  seed: string;
  rounds: number;
  seconds: number;
  spaces: number;
  /** How each round ended: `before-commit`, `after-commit`, `timer`, or `none`. */
  ended: Record<string, number>;
  /** The resends after a kill at a point: decided again, and answered as stored. */
  resent: { fresh: number; stored: number };
  failure: { round: number; kill: string; problems: string[] } | undefined;
}

const killText = (kill: TreeKill): string =>
  kill === null
    ? "none"
    : "afterMs" in kill
      ? `timer ${String(kill.afterMs)} ms`
      : `${kill.point} of request ${String(kill.request)}`;

/**
 * Rounds on the tree's writer whose kills come from the seed: most at a write point of one of the
 * round's requests, some by a timer, a few none. A space lives for a seeded number of rounds, so
 * a kill meets a young space and one with history. Resolves with the report; what a round broke
 * is in `failure`.
 */
export async function runTreeCrash(options: TreeCrashOptions): Promise<TreeCrashReport> {
  const started = performance.now();
  const deadline = options.minutes === undefined ? Infinity : started + options.minutes * 60_000;
  const maxRounds = options.rounds ?? Infinity;
  const root = mkdtempSync(join(tmpdir(), "ttasks-crash-tree-"));
  const report: TreeCrashReport = {
    seed: options.seed,
    rounds: 0,
    seconds: 0,
    spaces: 0,
    ended: {},
    resent: { fresh: 0, stored: 0 },
    failure: undefined,
  };
  try {
    const checked = await CheckedDriver.check(nodeSqliteDriver);
    let space: TreeCrashSpace | undefined;
    let spaceEnds = 0;
    let first = 0;
    let lastLog = started;
    for (let round = 1; round <= maxRounds && performance.now() < deadline; round += 1) {
      if (options.stop?.requested === true) break;
      if (space === undefined || round > spaceEnds) {
        report.spaces += 1;
        const folder = join(root, `s${String(report.spaces)}`);
        mkdirSync(folder);
        space = new TreeCrashSpace(checked, folder);
        first = round;
        spaceEnds =
          round - 1 + new Rng(`${options.seed}:tree-space:${String(report.spaces)}`).range(8, 24);
      }
      const rng = new Rng(`${options.seed}:tree-round:${String(round)}`);
      const roll = rng.int(10);
      const kill: TreeKill =
        roll === 0
          ? null
          : roll <= 2
            ? { afterMs: rng.range(1, 40) }
            : {
                point: rng.pick(["before-commit", "after-commit"] as const),
                request: rng.range(1, ROUND_REQUESTS),
              };
      const end = await space.round(round - first, kill);
      report.rounds = round;
      const ended = end.at?.point ?? (end.killed ? "timer" : "none");
      report.ended[ended] = (report.ended[ended] ?? 0) + 1;
      if (end.resent === "fresh" || end.resent === "stored") report.resent[end.resent] += 1;
      if (end.problems.length > 0) {
        report.failure = { round, kill: killText(kill), problems: end.problems };
        break;
      }
      if (performance.now() - lastLog > 30_000) {
        lastLog = performance.now();
        options.log?.(
          `crash: ${String(Math.round((lastLog - started) / 1000))} s, ${String(round)} rounds, ${String(report.spaces)} spaces, no violation`,
        );
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
  report.seconds = (performance.now() - started) / 1000;
  return report;
}
