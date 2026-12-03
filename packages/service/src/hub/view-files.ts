// A space's readable files, in a worker thread of their own while the space is open as this
// machine's (view-files-entry.ts): the main thread holds no SQLite connection. The worker writes
// nothing to the space, so nothing crosses but counts and codes.
//
// A refresh (`ttasks view rebuild`, Settings) first gives every project its folder name now, then
// asks the worker's loop to read every file and run its next pass at once; its answer counts the
// files written, and a pass that could not place everything answers as a failure. Stopping asks
// the worker to end after the pass in progress, and stops the thread when it has not ended within
// the bound: a pass cut off is a kill, which the next start recovers from (@ttasks/projection).
import { randomBytes } from "node:crypto";
import { Worker } from "node:worker_threads";
import { AppError } from "@ttasks/contracts";
import type { FilesStartReport, PassReport } from "@ttasks/projection";
import type { Origin, SpaceWriterHandle } from "@ttasks/storage";
import { within } from "./wait.ts";

/** A refresh that could not be answered: the worker ended first. */
class FilesGone extends Error {
  override readonly name = "FilesGone";
}

/** What a refresh of a space's files did. */
export interface FilesRebuilt {
  /** Files the refresh's pass wrote: new, changed, missing, or changed by a person. */
  readonly written: number;
}

/** What a refresh did: projects whose folder got its current name, and files written. */
export interface FilesRefreshed {
  readonly renamed: number;
  readonly written: number;
}

/** Who asks for a refresh: the person, by the writer scope and origin of their connection. */
export interface RefreshBy {
  readonly scope: string;
  readonly origin: Origin;
  /** This machine's ID. */
  readonly machine: string;
}

/**
 * Each project's stored folder name made its title's, in one commit of the person's, against the
 * space as `base` read it: how many got a new one. Undo does not offer it, since what it changes
 * is no kind Undo is for.
 */
export async function refreshNames(
  writer: SpaceWriterHandle,
  base: string,
  by: RefreshBy,
): Promise<number> {
  const result = await writer.submit({
    space_id: writer.spaceId,
    base,
    request_id: `refresh-names-${randomBytes(12).toString("hex")}`,
    actor: {
      scope_id: by.scope,
      principal_id: await writer.actor("human", "user"),
      actor_kind: "human",
      machine_id: by.machine,
      origin: by.origin,
    },
    command: "projects.refresh_names",
    input: {},
  });
  if (result.status === "applied") return result.results.length;
  if (result.status === "unchanged") return 0;
  throw new AppError({
    code: "internal",
    message: `The projects' folder names could not be refreshed (${result.error?.code ?? result.status}).`,
  });
}

export interface FilesJob {
  /** The space's folder: its database, its `view/`, and `rescued/`. */
  readonly folder: string;
  /** This machine: its folders are the ones the files show. */
  readonly machine: string;
  /** The files' record, in the machine state (space-settings.ts). */
  readonly record: string;
}

export type FilesMessage =
  | { readonly kind: "started"; readonly report: FilesStartReport }
  | { readonly kind: "pass"; readonly report: PassReport; readonly ms: number }
  | {
      readonly kind: "rebuilt";
      readonly written: number;
      /** The pass did not place everything: its code. */
      readonly code?: string;
      /** What stands where a project's folder must go, relative to `view/`. */
      readonly inTheWay?: string;
    }
  | { readonly kind: "error"; readonly code: string };

export type FilesCommand = { readonly kind: "rebuild" } | { readonly kind: "stop" };

export interface FilesEvents {
  readonly started: (report: FilesStartReport) => void;
  readonly pass: (report: PassReport, ms: number) => void;
  readonly failed: (code: string | undefined) => void;
}

/**
 * A refresh whose pass could not place every file. What it moved stays moved, and the loop tries
 * the rest again by itself; a folder in a project's way waits for the person.
 */
function notFinished(code: string, inTheWay: string | undefined): AppError {
  if (inTheWay !== undefined) {
    return new AppError({
      code: "space_unavailable",
      message: `The refresh could not finish: view/${inTheWay} stands where a project's folder must go, so that project keeps its folder for now.`,
      hint: "Move or rename that folder, then refresh again.",
      data: { reason: "folder_in_the_way", retryable: false },
    });
  }
  return new AppError({
    code: "space_unavailable",
    message: `The refresh could not finish (${code}): another program may hold a file or folder. What could not be written or moved is tried again by itself.`,
    hint: "Close the program, then refresh again to see that it is done.",
    data: { reason: "files_held", retryable: true },
  });
}

const ENTRY = new URL("./view-files-entry.ts", import.meta.url);

/** One tree space's readable files worker. */
export class FilesRunner {
  /**
   * Settles once the worker has read its record and taken a former owner's files as its own (or
   * ended): from then on, a change to the space is no longer taken for a person's edit.
   */
  readonly started: Promise<void>;
  readonly #worker: Worker;
  readonly #exited: Promise<void>;
  #stopping: Promise<void> | undefined;
  #ended = false;
  #rebuilds: { resolve: (r: FilesRebuilt) => void; reject: (e: Error) => void }[] = [];

  constructor(job: FilesJob, events: FilesEvents) {
    let started = (): void => undefined;
    this.started = new Promise((resolve) => {
      started = resolve;
    });
    this.#worker = new Worker(ENTRY, { workerData: job });
    this.#exited = new Promise((resolve) => {
      this.#worker.once("exit", () => {
        this.#ended = true;
        started();
        for (const waiting of this.#rebuilds.splice(0)) {
          waiting.reject(new FilesGone("The readable files ended before their rebuild ran"));
        }
        resolve();
      });
    });
    this.#worker.on("message", (message: FilesMessage) => {
      switch (message.kind) {
        case "started":
          events.started(message.report);
          started();
          return;
        case "pass":
          events.pass(message.report, message.ms);
          return;
        case "rebuilt": {
          const { written, code } = message;
          for (const waiting of this.#rebuilds.splice(0)) {
            if (code === undefined) waiting.resolve({ written });
            else waiting.reject(notFinished(code, message.inTheWay));
          }
          return;
        }
        case "error":
          events.failed(message.code);
          started();
          return;
      }
    });
    this.#worker.on("error", () => {
      events.failed("STORAGE_WORKER_FAILED");
    });
  }

  /** A refresh: every file read and a pass run. Resolves with what the pass wrote. */
  rebuild(): Promise<FilesRebuilt> {
    if (this.#ended || this.#stopping !== undefined) {
      return Promise.reject(new FilesGone("The readable files are not running"));
    }
    return new Promise((resolve, reject) => {
      this.#rebuilds.push({ resolve, reject });
      try {
        this.#worker.postMessage({ kind: "rebuild" } satisfies FilesCommand);
      } catch {
        // The exit handler answers it.
      }
    });
  }

  /** Ends the worker: after its pass in progress, or at once after `ms`. */
  stop(ms: number): Promise<void> {
    this.#stopping ??= (async () => {
      try {
        this.#worker.postMessage({ kind: "stop" } satisfies FilesCommand);
      } catch {
        // Ended already.
      }
      if (!(await within(this.#exited, ms))) await this.#worker.terminate();
    })();
    return this.#stopping;
  }
}
