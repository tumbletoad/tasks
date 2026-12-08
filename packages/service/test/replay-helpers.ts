// The replay's machinery: one call as a step, said to a service that serves a tree space, and
// what a reader then sees. After every step the tree's own checks run on the space (its history
// played back, its search index against a rebuild), and once a sequence is done its readable files
// are held to a fresh render. What every step must keep is held as it runs: an answer is its
// entry's, a retry is answered as its request was decided and says so, a refusal changes nothing a
// reader sees, an edited title reads back, and a Redo right after an Undo gives back what the Undo
// took. A step may say what it must answer and what a reader then sees (`want`, `reads`, `names`).
// Fixture text only.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { expect } from "vitest";
import { FOLDER_MARKER } from "@ttasks/brand";
import { AppError, findEntry, type ErrorBody } from "@ttasks/contracts";
import { FilesProjector, readSnapshot as readFiles, renderTree } from "@ttasks/projection";
import {
  CheckedDriver,
  createSpace,
  DATABASE_FILE,
  type CreateSpaceOptions,
  DEFAULT_DRIVER,
  loadDriver,
  openSpaceConnection,
} from "@ttasks/storage";
import { filesBelow } from "../../projection/test/files-helpers.ts";
import { treeHistoryProblems } from "../../storage/test/tree-helpers.ts";
import { lookPatience } from "../src/ops/folders.ts";
import { opCall, type Caller, type OpsHost } from "../src/ops/index.ts";
import { runView } from "../src/runs/verbs.ts";
import { bridge, launchContext, Refused } from "./agents.ts";
import type { ContractWorld, WorldLaunch } from "./contract/suite.ts";
import { instanceToml } from "./harness.ts";
import { classSession } from "./ops-helpers.ts";

// A look at a folder gets the time it needs: a loaded machine refuses no folder that is fine.
lookPatience(60);

/** A tree space the replay plays a sequence on, served by the world's service. */
export interface ReplaySpace {
  readonly id: string;
  readonly folder: string;
  close(): Promise<void>;
}

/**
 * A new tree space in the world's service. `seed` writes to its folder before the service opens it:
 * what a space brings along and no entry makes. `made`: the clock and the IDs it is made with.
 */
export async function newSpace(
  w: ContractWorld & { root: string },
  name: string,
  seed?: (folder: string, checked: CheckedDriver) => void,
  made: Pick<CreateSpaceOptions, "now" | "random"> = {},
): Promise<ReplaySpace> {
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const folder = join(w.root, "s", name);
  createSpace(checked, folder, {
    name: "Mira",
    refPrefix: "M",
    machineId: w.service.ops.machine.id as `m_${string}`,
    ownerLabel: "user",
    ...made,
  });
  seed?.(folder, checked);
  const person = await classSession(w.home, w.path, "cli-interactive");
  try {
    const opened = (await person.call("space/open", { path: folder })) as { space: { id: string } };
    return {
      id: opened.space.id,
      folder,
      close: async () => {
        const closer = await classSession(w.home, w.path, "cli-interactive");
        try {
          await closer.call("space/close", { space: folder });
        } finally {
          closer.close();
        }
      },
    };
  } finally {
    person.close();
  }
}

const AGENT: Caller = { class: "cli-script", env: {} };
export const USER: Caller = { class: "cli-interactive", env: {} };

