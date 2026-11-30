// The replay's machinery (piece iii): one call as a step, said to a service that serves a space on
// today's writer and a tree space, and what a reader then sees, compared by the strict helper
// (storage's both-helpers.ts). Each space numbers its own IDs, references, as_of and versions, so
// both are compared by their relations: each value becomes a token in order of first appearance,
// and a value that comes back gets its token again. Times the clock gave are left out of that, as
// two commits in one millisecond are chance; a retry is held to the as_of its first answer gave, in
// each space.
// Fixture text only.
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { expect } from "vitest";
import { FOLDER_MARKER } from "@ttasks/brand";
import { AppError, findEntry, type ErrorBody } from "@ttasks/contracts";
import {
  CheckedDriver,
  createSpace,
  isLaunchRef,
  loadDriver,
  DEFAULT_DRIVER,
} from "@ttasks/storage";
import type { Side } from "../../storage/test/both-helpers.ts";
import { createSpaceAt, STEPS_0_6 } from "../../storage/test/revisions.ts";
import { workerWithSteps } from "../../storage/test/worker-helpers.ts";

export type { Side };
import { lookPatience } from "../src/ops/folders.ts";
import { opCall, type Caller, type OpsHost } from "../src/ops/index.ts";
import { runView } from "../src/runs/verbs.ts";
import { bridge, launchContext, Refused } from "./agents.ts";
import type { ContractWorld, WorldLaunch } from "./contract/suite.ts";
import { instanceToml } from "./harness.ts";
import { classSession } from "./ops-helpers.ts";

// The replay compares what two backends answer, not how fast this machine's disk does: a look at
// a folder gets the time it needs, so a loaded machine refuses a folder that is fine on neither.
lookPatience(60);

/**
 * A new space of each backend in the world's service, named and prefixed alike, so what one
 * shows of itself (its name, its prefix) is the other's too. The world's service serves today's
 * storage through todaysWorker. `close` closes both, with their
 * workers: a run of many sequences holds only the spaces of the one it runs. `seed` writes to the
 * tree space's folder before the service opens it: what a space brings along and no entry makes.
 */
export async function newSpaces(
  w: ContractWorld & { root: string },
  name: string,
  seed?: (folder: string, checked: CheckedDriver) => void,
): Promise<{ today: string; tree: string; close(): Promise<void> }> {
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const person = await classSession(w.home, w.path, "cli-interactive");
  try {
    const folders: string[] = [];
    const open = async (tree: boolean) => {
      const folder = join(w.root, "s", `${name}-${tree ? "tree" : "today"}`);
      folders.push(folder);
      const options = {
        name: "Mira",
        refPrefix: "M",
        machineId: w.service.ops.machine.id as `m_${string}`,
        ownerLabel: "user",
      };
      if (tree) createSpace(checked, folder, options);
      else createSpaceAt(checked, folder, options, STEPS_0_6);
      if (tree) seed?.(folder, checked);
      const opened = (await person.call("space/open", { path: folder })) as {
        space: { id: string };
      };
      return opened.space.id;
    };
    const today = await open(false);
    const tree = await open(true);
    return {
      today,
      tree,
      close: async () => {
        const closer = await classSession(w.home, w.path, "cli-interactive");
        try {
          for (const folder of folders) await closer.call("space/close", { space: folder });
        } finally {
          closer.close();
        }
      },
    };
  } finally {
    person.close();
  }
}

/**
 * The storage worker of the replay's world: it serves today's storage (the 0.6 chain) beside tree
 * spaces, for the replay's old side alone. Every other service opens tree spaces only.
 */
export const todaysWorker = () => workerWithSteps("0.6");

