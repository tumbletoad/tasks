// A tree space served in this thread, for the tests of the request path that set a space up as they
// need it: the tree's writer, and a reader on a connection of its own that cannot write, handed to
// the handlers as the service hands them a space's worker handles, with a clock the test sets. A test reaches a state by the
// service's own calls, by the tree's commands, or by a request of operations as the service's own
// stores send one (the launch and run stores do). Fixture text only.
import { join } from "node:path";
import {
  createSpace,
  DATABASE_FILE,
  formatAsOf,
  openSpaceConnection,
  TreeSpaceWriter,
  type Connection,
  type Credential,
  type Id,
  type Operation,
  type ReceiptLookup,
  type SpaceWriterHandle,
  type WorkerConnection,
  type WriteRequest,
  type WriteResult,
} from "@ttasks/storage";
import { checkedDriver } from "@ttasks/testkit";
import { FIXTURE_MACHINE } from "../../storage/test/fixture-requests.ts";
import type { OpsHost, ServedSpace } from "../src/ops/index.ts";
import { servedReader } from "../src/ops/tree.ts";
import { readerOf } from "./harness.ts";

/** This machine in a tree host: the space's authority. */
export const TREE_MACHINE = FIXTURE_MACHINE;

export interface TreeHost {
  readonly folder: string;
  readonly spaceId: Id<"sp">;
  /** The writer's connection, for a read the test makes itself. */
  readonly conn: Connection;
  readonly writer: SpaceWriterHandle;
  readonly reader: WorkerConnection;
  /** The tree's writer, answered in this thread. */
  readonly tree: TreeSpaceWriter;
  /** The space's person, as the command line sends. */
  readonly human: Credential;
  /** The time the writer stamps its commits with; the clock's own while unset. */
  at: number | undefined;
  /** The space as the service serves it. */
  served(name?: string): ServedSpace;
  /** A host that serves this space alone. */
  host(over?: Partial<OpsHost>): OpsHost;
  /** An actor of the space, made the first time, as its connection would send it. */
  credential(kind: "human" | "agent", label: string, scope: string): Credential;
  /**
   * One of the tree's own commands, as `who` (the person by default), from the space as it is now:
   * for a state no entry reaches in one call.
   */
  send(command: string, input: Record<string, unknown>, who?: Credential): WriteResult;
  /** A request of operations with a fresh request ID, as the service's stores make one. */
  request(who: Credential, ops: Operation[], extra?: Partial<WriteRequest>): WriteRequest;
  /** The space's as_of now, wire form. */
  base(): string;
  close(): void;
}

/**
 * Makes a tree space in `folder` (a path that is not there yet) and serves it in this thread.
 * `defaults: false` leaves its levels unstored, as a space is before its first open.
 */
export async function treeHost(
  folder: string,
  now: () => number = Date.now,
  options: { readonly defaults?: false } = {},
): Promise<TreeHost> {
  const checked = await checkedDriver();
  const created = createSpace(checked, folder, {
    name: "Mira",
    refPrefix: "M",
    machineId: TREE_MACHINE.id,
    ownerLabel: "user",
    now,
  });
  const conn = openSpaceConnection(checked, join(folder, DATABASE_FILE), "writer");
  // No flush per commit: a test space is thrown away, never read after a crash, and a flush costs
  // milliseconds on a busy runner, which a test of thousands of commits pays each time.
  conn.pragma("synchronous", "OFF");
  const readConn = openSpaceConnection(checked, join(folder, DATABASE_FILE), "reader");
  const clock = { at: undefined as number | undefined };
  const tree = new TreeSpaceWriter(conn, TREE_MACHINE, () => clock.at ?? now());
  tree.registerMachine();
  if (options.defaults !== false) tree.storeDefaults();
  const spaceId = created.space.spaceId;
  const credential = (kind: "human" | "agent", label: string, scope: string): Credential => ({
    scope_id: scope,
    principal_id: tree.actor(kind, label),
    actor_kind: kind,
    machine_id: TREE_MACHINE.id,
    origin: kind === "human" ? "cli" : "mcp",
  });
  const human = credential("human", "user", "cli:fixture");
  const writer = {
    spaceId,
    submit: (request: WriteRequest) => Promise.resolve(tree.submit(request)),
    receipt: (lookup: ReceiptLookup) => Promise.resolve(tree.receipt(lookup)),
    actor: (kind: "human" | "agent", label: string) => Promise.resolve(tree.actor(kind, label)),
    storeDefaults: () => Promise.resolve(tree.storeDefaults()),
    launch: (id: string) => Promise.resolve(tree.launch(id)),
    openLaunches: (machine: string) => Promise.resolve(tree.openLaunches(machine)),
    run: (id: string) => Promise.resolve(tree.run(id)),
    openRuns: (machine: string) => Promise.resolve(tree.openRuns(machine)),
  } as unknown as SpaceWriterHandle;
  // As the service serves it: its reads under the names the handlers use (ops/tree.ts).
  const reader = servedReader(readerOf(readConn));
  const asOf = (): string => {
    const row =
      conn
        .prepare(
          "SELECT authority_epoch AS e, last_seq AS s, authority_incarnation AS i FROM space",
        )
        .get() ?? {};
    return formatAsOf({
      epoch: Number(row["e"]),
      seq: Number(row["s"]),
      incarnation: String(row["i"]) as Id<"ai">,
    });
  };
  let sent = 0;
  const id = (): string => `fixture-tree-host-${String((sent += 1)).padStart(6, "0")}`;
  const served = (name = "Mira"): ServedSpace => ({
    id: spaceId,
    name,
    state: "open",
    writer,
    reader,
    folder,
  });
  return {
    folder,
    spaceId,
    conn,
    writer,
    reader,
    tree,
    human,
    get at() {
      return clock.at;
    },
    set at(value: number | undefined) {
      clock.at = value;
    },
    served,
    host: (over = {}) => ({ machine: { id: TREE_MACHINE.id }, spaces: () => [served()], ...over }),
    credential,
    request: (who, ops, extra = {}) => ({
      space_id: spaceId,
      request_id: id(),
      actor: who,
      ops,
      ...extra,
    }),
    base: asOf,
    send: (command, input, who = human) =>
      tree.submit({
        space_id: spaceId,
        request_id: id(),
        actor: who,
        command,
        input,
        // An undo or a redo is guarded by newer work, never a base.
        ...(command === "undo" || command === "redo" ? {} : { base: asOf() }),
      }),
    close: () => {
      readConn.close();
      conn.close();
    },
  };
}