/** One call: `{name}` in its input is a task an earlier step named; `base` the latest as_of. */
export interface Step {
  op: string;
  input: Record<string, unknown>;
  /** The task this call's answer names, by a name later steps use. */
  as?: string;
  /** The entry this call's answer names (`n2`, `l3`), by a name later steps use. */
  entry?: string;
  /** The page this call's answer names (its `target`), by a name later steps use. */
  page?: string;
  /** The launch this call's answer names (its reference), by a name later steps use. */
  launch?: string;
  /** The change this call's answer names (its `commit`), by a name later steps use. */
  change?: string;
  /** The oldest version this call's answer lists (its seq), by a name later steps use: `{#name}`. */
  version?: string;
  /** This call's request ID, by a name a later step sends it again with (`again`). */
  sent?: string;
  user?: true;
  base?: true;
  /** The base a step named `mark` left: a read from before what came after it. */
  baseOf?: string;
  /** The as_of this call leaves, by a name a later step takes as its base (`baseOf`). */
  mark?: string;
  /** The request ID of an earlier step (its `sent` name), sent again as a client whose reply was lost does. */
  again?: string;
  /** The base of two steps back: a read from before the last change. */
  stale?: true;
  /** Sent twice under one request ID: the second answer is held to the first. */
  retry?: true;
  /**
   * Before it is sent, the person moves a folder of the space's own on disk, from the first to the
   * second, when the first is there and the second is free.
   */
  moved?: readonly [string, string];
  /** What the call must answer: `ok`, or a refusal's code. */
  want?: string;
  /** After the call, the task a step named reads with this title. */
  reads?: { readonly task: string; readonly title: string };
  /** The first task the call's answer names has this title. */
  names?: string;
  /** The call's answer lists this many tasks, each one created. */
  created?: number;
}

interface Session {
  space: string;
  /** The space's own folder, which no folder of a task or a project may be inside. */
  folder: string;
  names: Map<string, string>;
  /** The entries and pages steps named. */
  entries: Map<string, string>;
  /** The versions steps named, by their seqs. */
  versions: Map<string, number>;
  asOf: string | undefined;
  /** The as_of steps marked, by their names. */
  marks: Map<string, string>;
  /** The request IDs steps named, with the as_of each first answered, when it applied. */
  requests: Map<string, { id: string; asOf: string | undefined }>;
  /** How many requests the session sent. */
  count: number;
  /** The as_of after each step. */
  after: (string | undefined)[];
  /** Every task reference an answer named, read after each step. */
  refs: Set<string>;
  /** This sequence's run in its space: request IDs are a space's, across sequences. */
  run: number;
  /** The folders of the space's own that steps named, by their names. */
  dirs: Set<string>;
  /** The request ID of the step being sent. */
  current: string;
}

/** How many sequences each space has run. */
const runs = new Map<string, number>();

/**
 * Where each space's folders are made: steps name them `{dir:name}`, made as named; `{gone:name}`, never
 * made; `{file:name}`, a file; `{root}`, the root of their disk; and `{space}`, the space's own folder.
 */
let foldersRoot = "";

/** The folder steps name `{dir:…}` in, a folder of each space's own under `root`. */
export function foldersUnder(root: string): void {
  foldersRoot = root;
}

/** A space's own folder: its folders, as an answer names them, are `<dir>` and what follows. */
const dirOf = (s: Session): string => join(foldersRoot, s.space);

const filled = (value: unknown, s: Session): unknown => {
  if (typeof value === "string") {
    const version = /^\{#(\w+)\}$/u.exec(value)?.[1];
    if (version !== undefined) return s.versions.get(version) ?? value;
    return value
      .replace(/\{gone:([\w/-]+)\}/gu, (_, name: string) =>
        join(dirOf(s), "gone", ...name.split("/")),
      )
      .replace(/\{file:([\w/-]+)\}/gu, (_, name: string) => {
        const path = join(dirOf(s), ...name.split("/"));
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        writeFileSync(path, "Fixture file\n", { mode: 0o600 });
        return path;
      })
      .replace(/\{root\}/gu, () => parse(dirOf(s)).root)
      .replace(/\{space\}/gu, () => s.folder)
      .replace(/\{dir:([\w/-]+)\}/gu, (_, name: string) => {
        const path = join(dirOf(s), ...name.split("/"));
        mkdirSync(path, { recursive: true, mode: 0o700 });
        s.dirs.add(name);
        return path;
      })
      .replace(
        /\{(\w+)\}/gu,
        (_, name: string) => s.names.get(name) ?? s.entries.get(name) ?? `{${name}}`,
      );
  }
  if (Array.isArray(value)) return value.map((v) => filled(v, s));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, filled(v, s)]));
  }
  return value;
};