export const AGENT: Caller = { class: "cli-script", env: {} };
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
  /** The project this call's answer names (its `group`'s ID), by a name later steps use. */
  group?: string;
  /** The launch this call's answer names (its reference), by a name later steps use. */
  launch?: string;
  /** The change this call's answer names (its `commit`), by a name later steps use. */
  change?: string;
  /** The oldest version this call's answer lists (its seq), by a name later steps use: `{#name}`. */
  version?: string;
  user?: true;
  base?: true;
  /** A stale base: the as_of after that earlier step (1 is the first). */
  baseFrom?: number;
  /** The request ID of an earlier step, sent again as a client whose reply was lost does. */
  again?: number;
  /** The base of two steps back: a read from before the last change. */
  stale?: true;
  /** Sent twice under one request ID: the second answer is held to the first, in each space. */
  retry?: true;
  /**
   * Before it is sent, the person moves a folder of the space's own on disk, from the first to the
   * second, when the first is there and the second is free.
   */
  moved?: readonly [string, string];
}

export interface Session {
  space: string;
  names: Map<string, string>;
  /** The entries and pages steps named. */
  entries: Map<string, string>;
  /** The versions steps named, by their seqs. */
  versions: Map<string, number>;
  asOf: string | undefined;
  ids: Map<string, string>;
  sent: string[];
  /** The as_of after each step. */
  after: (string | undefined)[];
  /** The as_of each step's own answer gave. */
  answered: (string | undefined)[];
  /** Every task reference an answer named, read after each step. */
  refs: Set<string>;
  /** How many tokens of each kind the space has given. */
  counts: Map<string, number>;
  /** This sequence's run in its space: request IDs are a space's, across sequences. */
  run: number;
  /** The folders of the space's own that steps named, by their names. */
  dirs: Set<string>;
}

/** How many sequences each space has run. */
const runs = new Map<string, number>();

/** `value`'s token in this space: the same value, the same token. */
export function token(s: Session, kind: string, value: string): string {
  const key = `${kind}:${value}`;
  let found = s.ids.get(key);
  if (found === undefined) {
    // Each kind counts its own, so one kind's coincidence never shifts another's numbers.
    const n = (s.counts.get(kind) ?? 0) + 1;
    s.counts.set(kind, n);
    found = `<${kind}${String(n)}>`;
    s.ids.set(key, found);
  }
  return found;
}

/**
 * A time before this is one a step gave, of work done earlier, and compares as itself; a later one
 * is the clock's, `<at>`.
 */
const GIVEN_BEFORE = Date.parse("2026-01-01T00:00:00Z");
const atOf = (ms: number, as: string): string => (ms < GIVEN_BEFORE ? as : "<at>");

/** An entry's reference is its task's own: `n2` of one task is not `n2` of another. */
const ENTRY = /^[nl][1-9]\d{0,5}$/u;

/** A node read's fields only a tree has: its open tasks and its archive. */
const TREE_NODE_FIELDS = new Set(["open_tasks", "archived", "archived_in"]);

/** The two forms of the warning a tree gives a task filed in or below an archived project. */
const ARCHIVED_FILING =
  /^tasks\.\d+: filed (?:in|below) archived project p_[0-9a-z]{26}; the task is open and found as any other$/u;

/**
 * A mark: what only a tree says is left out of both sides, by name. Its get_task names the level
 * its folder comes from and the folders above it as hints (`folder.level`, `other_folders`); its
 * read of a node counts the open tasks and says it is archived (TREE_NODE_FIELDS); its Trash and
 * restore receipts count the steps and pages that went along (`along`); its filing in an archived
 * project warns (ARCHIVED_FILING). S2.tree.folders and S2.tree.reads-on hold the tree's.
 */
function withoutTreeOnly(value: object): object {
  const row = value as Record<string, unknown>;
  const node = row["view"] === "node";
  const receipt = Array.isArray(row["moved"]) && typeof row["result"] === "string";
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value) as [string, unknown][]) {
    if (k === "other_folders" || (node && TREE_NODE_FIELDS.has(k)) || (receipt && k === "along")) {
      continue;
    }
    if (k === "warnings" && Array.isArray(v)) {
      out[k] = v.filter((w) => typeof w !== "string" || !ARCHIVED_FILING.test(w));
      continue;
    }
    if (k !== "folder" || typeof v !== "object" || v === null) {
      out[k] = v;
      continue;
    }
    const own: Record<string, unknown> = {};
    for (const [f, x] of Object.entries(v) as [string, unknown][]) if (f !== "level") own[f] = x;
    out[k] = own;
  }
  return out;
}

