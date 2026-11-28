// A service in this process with spaces on the new storage (trees) and one on today's, callers of
// the person's and an agent's class, and the tree's invariants, checked after a step: every row is
// its history played back, the search index equals a rebuild, the readable files kept by one
// projector from step to step equal a fresh render, and the page's live store moved on by the feed
// equals one loaded from a fresh snapshot. Fixture text only. Tests only.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { AppError, findEntry } from "@ttasks/contracts";
import {
  CheckedDriver,
  createSpace,
  DATABASE_FILE,
  DEFAULT_DRIVER,
  loadDriver,
  newId,
  openSpaceConnection,
  type Id,
  type WorkerConnection,
} from "@ttasks/storage";
import { TreeWriter } from "../../storage/src/tree/core.ts";
import { FilesProjector, readSnapshot as readFiles, renderTree } from "@ttasks/projection";
import { LiveCore, messageOf } from "@ttasks/client/store";
import { startService, type RunningService } from "../src/hub/service.ts";
import { readBatch, readSnapshot } from "../src/http/feed.ts";
import { opCall, type Caller } from "../src/ops/index.ts";
import { osOf } from "../src/ops/folders.ts";
import { classSession } from "./ops-helpers.ts";
import { removeRuntimeDir, serviceEnv, tempRoot } from "./harness.ts";
import { treeHistoryProblems } from "../../storage/test/tree-helpers.ts";
import { filesBelow } from "../../projection/test/files-helpers.ts";

export const USER: Caller = { class: "cli-interactive", env: {} };
export const AGENT: Caller = { class: "cli-script", env: {} };

export type Json = Record<string, unknown>;

/** One space of the service, its calls and, for a tree, its invariants. */
export interface Space {
  readonly id: string;
  /** Calls an entry; a write gets a fresh request ID unless the input names one. */
  call(op: string, input: Json, who?: Caller): Promise<Json>;
  refused(op: string, input: Json, who?: Caller): Promise<AppError>;
  /** The as_of of the last answer: what the caller saw. */
  seen(): string | undefined;
  /** What breaks the tree's invariants now; none when they hold. */
  problems(): Promise<string[]>;
  /** A task's row as the page's live store holds it after the last `problems`. */
  row(ref: string): Json | undefined;
  close(): Promise<void>;
}

/**
 * Sends one of the tree's own commands to a tree space before the service opens it, as the person
 * on this machine or, with `machine`, on another one named so.
 */
export type Before = (command: string, input: Json, machine?: string) => Json;

export interface TreeWorld {
  readonly service: RunningService;
  /** The service's home: what `~` is in a folder. */
  readonly home: string;
  /** A new space, on the new storage unless `today`, made first by `before` on a tree. */
  space(name: string, today?: boolean, before?: (send: Before) => void): Promise<Space>;
  close(): Promise<void>;
}

const asRead = (message: unknown) => {
  const read = messageOf(JSON.parse(JSON.stringify(message)) as unknown);
  if (read?.type !== "snapshot" && read?.type !== "batch") throw new Error("unread message");
  return read;
};

/** What a page's live store holds of the space, by ID. */
function heldOf(core: LiveCore): unknown {
  const held = core.publish();
  if (held === undefined) return undefined;
  const sorted = <R extends { id: string }>(rows: ReadonlyMap<string, R>) =>
    [...rows.values()].sort((a, b) => a.id.localeCompare(b.id));
  return { tasks: sorted(held.tasks), routines: sorted(held.routines), nodes: sorted(held.nodes) };
}

/** Fills a tree space before the service opens it, each command based on the one before. */
function fill(
  checked: CheckedDriver,
  folder: string,
  machine: string,
  before: (send: Before) => void,
): void {
  const conn = openSpaceConnection(checked, join(folder, DATABASE_FILE), "writer");
  try {
    const space = String(conn.prepare("SELECT space_id FROM space").get()?.["space_id"]);
    // Another machine writes as the space's authority, as it did while the space was its: the
    // authority comes back to this machine after each of its writes.
    const as = (id: string) => {
      conn.prepare("UPDATE space SET authority_machine = $id").run({ id });
    };
    const writers = new Map<string, { writer: TreeWriter; id: Id<"m"> }>();
    const writerOn = (name?: string) => {
      let found = writers.get(name ?? "");
      if (found === undefined) {
        const id = name === undefined ? (machine as Id<"m">) : newId("m");
        const writer = new TreeWriter(conn, { machineId: id });
        as(id);
        // This machine as the system it runs on, as the service registers it; another one as
        // Linux, which its fixture folders are written for.
        writer.registerMachine({
          name: name ?? "test-desktop",
          os: name === undefined ? osOf(process.platform) : "linux",
        });
        as(machine);
        found = { writer, id };
        writers.set(name ?? "", found);
      }
      return found;
    };
    let n = 0;
    before((command, input, on) => {
      const { writer, id } = writerOn(on);
      n += 1;
      as(id);
      const said = writer.submit({
        space_id: space,
        request_id: `fixture-before-${String(n).padStart(6, "0")}`,
        actor: {
          scope_id: "ui:test",
          principal_id: writer.actor("human", "user"),
          actor_kind: "human",
          machine_id: id,
          origin: "ui",
        },
        command,
        input,
      });
      as(machine);
      if (said.status !== "applied") throw new Error(`refused: ${JSON.stringify(said.error)}`);
      return said.result as Json;
    });
  } finally {
    conn.close();
  }
}