/** The owners a folder's marker names, in the order it names them; none without a marker. */
function markerOf(folder: string): unknown {
  try {
    const text = readFileSync(join(folder, FOLDER_MARKER, "owners.json"), "utf8");
    return (JSON.parse(text) as { owners?: unknown }).owners ?? [];
  } catch {
    return [];
  }
}

/**
 * What a click or an agent of the world did: its answer, or the product's refusal, an entry's or
 * the launch's and the run store's by its code. Anything else is the test's own failure, and
 * fails the step.
 */
async function outsideOf(act: () => Promise<Record<string, unknown>>): Promise<Sent> {
  try {
    return { ok: await act() };
  } catch (error) {
    if (error instanceof AppError) return { error: error.toBody() };
    const code = (error as { code?: unknown } | null)?.code;
    if (!(error instanceof Error) || typeof code !== "string") throw error;
    // The stores refuse with an entry's codes.
    return { error: { code: code as ErrorBody["code"], message: error.message, data: {} } };
  }
}

type Sent =
  { ok: Record<string, unknown>; error?: undefined } | { ok?: undefined; error: ErrorBody };

async function send(
  ops: OpsHost,
  s: Session,
  op: string,
  input: Record<string, unknown>,
  caller: Caller,
): Promise<Sent> {
  try {
    const ok = (await opCall(ops, caller, { op, input, space: s.space })) as Record<
      string,
      unknown
    >;
    return { ok };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { error: error.toBody() };
  }
}

/** The targets an answer hands out to read next, at any depth (`read`). */
function readsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(readsIn);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, v]) =>
    k === "read" && typeof v === "string" ? [v] : readsIn(v),
  );
}

/** The task references an answer names, the first first. */
export const refsIn = (answer: unknown): string[] =>
  JSON.stringify(answer ?? {}).match(/\b[A-Z]{1,6}-\d+\b/gu) ?? [];

/**
 * What a step does that is no entry's call: a click or an agent of the test's world, by a name a
 * step gives as its `op`, in the session's space. Its answer is held as an answer is.
 */
export type Outside = Readonly<
  Record<string, (s: Session, input: Record<string, unknown>) => Promise<Record<string, unknown>>>
>;

/** A generated agent of a background run: Node printing Claude's final answer. */
const ANSWERS = `process.stdout.write(JSON.stringify({type:"result",subtype:"success",is_error:false,result:"Found it in the export."})+"\\n")`;

/** The instance a background run of the replay names, for the world's machine.toml. */
export const REPLAY_INSTANCES = instanceToml({
  id: "claude-work",
  target: "claude-cli",
  label: "Claude · work",
  exec: process.execPath,
});