/** A tree space laid out as the request path's tests use it: two agents, two areas, a project. */
export interface TreeFixture extends TreeHost {
  readonly codex: Credential;
  readonly claude: Credential;
  /** The two projects at the top, as a draft names its area. */
  readonly areas: { readonly lumen: string; readonly home: string };
  /** `Lumen/Portal`. */
  readonly project: string;
}

/** A tree host with the fixture's agents, `Lumen` and `Home` at the top, and `Lumen/Portal`. */
export async function treeFixture(
  folder: string,
  now: () => number = Date.now,
): Promise<TreeFixture> {
  const space = await treeHost(folder, now);
  const made = (input: Record<string, unknown>): string => {
    const result = space.send("project.create", input);
    if (result.status !== "applied") throw new Error(JSON.stringify(result.error));
    return result.results[0]?.id ?? "";
  };
  const lumen = made({ title: "Lumen" });
  const home = made({ title: "Home" });
  const project = made({ title: "Portal", under: lumen });
  return Object.assign(space, {
    codex: space.credential("agent", "Codex · work", "grant:codex"),
    claude: space.credential("agent", "Claude Code · work", "grant:claude"),
    areas: { lumen, home },
    project,
  });
}

/**
 * A note, a log entry, or a note taken back or put back on a task, written as a test states it:
 * the service sends each as the tree's note command standing for its operation (`entryCommand`).
 */
export type EntryOp =
  | { kind: "log.add"; task: string; body: string; log_kind?: string; at?: number }
  | { kind: "note.add"; task: string; body: string; addressee?: "self" | "agents" }
  | { kind: "note.delete" | "note.restore"; task: string; ordinal: number };

const ENTRY_KINDS: ReadonlySet<string> = new Set([
  "log.add",
  "note.add",
  "note.delete",
  "note.restore",
]);

/** The tree's note command an entry goes as, as the service sends it. */
export function entryCommand(op: EntryOp): {
  command: string;
  input: Record<string, unknown>;
  op: string;
} {
  switch (op.kind) {
    case "log.add":
      return {
        command: "note.add",
        input: {
          task: op.task,
          body: op.body,
          kind: op.log_kind ?? "progress",
          ...(op.at === undefined ? {} : { at: op.at }),
        },
        op: op.kind,
      };
    case "note.add":
      return {
        command: "note.add",
        input: {
          task: op.task,
          body: op.body,
          kind: "note",
          ...(op.addressee === "agents" ? { for_agents: true } : {}),
        },
        op: op.kind,
      };
    case "note.delete":
    case "note.restore":
      return {
        command: op.kind === "note.delete" ? "note.remove" : "note.put_back",
        input: { task: op.task, ordinal: op.ordinal },
        op: op.kind,
      };
  }
}

/**
 * `ops` in their order, each from the space as it is then: a run of operations as one request,
 * each entry as its own command. The last answer.
 */
export function submitInOrder(
  f: Pick<TreeHost, "tree" | "request" | "base">,
  who: Credential,
  ops: readonly (Operation | EntryOp)[],
  extra: Partial<WriteRequest> = {},
): WriteResult {
  let last: WriteResult | undefined;
  let run: Operation[] = [];
  const flush = (): void => {
    if (run.length > 0) last = f.tree.submit(f.request(who, run, { base: f.base(), ...extra }));
    run = [];
  };
  for (const op of ops) {
    if (!ENTRY_KINDS.has(op.kind)) {
      run.push(op as Operation);
      continue;
    }
    flush();
    const envelope: Partial<WriteRequest> = f.request(who, [], { base: f.base(), ...extra });
    delete envelope.ops;
    last = f.tree.submit({ ...envelope, ...entryCommand(op as EntryOp) });
  }
  flush();
  if (last === undefined) throw new Error("No operation to send");
  return last;
}
