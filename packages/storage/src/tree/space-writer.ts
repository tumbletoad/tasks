// A space's writer as the storage worker hosts it: the calls the service makes of a space's
// writer, answered by the tree's commands.
import type { Connection, Row, SqlValue } from "../driver.ts";
import { misuse } from "../errors.ts";
import { isId, type Id } from "../ids.ts";
import { isSpaceName } from "../rows.ts";
import type { SchemaStep } from "../schema.ts";
import { repairSearchIndex } from "../search/remake.ts";
import type { CheckedDriver } from "../startup-check.ts";
import { decodeLaunch, LAUNCH_SQL, type LaunchRecord } from "../write/launches.ts";
import { readReceipt, type Receipt, type ReceiptLookup } from "../write/receipts.ts";
import { normaliseStored, type WriteResult } from "../write/request.ts";
import { decodeRun, RUN_SQL, type RunRow } from "../write/runs.ts";
import { TreeWriter, type TreeWriterOptions } from "./core.ts";
import { asToday } from "./runs.ts";

const MACHINE_OS = ["linux", "windows", "macos"] as const;
export type MachineOs = (typeof MACHINE_OS)[number];

/** This machine, from machine.json (A6 3.4). Its record is written on the space's first open. */
export interface MachineInfo {
  id: Id<"m">;
  name: string;
  os: MachineOs;
}

/**
 * This machine's record as the writer stores it, or STORAGE_MISUSE: an m_ ID, a one-line name of
 * 1 to 100 characters and its OS. The name is text the writer stores, so it gets the same
 * normalisation as a request's text before it is checked. The record can come from another
 * thread, so every field is checked at run time.
 */
export function checkMachine(machine: unknown): MachineInfo {
  if (typeof machine !== "object" || machine === null) {
    throw misuse("A space's writer needs this machine's record");
  }
  const { id, name: given, os } = machine as Record<string, unknown>;
  const name = typeof given === "string" ? normaliseStored(given) : given;
  if (!isId(id, "m") || !isSpaceName(name) || !MACHINE_OS.includes(os as MachineOs)) {
    throw misuse("A machine has an m_ ID, a one-line name and linux, windows or macos");
  }
  return { id, name, os: os as MachineOs };
}

/** What the crash harness injects. Not part of the package's interface, and off unless passed. */
export interface WriteSeams {
  at?: TreeWriterOptions["at"];
}

export class TreeSpaceWriter {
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
      ...(at === undefined ? {} : { at }),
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
    const own =
      typeof request === "object" &&
      request !== null &&
      ("command" in request || "commands" in request);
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
  /**
   * Makes the search index again where it does not hold together: a backup found it damaged. The
   * tasks are the truth, so nothing else changes.
   */
  repairSearchIndex(
    checked: CheckedDriver,
    steps: readonly SchemaStep[],
  ): "sound" | "remade" | "damaged" {
    return repairSearchIndex(checked, this.#conn, steps);
  }

  close(): void {
    this.#conn.close();
  }
}