/** The clicks and the agents of the test's world that a step names as its `op`. */
export function worldSteps(w: ContractWorld): Outside {
  /** The world's launches by their references, for the agents they started. */
  const launches = new Map<string, WorldLaunch>();
  return {
    // A background run of a task, started as the service's own call starts one, to its end.
    "world.run": async (s, input) => {
      const read = (await opCall(
        w.service.ops,
        { class: "cli-interactive", env: {} },
        { op: "task.get", input: { task: input["task"] }, space: s.space },
      )) as { task: { id: string } };
      const queued = await w.service.runs.start(
        s.space,
        {
          task: read.task.id,
          instance: "claude-work",
          adapter: "claude-print",
          place: null,
          request: "Look into the export.",
          briefHash: "0a1b2c3d".repeat(8),
          permission: "auto-edit",
          limits: { maxTurns: 50, wallMs: 10 * 60_000, idleMs: 10 * 60_000 },
        },
        // The step's own request ID in its space, as a call's is.
        s.current,
        () => ({
          command: process.execPath,
          args: ["-e", ANSWERS],
          cwd: w.home,
          env: Object.fromEntries(
            Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
          ),
        }),
      );
      const done = await w.service.runs.ended(s.space, queued.id);
      return { queued: queued.state, run: done === undefined ? null : runView(done, null) };
    },
    // The runs of a task as `ttasks run list` shows them.
    "world.runs": async (s, input) => ({
      runs: (await w.service.runs.list(s.space, String(input["task"]))).map(({ run, task }) =>
        runView(run, task),
      ),
    }),
    // Open in a terminal as a real click makes it: dispatched, claimed by its shim, its agent started.
    "world.launch": async (s, input) => {
      // `on`: a project by its path, or "space", in place of a task.
      const on = input["on"];
      const node =
        typeof on !== "string"
          ? undefined
          : on === "space"
            ? s.space
            : (
                (await opCall(w.service.ops, USER, {
                  op: "page.read",
                  input: { target: on },
                  space: s.space,
                })) as { id: string }
              ).id;
      const made = await w.launch(node ?? String(input["task"]), { space: s.space });
      launches.set(made.reference, made);
      return { launch: { reference: made.reference, instance: made.instance } };
    },
    // The agent a launch started, through its app's bridge: it binds by its ticket, and each of
    // `calls` is one of its tools, with what it answered as the agent reads it.
    "world.agent": async (s, input) => {
      const launch = launches.get(String(input["launch"]));
      // A sequence may name a launch no step of it made: there is no agent to start.
      if (launch === undefined) return { binding: null, said: [] };
      const agent = await bridge(w, launchContext(s.space, launch));
      try {
        const said: string[] = [];
        const calls = input["calls"] as [string, Record<string, unknown>][];
        for (const [k, [op, given]] of calls.entries()) {
          // A write goes under a request ID of the step's own, one per call.
          const id = `${s.current}-${String(k)}`;
          const args = findEntry(op)?.kind === "write" ? { ...given, request_id: id } : given;
          said.push(
            await agent.call(op, args as never).catch((error: unknown) => {
              if (error instanceof Refused) return `refused: ${error.refusal.code}`;
              throw error;
            }),
          );
        }
        return { binding: agent.binding, said };
      } finally {
        await agent.close();
      }
    },
  };
}

/** What a person or an agent meets of a step: its status, a refusal's code, and what it said. */
export interface Answer {
  status: string;
  code?: string;
  said?: unknown;
}

/** One space of the service: each step said to it, and what its reader then sees. */
export interface Side {
  open(): Session;
  step(session: Session, step: Step): Promise<Answer>;
  seen(session: Session): Promise<Record<string, unknown>>;
}

/** An answer or a refusal given again under its request ID, whole, without the replay's flag. */
const plain = (sent: Sent): unknown => {
  if (sent.ok === undefined) {
    const data: Record<string, unknown> = { ...sent.error.data };
    delete data["replayed"];
    return { error: { ...sent.error, data } };
  }
  const rest = { ...sent.ok };
  delete rest["replayed"];
  return rest;
};