/** Starts a service whose spaces `space` makes. */
export async function treeWorld(name: string): Promise<TreeWorld> {
  const temp = tempRoot(name);
  const home = join(temp.root, "h");
  const service = await startService({
    env: serviceEnv(home),
    identity: () => ({ root: false, elevated: false, package: null }),
    maintenance: false,
    say: () => undefined,
  });
  const checked = await CheckedDriver.check(await loadDriver(DEFAULT_DRIVER));
  const machine = service.ops.machine.id;
  mkdirSync(join(temp.root, "s"), { recursive: true });
  let n = 0;
  /** The connections of the trees still open, which the world closes last. */
  const open = new Set<{ close(): void }>();

  const space = async (
    label: string,
    today = false,
    before?: (send: Before) => void,
  ): Promise<Space> => {
    const root = join(temp.root, "s", label);
    mkdirSync(root, { recursive: true });
    const folder = join(root, "space");
    createSpace(checked, folder, {
      name: "Grove",
      refPrefix: "M",
      machineId: machine as `m_${string}`,
      ownerLabel: "user",
      ...(today ? {} : { tree: true }),
    });
    if (before !== undefined) fill(checked, folder, machine, before);
    const person = await classSession(home, service.endpoint.path, "cli-interactive");
    let id: string;
    try {
      id = ((await person.call("space/open", { path: folder })) as { space: { id: string } }).space
        .id;
    } finally {
      person.close();
    }
    let seen: string | undefined;
    const call = async (op: string, input: Json, who = USER): Promise<Json> => {
      const writes = findEntry(op)?.kind === "write";
      n += 1;
      const answer = (await opCall(service.ops, who, {
        op,
        space: id,
        input: {
          ...input,
          ...(writes && input["request_id"] === undefined
            ? { request_id: `fixture-${name}-${String(n).padStart(6, "0")}` }
            : {}),
        },
      })) as Json;
      if (typeof answer["as_of"] === "string") seen = answer["as_of"];
      return answer;
    };
    const refused = async (op: string, input: Json, who?: Caller) => {
      try {
        await call(op, input, who);
      } catch (error) {
        if (error instanceof AppError) return error;
        throw error;
      }
      throw new Error(`${op} was not refused`);
    };
    const shut = async () => {
      const closer = await classSession(home, service.endpoint.path, "cli-interactive");
      try {
        await closer.call("space/close", { space: folder });
      } finally {
        closer.close();
      }
    };
    if (today) {
      const none = () => Promise.resolve([]);
      return {
        id,
        call,
        refused,
        seen: () => seen,
        problems: none,
        row: () => undefined,
        close: shut,
      };
    }
    const reader: WorkerConnection | undefined = service.ops
      .spaces()
      .find((s) => s.id === id)?.reader;
    if (reader === undefined) throw new Error("the tree space is not served");
    const conn = openSpaceConnection(checked, join(folder, DATABASE_FILE), "reader");
    open.add(conn);
    const view = join(root, "view");
    const files = new FilesProjector({
      conn,
      machine,
      dir: view,
      spaceFolder: folder,
      record: join(root, "files.json"),
      timeZone: "UTC",
    });
    const here = { machine, home: service.ops.home, platform: process.platform };
    const live = { core: new LiveCore(), cursor: 0 };
    const first = await readSnapshot(reader, here);
    live.core.receive(asRead(first));
    live.cursor = first.cursor.seq;
    return {
      id,
      call,
      refused,
      seen: () => seen,
      problems: async () => {
        const problems = treeHistoryProblems(conn);
        for (let i = 0; ; i += 1) {
          const report = files.pass();
          if (report.failed === 0 && report.written === 0 && report.removed === 0) break;
          if (i === 10) {
            problems.push("files: the pass does not settle");
            break;
          }
        }
        const want = renderTree(readFiles(conn, machine), "UTC");
        const have = filesBelow(view);
        for (const [path, text] of want) {
          if (have.get(path) !== text) problems.push(`files: ${path} is not the render's`);
        }
        for (const path of have.keys()) {
          if (!want.has(path)) problems.push(`files: ${path} is left over`);
        }
        for (;;) {
          const { head, batch } = await readBatch(reader, live.cursor, { here });
          const outcome = live.core.receive(asRead(batch));
          if (outcome.kind === "resnapshot") {
            problems.push(`live: the store asked again (${outcome.reason})`);
            break;
          }
          live.cursor = batch.through;
          if (live.cursor >= head.cursor.seq) break;
        }
        const fresh = new LiveCore();
        fresh.receive(asRead(await readSnapshot(reader, here)));
        const moved = heldOf(live.core) as Record<string, { id: string }[]> | undefined;
        const loaded = heldOf(fresh) as Record<string, { id: string }[]> | undefined;
        for (const kind of ["tasks", "routines", "nodes"]) {
          const a = moved?.[kind] ?? [];
          const b = loaded?.[kind] ?? [];
          const differs = b.find((row, i) => JSON.stringify(row) !== JSON.stringify(a[i]));
          if (a.length !== b.length || differs !== undefined) {
            problems.push(
              `live: the store's ${kind} moved on by the feed are not a fresh snapshot's (${differs?.id ?? "count"})`,
            );
          }
        }
        return problems;
      },
      row: (ref) =>
        [...(live.core.publish()?.tasks.values() ?? [])].find((t) => t.ref === ref) as
          Json | undefined,
      close: async () => {
        open.delete(conn);
        conn.close();
        await shut();
      },
    };
  };

  return {
    service,
    home,
    space,
    close: async () => {
      for (const conn of open) conn.close();
      await service.stop();
      removeRuntimeDir(service);
      temp.cleanup();
    },
  };
}