/** Each space's own IDs, references, as_of and versions as tokens; its times left out. */
export function normal(value: unknown, s: Session, task = ""): unknown {
  if (typeof value === "string") {
    // An entry's number is its space's own: the tree numbers a task's notes and log in one thread.
    if (ENTRY.test(value)) return token(s, "e", `${task}|${value}`);
    return (
      inDir(value, s)
        .replace(/\b\d+\.\d+\.[0-9a-z]{8,}\b/gu, (asOf) => token(s, "as_of", asOf))
        .replace(/\b\d{4}-\d\d-\d\dT[\d:.]+Z\b/gu, (at) => atOf(Date.parse(at), at))
        .replace(/\b(?:[a-z]{1,3}_[0-9a-z]{26}|[A-Z]{1,6}-\d+)\b/gu, (id) => token(s, "", id))
        // A launch's reference is random: its check character tells it from a word.
        .replace(/\bL[0-9A-HJKMNP-TV-Z]{5}\b/gu, (ref) =>
          isLaunchRef(ref) ? token(s, "launch", ref) : ref,
        )
        // An instance the test's world made for one launch, and its click, are numbered across
        // the world's spaces.
        .replace(/\bcontract-(agent|launch)-\d+\b/gu, (name, kind: string) => token(s, kind, name))
        // A context pack's markers carry a random mark, so no task text can close one.
        .replace(/\bttasks-data [0-9A-Z]{4}\b/gu, "ttasks-data <mark>")
        // A system commit's request ID ends in a random part of its own.
        .replace(/\b(register-[a-z]+)-[0-9a-z]{26}\b/gu, (_, name: string) => `${name}-<random>`)
        // A launch's or a run's move is sent under a random request ID, never repeated.
        .replace(/\blaunch-[0-9a-z]{26}\b/gu, "launch-<random>")
    );
  }
  if (Array.isArray(value)) return value.map((v) => normal(v, s, task));
  if (typeof value === "object" && value !== null) {
    // What an answer says of one task is that task's: its entries are numbered in it.
    const own = (value as Record<string, unknown>)["task"];
    const named =
      typeof own === "string" ? own : (own as { ref?: unknown } | null | undefined)?.ref;
    const scope = typeof named === "string" ? named : task;
    // A batch's coverage is in commit seqs.
    const batch = (value as Record<string, unknown>)["type"] === "batch";
    // A version and a seq count the space's own commits; a time in milliseconds is a time.
    return Object.fromEntries(
      Object.entries(withoutTreeOnly(value)).map(([k, v]) => [
        k,
        (k === "version" ||
          k === "seq" ||
          k === "restored_from" ||
          k === "touched" ||
          (batch && (k === "from" || k === "through"))) &&
        typeof v === "number"
          ? token(s, "v", String(v))
          : /(?:^|_)(?:at|since)$/u.test(k) && typeof v === "number"
            ? atOf(v, new Date(v).toISOString())
            : k === "at" && typeof v === "object" && v !== null
              ? // A launch's instants, by the state it entered at each.
                Object.fromEntries(Object.keys(v as object).map((state) => [state, "<at>"]))
              : k === "cursor" && typeof v === "string"
                ? // A list's cursor: a commit number or a time of the space's own, then the number
                  // of a task's reference (every space of the replay has the prefix M) or an ID.
                  normal(
                    v
                      .replace(/^\d+/u, (n) => token(s, "v", n))
                      .replace(/\.(\d+)$/u, (_, n: string) => `.${token(s, "", `M-${n}`)}`),
                    s,
                    scope,
                  )
                : k === "what" && typeof v === "string"
                  ? // A history line names the entries its commit added.
                    v.replace(/\b[nl][1-9]\d{0,5}\b/gu, (e) => token(s, "e", `${scope}|${e}`))
                  : normal(v, s, scope),
      ]),
    );
  }
  return value;
}

