// The child process of the tree writer's crash rounds (tree-rounds.ts): it opens the tree space its
// plan names, sends the plan's requests one by one through an in-thread TreeWriter, each as one of
// the tree's own commands or as today's operations (the service's requests until the switch), and
// reports each result reduced to statuses, sequence numbers and IDs. At the armed write point it
// reports the request it is deciding and waits to be killed. No message carries task text.
import "../../packages/bridge/src/safe-exit.ts";
import { nodeSqliteDriver } from "../../packages/storage/src/node-sqlite.ts";
import { CheckedDriver } from "../../packages/storage/src/startup-check.ts";
import type { TreeResult, WritePoint } from "../../packages/storage/src/tree/core.ts";
import type { WriteResult } from "../../packages/storage/src/write/request.ts";
import { FilesProjector } from "../../packages/projection/src/index.ts";
import { TEST_MACHINE } from "../../packages/storage/test/space-helpers.ts";
import { openTree, TREE_FILE } from "../../packages/storage/test/tree-helpers.ts";
import { writeSync } from "node:fs";
import { KILL_WAIT_MS } from "./protocol.ts";

export interface TreePlanned {
  request_id: string;
  agent: boolean;
  /**
   * `fresh`: the newest as_of this child saw. `stale`: the first one it saw. An as_of: the one the
   * request was first sent with, as a client resends it.
   */
  base: "none" | "fresh" | "stale" | { as_of: string };
  /**
   * One of the tree's own commands with its input, as a test sends it or (`store`) as the
   * service's stores send it; or a list of a tool's commands, as the service sends a request.
   */
  send:
    | { command: string; input: Record<string, unknown>; store?: true }
    | { commands: { command: string; input: Record<string, unknown> }[] };
}

export interface TreePlan {
  folder: string;
  /** The writer's clock, in milliseconds: fixed for the round. Default: the machine's. */
  clock?: number;
  arm: { point: "before-commit" | "after-commit"; nth: number } | null;
  requests: TreePlanned[];
  /**
   * After the requests, a pass of the readable files into `dir` with its record, as the service
   * runs one; `stop` stops it once the record is written after the rename of the folder at `stop`.
   */
  files?: { dir: string; record: string; stop?: string };
}

export type TreeMessage =
  | { t: "ready" }
  | { t: "send"; request_id: string; base?: string }
  | {
      t: "ack";
      request_id: string;
      status: string;
      seq: number;
      commit?: string;
      replayed?: true;
      /** A refusal's code. */
      code?: string;
    }
  | { t: "at"; point: string; request_id: string; status: string }
  | { t: "done" }
  | { t: "error"; during: string; code: string };

/** One message per line, written synchronously so it is out before the process waits to be killed. */
function emit(message: TreeMessage): void {
  const line = Buffer.from(`${JSON.stringify(message)}\n`, "utf8");
  let offset = 0;
  while (offset < line.length) offset += writeSync(1, line, offset, line.length - offset);
}

const reduce = (request_id: string, r: TreeResult | WriteResult): TreeMessage => ({
  t: "ack",
  request_id,
  status: r.status,
  seq: r.seq,
  ...(r.commit === undefined ? {} : { commit: r.commit }),
  ...(r.replayed === true ? { replayed: true } : {}),
  ...(r.error === undefined ? {} : { code: r.error.code }),
});

async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const plan = JSON.parse(Buffer.concat(chunks).toString("utf8")) as TreePlan;
  let current = "";
  const counts = new Map<string, number>();
  const at = (point: WritePoint, { result }: { result: WriteResult }): void => {
    const nth = (counts.get(point) ?? 0) + 1;
    counts.set(point, nth);
    if (plan.arm?.point !== point || plan.arm.nth !== nth) return;
    emit({ t: "at", point, request_id: current, status: result.status });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, KILL_WAIT_MS);
    throw new Error("The crash test did not kill the child at its point");
  };
  const { clock } = plan;
  const fx = openTree(await CheckedDriver.check(nodeSqliteDriver), plan.folder, false, at, {
    file: TREE_FILE,
    machine: TEST_MACHINE,
    ...(clock === undefined ? {} : { clock: () => clock }),
  });
  emit({ t: "ready" });
  const seen: string[] = [];
  for (const planned of plan.requests) {
    current = planned.request_id;
    const base =
      typeof planned.base === "object"
        ? planned.base.as_of
        : planned.base === "fresh"
          ? seen.at(-1)
          : planned.base === "stale"
            ? seen[0]
            : undefined;
    emit({ t: "send", request_id: planned.request_id, ...(base === undefined ? {} : { base }) });
    const who = planned.agent ? fx.agent : fx.human;
    const result =
      "commands" in planned.send
        ? fx.writer.submitCommand({
            space_id: fx.spaceId,
            request_id: planned.request_id,
            actor: who,
            commands: planned.send.commands,
            ...(base === undefined ? {} : { base }),
          })
        : planned.send.store === true
          ? fx.writer.submitCommand({
              space_id: fx.spaceId,
              request_id: planned.request_id,
              actor: who,
              command: planned.send.command,
              input: planned.send.input,
              ...(base === undefined ? {} : { base }),
            })
          : fx.send(planned.send.command, planned.send.input, {
              request_id: planned.request_id,
              who,
              base: base ?? null,
            });
    seen.push(result.as_of);
    emit(reduce(planned.request_id, result));
  }
  if (plan.files !== undefined) {
    const { dir, record, stop } = plan.files;
    let renamed = false;
    const files = new FilesProjector({
      conn: fx.conn,
      machine: TEST_MACHINE,
      dir,
      spaceFolder: plan.folder,
      record,
      timeZone: "UTC",
      at: (act, path) => {
        if (act === "rename" && path === stop) renamed = true;
        else if (renamed && act === "record") {
          emit({ t: "at", point: "files-renamed", request_id: "", status: "applied" });
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, KILL_WAIT_MS);
          throw new Error("The crash test did not kill the child at its point");
        }
      },
    });
    files.start();
    files.pass();
  }
  fx.close();
  emit({ t: "done" });
}

main().catch((error: unknown) => {
  emit({ t: "error", during: "run", code: error instanceof Error ? error.name : "unknown" });
  process.exit(1);
});
