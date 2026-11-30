// A tree space's writer as the storage worker hosts it, beside today's SpaceWriter: the calls the
// service makes of a space's writer, answered by the tree's commands. Only test and trial spaces
// are trees until the switch; what a later family of commands brings is refused until it comes.
import type { Connection, Row, SqlValue } from "../driver.ts";
import { StorageError } from "../errors.ts";
import { isId, type Id } from "../ids.ts";
import { decodeLaunch, LAUNCH_SQL, type LaunchRecord } from "../write/launches.ts";
import { readReceipt, type Receipt, type ReceiptLookup } from "../write/receipts.ts";
import type { WriteResult } from "../write/request.ts";
import { decodeRun, RUN_SQL, type RunRow } from "../write/runs.ts";
import type { MachineInfo, WriteDecision, WriteSeams } from "../write/writer.ts";
import { TreeWriter } from "./core.ts";
import { asToday } from "./runs.ts";

export class TreeSpaceWriter {
  readonly backend = "tree";
  readonly #conn: Connection;
  readonly #writer: TreeWriter;
  readonly #machine: MachineInfo;

  /** `seams`: the crash harness's write points (the worker's faults); none in the product. */
  constructor(
    conn: Connection,
    machine: MachineInfo,
    clock?: () => number,
    seams: WriteSeams = {},
  ) {
    this.#conn = conn;
    this.#machine = machine;
    const { at } = seams;
    this.#writer = new TreeWriter(conn, {
      machineId: machine.id,
      ...(clock === undefined ? {} : { clock }),
      // The harness reads a decision's key and its result as a receipt holds it.
      ...(at === undefined
        ? {}
        : {
            at: (point, result, request) => {
              at(point, { request, result } as unknown as WriteDecision);
            },
          }),
    });
  }

  /** Registers this machine once, by a system commit; only the authority writes. */
  registerMachine(): boolean {
    return this.#writer.registerMachine({ name: this.#machine.name, os: this.#machine.os });
  }

  storeDefaults(): boolean {
    return this.#writer.storeDefaults();
  }

  actor(kind: "human" | "agent", label: string): Id<"ac"> {
    return this.#writer.actor(kind, label);
  }

  /**
   * Today's request, its operations run as the tree's commands (plan.ts), or a request that names
   * one of the tree's own commands, for what has no form in today's operations (routines).
   */
  submit(request: unknown): WriteResult {
    const own = typeof request === "object" && request !== null && "command" in request;
    return own ? this.#writer.submitCommand(request) : this.#writer.submitPlan(request);
  }

  /** A request's receipt, as today's writer keeps one; undefined when none was decided. */
  receipt(lookup: ReceiptLookup): Receipt | undefined {
    return this.#conn.transaction("deferred", () => readReceipt(this.#conn, lookup));
  }

  /** A launch record as it is now, or undefined: the execution store's read. */
  launch(id: string): LaunchRecord | undefined {
    return this.#rows(isId(id, "la"), LAUNCH_SQL.launch, { id }).map(decodeLaunch)[0];
  }

  /** Every launch of `machine` that is not final, oldest first. */
  openLaunches(machine: string): LaunchRecord[] {
    return this.#rows(isId(machine, "m"), LAUNCH_SQL.open, { machine }).map(decodeLaunch);
  }

  /** A run record as it is now, or undefined: the execution store's read. */
  run(id: string): RunRow | undefined {
    return this.#rows(isId(id, "ru"), RUN_SQL.run, { id }).map(decodeRun)[0];
  }

  /** Every run of `machine` that is not final, oldest first. */
  openRuns(machine: string): RunRow[] {
    return this.#rows(isId(machine, "m"), RUN_SQL.open, { machine }).map(decodeRun);
  }

  /** Launch or run rows as today's decoders read them, none for a key that is not one. */
  #rows(valid: boolean, sql: string, params: Record<string, SqlValue>): Row[] {
    if (!valid) return [];
    return this.#conn.transaction("deferred", () =>
      this.#conn.prepare(sql).all(params).map(asToday),
    );
  }

  /** What the projector and today's index ask of a space: a tree has its own. */
  notYet(): never {
    throw new StorageError("STORAGE_UNSUPPORTED", "A tree space does not do this yet");
  }

  close(): void {
    this.#conn.close();
  }
}