type Listed = {
  name: string;
  path?: string;
  archived?: true;
  archived_in?: string;
  projects?: Listed[];
};

/**
 * organize as both backends answer it. Its list is each storage's own (areas with their projects;
 * a tree's projects, each with its path): a list is compared by the paths it holds, each with
 * whether it is archived and the archived level it is in, and a write by what it did, without the
 * list after it. A list of one project (`path` with a slash) holds today's area only around it.
 */
function organized(
  op: string,
  ok: Record<string, unknown>,
  input: Record<string, unknown>,
): Record<string, unknown> {
  if (op !== "group.manage") return ok;
  const own = new Set(["areas", "projects", "total_areas", "total_projects", "cursor"]);
  const said = Object.fromEntries(Object.entries(ok).filter(([key]) => !own.has(key)));
  if (ok["action"] !== "list") return said;
  const marked = (path: string, row: Listed, archivedIn: string | undefined) =>
    `${path}${row.archived === true ? " (archived)" : ""}` +
    (archivedIn === undefined ? "" : ` (in archived ${archivedIn})`);
  const one = typeof input["path"] === "string" && input["path"].includes("/");
  const areas = (ok["areas"] ?? []) as Listed[];
  const projects = (ok["projects"] ?? []) as Listed[];
  const paths = [
    ...areas.flatMap((a) => [
      ...(one ? [] : [marked(a.name, a, undefined)]),
      ...(a.projects ?? []).map((p) =>
        marked(`${a.name}/${p.name}`, p, a.archived === true ? a.name : undefined),
      ),
    ]),
    ...projects.map((p) => marked(p.path ?? p.name, p, p.archived_in)),
  ];
  return { ...said, paths };
}

/** Where each space's folders are made: steps name them `{dir:name}`. */
let foldersRoot = "";

/** The folder steps name `{dir:…}` in, a folder of each space's own under `root`. */
export function foldersUnder(root: string): void {
  foldersRoot = root;
}

/** A space's own folder: its folders, as an answer names them, are `<dir>` and what follows. */
const dirOf = (s: Session): string => join(foldersRoot, s.space);

/** A path in the space's own folder as `<dir>` and what follows, however an answer spells home. */
function inDir(value: string, s: Session): string {
  if (foldersRoot === "") return value;
  const mark = join(basename(foldersRoot), s.space);
  const at = value.indexOf(mark);
  return at < 0 ? value : `<dir>${value.slice(at + mark.length)}`;
}

const filled = (value: unknown, s: Session): unknown => {
  if (typeof value === "string") {
    const version = /^\{#(\w+)\}$/u.exec(value)?.[1];
    if (version !== undefined) return s.versions.get(version) ?? value;
    return value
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

/** What a click or an agent of the world did: its answer, or its refusal as an error's body. */
async function outsideOf(act: () => Promise<Record<string, unknown>>): Promise<Sent> {
  try {
    return { ok: await act() };
  } catch (error) {
    if (error instanceof AppError) return { error: error.toBody() };
    if (!(error instanceof Error)) throw error;
    // A refusal of the launch or the run store, by its name: no entry's error.
    return { error: { code: "internal", message: error.name, data: {} } };
  }
}

export type Sent =
  { ok: Record<string, unknown>; error?: undefined } | { ok?: undefined; error: ErrorBody };

export async function send(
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
export function readsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(readsIn);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, v]) =>
    k === "read" && typeof v === "string" ? [v] : readsIn(v),
  );
}

/** The task references an answer names, the first first. */
export const refsIn = (answer: unknown): string[] =>
  JSON.stringify(answer ?? {}).match(/\b[A-Z]{1,6}-\d+\b/gu) ?? [];