export const backend = (
  ops: OpsHost,
  space: () => string,
  outside: Outside = {},
  folder: () => string = () => "",
): Side => ({
  open: () => ({
    space: space(),
    folder: folder(),
    names: new Map(),
    entries: new Map(),
    versions: new Map(),
    asOf: undefined,
    marks: new Map(),
    requests: new Map(),
    count: 0,
    after: [],
    refs: new Set(),
    dirs: new Set(),
    current: "",
    run: (() => {
      const n = (runs.get(space()) ?? 0) + 1;
      runs.set(space(), n);
      return n;
    })(),
  }),
  step: async (s, step) => {
    const first = step.again === undefined ? undefined : s.requests.get(step.again);
    s.count += 1;
    const id = first?.id ?? `replay-${String(s.run)}-request-${String(s.count).padStart(6, "0")}`;
    s.current = id;
    if (step.moved !== undefined) {
      const [from, to] = step.moved.map((name) => join(dirOf(s), ...name.split("/"))) as [
        string,
        string,
      ];
      // A folder that is there moves to a place that is free; else the person moved nothing.
      if (existsSync(from) && !existsSync(to)) {
        renameSync(from, to);
        // What was inside it is inside the new one: its markers are read there too.
        const [was, now] = step.moved;
        for (const name of [...s.dirs]) {
          if (name.startsWith(`${was}/`)) s.dirs.add(`${now}${name.slice(was.length)}`);
        }
      }
      s.dirs.add(step.moved[1]);
    }
    const write = findEntry(step.op)?.kind === "write";
    const was = s.asOf;
    const input = {
      ...(filled(step.input, s) as Record<string, unknown>),
      ...(findEntry(step.op)?.kind === "read" ? {} : { request_id: id }),
      ...(step.base === true && s.asOf !== undefined ? { base: s.asOf } : {}),
      ...(step.baseOf === undefined ? {} : { base: s.marks.get(step.baseOf) }),
      ...(step.stale === true && s.after.length > 1 ? { base: s.after[s.after.length - 2] } : {}),
    };
    const caller = step.user === true ? USER : AGENT;
    const world = outside[step.op];
    const got: Sent =
      world === undefined
        ? await send(ops, s, step.op, input, caller)
        : await outsideOf(() => world(s, filled(step.input, s) as Record<string, unknown>));
    if (got.ok !== undefined) {
      const parsed = findEntry(step.op)?.output.safeParse(got.ok);
      expect(parsed?.error?.issues, `${step.op} answers by its contract`).toBeUndefined();
    }
    // A first send whose writer answered after its deadline is answered from its receipt, marked
    // replayed: that says how busy the machine was.
    if (first === undefined && got.ok !== undefined) delete got.ok["replayed"];
    const asOf = got.ok?.["as_of"];
    // A write that committed is answered from its receipt when it is sent again, and says so; a
    // preview or a write that changed nothing commits nothing to answer from.
    const committed =
      write && step.input["dry_run"] !== true && typeof asOf === "string" && asOf !== was;
    if (step.retry === true) {
      // A lost reply: the same request again is answered as it was decided, at that commit.
      const again = await send(ops, s, step.op, input, caller);
      expect(plain(again), `a retry of ${step.op}`).toEqual(plain(got));
      if (committed) {
        expect(again.ok?.["replayed"], `a retry of ${step.op} says it is one`).toBe(true);
      }
    }
    if (first !== undefined && first.asOf !== undefined && got.ok !== undefined) {
      // A request sent again later is answered as it was decided, at that commit, and says so.
      expect(got.ok["replayed"], `${step.op} sent again`).toBe(true);
      expect(asOf, `${step.op} sent again, its as_of`).toBe(first.asOf);
    }
    if (typeof asOf === "string") s.asOf = asOf;
    s.after.push(s.asOf);
    if (step.mark !== undefined && s.asOf !== undefined) s.marks.set(step.mark, s.asOf);
    if (step.sent !== undefined) {
      s.requests.set(step.sent, {
        id,
        asOf: committed ? asOf : undefined,
      });
    }
    if (got.ok === undefined) return { status: "error", code: got.error.code, said: got.error };
    const refs = refsIn(got.ok);
    for (const ref of refs) s.refs.add(ref);
    if (step.as !== undefined && refs[0] !== undefined) s.names.set(step.as, refs[0]);
    const entry = got.ok["entry"] ?? got.ok["note"];
    if (step.entry !== undefined && typeof entry === "string") s.entries.set(step.entry, entry);
    const target = got.ok["target"];
    if (step.page !== undefined && typeof target === "string") s.entries.set(step.page, target);
    const commit = got.ok["commit"];
    if (step.change !== undefined && typeof commit === "string") s.entries.set(step.change, commit);
    const listed = got.ok["versions"];
    const oldest = Array.isArray(listed) ? (listed.at(-1) as { seq?: unknown }) : undefined;
    if (step.version !== undefined && typeof oldest?.seq === "number") {
      s.versions.set(step.version, oldest.seq);
    }
    const launched = (got.ok["launch"] as { reference?: unknown } | undefined)?.reference;
    if (step.launch !== undefined && typeof launched === "string") {
      s.entries.set(step.launch, launched);
    }
    return { status: "ok", said: got.ok };
  },
  seen: async (s) => {
    const seen: Record<string, unknown> = {};
    const targets = new Set<string>();
    // A task a step named is keyed by that name; the rest by their references.
    const names = new Map([...s.names].map(([name, ref]) => [ref, name]));
    for (const ref of s.refs) {
      const read = await send(ops, s, "task.get", { task: ref }, USER);
      for (const target of readsIn(read.ok)) targets.add(target);
      seen[names.get(ref) ?? ref] = read.ok ?? { error: read.error };
    }
    // Every node a read hands out to read next (a trail's `read`) is followed as it was given.
    for (const target of targets) {
      const read = await send(ops, s, "page.read", { target }, USER);
      seen[`read ${target}`] = read.ok ?? { error: read.error };
    }
    // The marker each folder a step named has on disk: whose folder the service says it is.
    for (const name of [...s.dirs].sort()) {
      seen[`marker ${name}`] = markerOf(join(dirOf(s), ...name.split("/")));
    }
    return seen;
  },
});

/** A run whose clock the test moves: the host its calls go to, and a tick before each step. */
export interface Pinned {
  readonly ops?: OpsHost;
  readonly beforeStep?: (i: number) => void;
  /** What a step leaves going on in the background, ended before the next step moves the clock. */
  readonly afterStep?: (step: Step) => Promise<void>;
}

/** What a step answered and what a reader saw after it. */
export interface Played {
  readonly step: Step;
  readonly answer: Answer;
  readonly seen: Record<string, unknown>;
}

/** Keys whose number counts the space's own commits, and keys of a time. */
const COUNTED = new Set(["version", "seq", "restored_from", "touched"]);
const TIMED = /(?:^|_)(?:at|since)$/u;

/**
 * What a reader sees, without what every new commit gives anew: its as_of, the versions and seqs it
 * counts, the times the clock gave, the IDs of commits, and a digest's list of the task's changes,
 * to which an Undo and a Redo add.
 */
const content = (seen: unknown): string =>
  JSON.stringify(seen, function (this: Record<string, unknown>, key, value: unknown) {
    if (key === "changes" && this["view"] === "digest") return undefined;
    if (typeof value === "number" && (COUNTED.has(key) || TIMED.test(key))) return "<n>";
    if (key === "as_of" || key === "cursor") return "<as_of>";
    if (typeof value !== "string") return value;
    return value
      .replace(/\b\d+\.\d+\.[0-9a-z]{8,}\b/gu, "<as_of>")
      .replace(/\b\d{4}-\d\d-\d\dT[\d:.]+Z\b/gu, "<at>")
      .replace(/\bop_[0-9a-z]{26}\b/gu, "<op>");
  });

/** The title the task a step named reads with in `seen`. */
const titleIn = (seen: Record<string, unknown>, task: string): unknown =>
  (seen[task] as { task?: { title?: unknown } } | undefined)?.task?.title;

/**
 * Plays `steps` on `space` and returns what each answered and what a reader saw after it. After
 * every step the tree's own checks find nothing wrong: its history plays back to its rows, and its
 * search index is a rebuild's, and the readable files take the step in one pass. A refused call
 * leaves what a reader sees as it was; an edited title reads back; a Redo right after an Undo gives
 * back what the Undo took; and a step's own expectations hold (`want`, `reads`, `names`). Once the
 * steps are done, the readable files are a fresh render of the space.
 */