/** One backend: the steps sent to its space, and the tasks they named read after each. */
/**
 * What a step does that is no entry's call: a click or an agent of the test's world, by a name a
 * step gives as its `op`, in the session's space. What it answers is compared as an answer is.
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
        s.sent[s.sent.length - 1] ?? "",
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
    // `ttasks run` of a task with the machine's own instance, to its end: the instance's command is
    // no agent, so the run fails as it would on any machine without that app.
    "world.queue": async (s, input) => {
      const queued = await w.service.runs.queueTask(s.space, {
        task: String(input["task"]),
        request: typeof input["request"] === "string" ? input["request"] : null,
        requestId: s.sent[s.sent.length - 1] ?? "",
      });
      const done = await w.service.runs.ended(s.space, queued.id);
      const { state, reason } = done ?? queued;
      return { queued: queued.state, run: { id: queued.id, state, reason } };
    },
    // The runs of a task as `ttasks run list` shows them.
    "world.runs": async (s, input) => ({
      runs: (await w.service.runs.list(s.space, String(input["task"]))).map(({ run, task }) =>
        runView(run, task),
      ),
    }),
    // Open in a terminal as a real click makes it: dispatched, claimed by its shim, its agent started.
    "world.launch": async (s, input) => {
      const made = await w.launch(String(input["task"]), { space: s.space });
      launches.set(made.reference, made);
      return { launch: { reference: made.reference, instance: made.instance } };
    },
    // The agent a launch started, through its app's bridge: it binds by its ticket, and each of
    // `calls` is one of its tools, with what it answered as the agent reads it.
    "world.agent": async (s, input) => {
      const launch = launches.get(String(input["launch"]));
      if (launch === undefined) throw new Error("NoSuchLaunch");
      const agent = await bridge(w, launchContext(s.space, launch));
      try {
        const said: string[] = [];
        const calls = input["calls"] as [string, Record<string, unknown>][];
        for (const [k, [op, given]] of calls.entries()) {
          // A write goes under a request ID of the step's own, one per call.
          const id = `${s.sent[s.sent.length - 1] ?? ""}-${String(k)}`;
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

export const backend = (
  ops: OpsHost,
  space: () => string,
  outside: Outside = {},
): Side<Step, Session> => ({
  open: () =>
    Promise.resolve({
      space: space(),
      names: new Map(),
      entries: new Map(),
      versions: new Map(),
      asOf: undefined,
      ids: new Map(),
      counts: new Map(),
      sent: [],
      after: [],
      answered: [],
      refs: new Set(),
      dirs: new Set(),
      run: (() => {
        const n = (runs.get(space()) ?? 0) + 1;
        runs.set(space(), n);
        return n;
      })(),
    }),
  step: async (s, step) => {
    const id =
      step.again === undefined
        ? `replay-${String(s.run)}-request-${String(s.sent.length + 1).padStart(6, "0")}`
        : (s.sent[step.again - 1] ?? "");
    s.sent.push(id);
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
    const input = {
      ...(filled(step.input, s) as Record<string, unknown>),
      // A read takes no request ID.
      ...(findEntry(step.op)?.kind === "read" ? {} : { request_id: id }),
      ...(step.base === true && s.asOf !== undefined ? { base: s.asOf } : {}),
      ...(step.baseFrom === undefined ? {} : { base: s.after[step.baseFrom - 1] }),
      ...(step.stale === true && s.after.length > 1 ? { base: s.after[s.after.length - 2] } : {}),
    };
    const caller = step.user === true ? USER : AGENT;
    const world = outside[step.op];
    const got: Sent =
      world === undefined
        ? await send(ops, s, step.op, input, caller)
        : await outsideOf(() => world(s, filled(step.input, s) as Record<string, unknown>));
    // An answer is its entry's: IDs compare as tokens, so their forms are held here.
    if (got.ok !== undefined) {
      const parsed = findEntry(step.op)?.output.safeParse(got.ok);
      expect(parsed?.error?.issues, `${step.op} answers by its contract`).toBeUndefined();
    }
    // A first send whose writer answered after its deadline is answered from its receipt, marked
    // replayed: that says how busy the machine was, and nothing of either storage.
    if (step.again === undefined && got.ok !== undefined) delete got.ok["replayed"];
    if (step.retry === true) {
      // A lost reply: the same request again is answered as it was decided, at that commit.
      const again = await send(ops, s, step.op, input, caller);
      const plain = (sent: Sent) => {
        if (sent.ok === undefined) return { error: sent.error.code };
        const rest = { ...sent.ok };
        delete rest["replayed"];
        return rest;
      };
      expect(plain(again), `a retry of ${step.op}`).toEqual(plain(got));
    }
    s.after.push(undefined);
    s.answered.push(undefined);
    if (got.ok !== undefined) {
      const asOf = (got.ok as { as_of?: unknown }).as_of;
      if (typeof asOf === "string") s.asOf = asOf;
      s.after[s.after.length - 1] = s.asOf;
      s.answered[s.answered.length - 1] = typeof asOf === "string" ? asOf : undefined;
      // A retry is answered as its request was decided: at that commit, in this space too.
      const first = step.again === undefined ? undefined : s.answered[step.again - 1];
      if (first !== undefined && got.ok["replayed"] === true) {
        expect(asOf, `a retry of step ${String(step.again)}`).toBe(first);
      }
      const refs = refsIn(got.ok);
      for (const ref of refs) s.refs.add(ref);
      if (step.as !== undefined && refs[0] !== undefined) s.names.set(step.as, refs[0]);
      const entry = got.ok["entry"] ?? got.ok["note"];
      if (step.entry !== undefined && typeof entry === "string") s.entries.set(step.entry, entry);
      const target = got.ok["target"];
      if (step.page !== undefined && typeof target === "string") s.entries.set(step.page, target);
      const group = (got.ok["group"] as { id?: unknown } | undefined)?.id;
      if (step.group !== undefined && typeof group === "string") s.entries.set(step.group, group);
      const commit = got.ok["commit"];
      if (step.change !== undefined && typeof commit === "string") {
        s.entries.set(step.change, commit);
      }
      const listed = got.ok["versions"];
      const oldest = Array.isArray(listed) ? (listed.at(-1) as { seq?: unknown }) : undefined;
      if (step.version !== undefined && typeof oldest?.seq === "number") {
        s.versions.set(step.version, oldest.seq);
      }
      const launched = (got.ok["launch"] as { reference?: unknown } | undefined)?.reference;
      if (step.launch !== undefined && typeof launched === "string") {
        s.entries.set(step.launch, launched);
      }
      return { status: "ok", said: normal(organized(step.op, got.ok, input), s) };
    }
    return { status: "error", code: got.error.code, said: normal(got.error, s) };
  },
  seen: async (s) => {
    const seen: Record<string, unknown> = {};
    const targets = new Set<string>();
    // A task a step named is keyed by that name, so a mark can name it; the rest by token.
    const names = new Map([...s.names].map(([name, ref]) => [ref, name]));
    for (const ref of s.refs) {
      const read = await send(ops, s, "task.get", { task: ref }, USER);
      for (const target of readsIn(read.ok)) targets.add(target);
      seen[names.get(ref) ?? token(s, "", ref)] = normal(
        read.ok ?? { error: read.error.code },
        s,
        ref,
      );
    }
    // Every node a read hands out to read next (a trail's `read`) is followed as it was given,
    // keyed by its title.
    for (const target of targets) {
      const read = await send(ops, s, "page.read", { target }, USER);
      const title = read.ok?.["title"];
      const key = typeof title === "string" ? title : String(normal(target, s));
      seen[`read ${key}`] = normal(read.ok ?? { error: read.error.code }, s);
    }
    // The marker each folder a step named has on disk: whose folder the service says it is.
    for (const name of [...s.dirs].sort()) {
      seen[`marker ${name}`] = normal(markerOf(join(dirOf(s), ...name.split("/"))), s);
    }
    return seen;
  },
  close: () => undefined,
});