export async function play(
  w: ContractWorld,
  space: ReplaySpace,
  steps: readonly Step[],
  outside: Outside = {},
  pinned: Pinned = {},
): Promise<Played[]> {
  const side = backend(
    pinned.ops ?? w.service.ops,
    () => space.id,
    outside,
    () => space.folder,
  );
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const conn = openSpaceConnection(checked, join(space.folder, DATABASE_FILE), "reader");
  const machine = w.service.ops.machine.id;
  const view = join(space.folder, "replay-view");
  const files = new FilesProjector({
    conn,
    machine,
    dir: view,
    spaceFolder: space.folder,
    record: join(space.folder, "replay-files.json"),
    timeZone: "UTC",
  });
  const session = side.open();
  const out: Played[] = [];
  try {
    let before = await side.seen(session);
    let beforeUndo: Record<string, unknown> | undefined;
    for (const [i, step] of steps.entries()) {
      const at = `step ${String(i + 1)}: ${JSON.stringify(step).slice(0, 200)}`;
      pinned.beforeStep?.(i);
      const answer = await side.step(session, step);
      await pinned.afterStep?.(step);
      const seen = await side.seen(session);
      expect(treeHistoryProblems(conn), `${at}, the tree's checks`).toEqual([]);
      expect(files.pass().failed, `${at}, the files' pass`).toBe(0);
      if (step.want !== undefined) expect(answer.code ?? answer.status, at).toBe(step.want);
      if (step.reads !== undefined) {
        expect(titleIn(seen, step.reads.task), `${at}, the title`).toBe(step.reads.title);
      }
      if (step.names !== undefined) {
        const named = (answer.said as { tasks?: { title?: unknown }[] }).tasks?.[0]?.title;
        expect(named, `${at}, the task it names`).toBe(step.names);
      }
      if (step.created !== undefined) {
        const tasks = (answer.said as { tasks?: { result?: unknown }[] } | undefined)?.tasks ?? [];
        expect(
          tasks.map((t) => t.result),
          `${at}, the tasks it made`,
        ).toEqual(Array<string>(step.created).fill("created"));
      }
      const said = (answer.said ?? {}) as Record<string, unknown>;
      const result = answer.status === "ok" ? said["result"] : undefined;
      // An edited title reads back.
      const edit = step.input["set"] as { title?: unknown } | undefined;
      const task = /^\{(\w+)\}$/u.exec(String(step.input["task"]))?.[1];
      if (step.op === "task.update" && result === "updated" && task !== undefined) {
        if (typeof edit?.title === "string") {
          expect(titleIn(seen, task), `${at}, the title`).toBe(edit.title);
        }
      }
      // A folder the person moved before the call is theirs, whatever the call answers.
      if (
        answer.status === "error" &&
        findEntry(step.op) !== undefined &&
        step.moved === undefined
      ) {
        // An agent's first call registers it, a commit of its own: the as_of may move on. A folder
        // the call names is made for it, and its marker read from then on.
        const was = Object.keys(before);
        const kept = Object.fromEntries(Object.entries(seen).filter(([key]) => was.includes(key)));
        expect(content(kept), `${at}, refused, changes nothing a reader sees`).toBe(
          content(before),
        );
      }
      if (step.op === "history.redo" && beforeUndo !== undefined && result === "redone") {
        expect(content(seen), `${at}, a Redo gives back what the Undo took`).toBe(
          content(beforeUndo),
        );
      }
      beforeUndo = step.op === "history.undo" && result === "undone" ? before : undefined;
      out.push({ step, answer, seen });
      before = seen;
    }
    const want = renderTree(readFiles(conn, machine), "UTC");
    const have = filesBelow(view);
    const differs = [
      ...[...want].filter(([path, text]) => have.get(path) !== text).map(([path]) => path),
      ...[...have.keys()].filter((path) => !want.has(path)),
    ];
    expect(differs, "the readable files are a fresh render").toEqual([]);
    return out;
  } finally {
    conn.close();
  }
}

/** IDs from `name` and a count: the same for one name every run, others for another name. */
export function seeded(name: string): (bytes: Uint8Array) => void {
  let state = 7;
  for (let i = 0; i < name.length; i += 1)
    state = (Math.imul(state, 31) + name.charCodeAt(i)) >>> 0;
  return (bytes) => {
    for (let i = 0; i < bytes.length; i += 1) {
      state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
      bytes[i] = state >>> 24;
    }
  };
}
