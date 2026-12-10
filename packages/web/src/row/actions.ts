// What a row's controls do (Row.tsx), apart from the row so the task's window can take it too
// without a cycle.
import type { Instance } from "@ttasks/contracts/runs";
import type { RunChoice } from "./launch.ts";
import type { Receipt, Run, UploadedFile } from "../api.ts";
import type { TaskRow } from "@ttasks/client/store";
import type { RowMove } from "./model.ts";

/** The agent-only fields a click asks an agent to change. */
export type AskField = "brief" | "description" | "sources" | "outcome" | "learnings";

/** What an Open carries besides its task and instance. */
export interface OpenWith {
  /** A note of the person's on the task: the launch's request. */
  readonly request?: string;
  /** A second session, although the app runs the task here. */
  readonly another?: boolean;
  /** Continue: this background run's own conversation opens again, its run stopped first. */
  readonly run?: string;
}

/** What a row's controls do. The list keeps one object for every row, so it never changes. */
/** The files a run's request attaches, and what to do when the store no longer holds one. */
interface RunFiles {
  readonly uploads: readonly UploadedFile[];
  /** The run was refused: the store no longer holds the `index`th upload. */
  readonly lost: (index: number) => void;
}

export interface RowActions {
  /**
   * Shows the task in the view's window: a row's title, its tile while its session runs, or a link
   * in the window, which the window follows. `rename`: with its title's editor open (F2). `panel`:
   * as a tab of the side panel, the focus staying where it is (Ctrl+click, Ctrl+Enter). `window`:
   * in the window, also when the panel shows it.
   */
  readonly show: (task: Pick<TaskRow, "ref">, how?: "rename" | "panel" | "window") => void;
  /**
   * Open the task in an instance, with a note of the person's as the request when `carried` names
   * one: the receipt of the launch the
   * service recorded or returned, or undefined when it recorded none or the brief an app takes by
   * paste did not reach the clipboard. Without `another`, an app that runs the task here already
   * gives that session; with it, a second one starts.
   */
  readonly open: (
    task: TaskRow,
    instance: Instance,
    carried?: OpenWith,
  ) => Promise<Receipt | undefined>;
  /** Copy the pointer brief, or with `pack` (Shift+Copy) the context pack. True once copied. */
  readonly copy: (task: TaskRow, pack?: boolean) => Promise<boolean>;
  /** Shows the task's folder in the file manager of the computer the service runs on. */
  readonly folder: (task: TaskRow) => void;
  /** A read shows the task's folder changed since an Open was refused on it: the refusal is over. */
  readonly folderChanged: (task: TaskRow) => void;
  /** Brings a T3 Code launch's thread up in T3 Code. */
  readonly openInT3: (launch: string) => void;
  /**
   * Run: the chosen instance works on the task in the background, on the chosen model or the app's
   * default, with the composer's `text` as its request and `files` attached. The run the service
   * queued, or undefined when it queued none (it said why, or `files` heard of the file it lost).
   */
  readonly run: (
    task: TaskRow,
    choice: RunChoice,
    text?: string,
    files?: RunFiles,
  ) => Promise<Run | undefined>;
  /** Stop a run of the task: it answers at once, and the thread follows the run's record. */
  readonly stop: (task: TaskRow, run: Run) => void;
  readonly star: (task: TaskRow, on: boolean) => void;
  /** The view's visible move out of it: "Move to Blocked" (its status) or "Back to open". */
  readonly move: (task: TaskRow, kind: RowMove) => void;
  /**
   * The checkbox: check-off, or, during its hold, its undo. Focus moves on from the row's box
   * `from`, past every row the check-off may take with it.
   */
  readonly check: (task: TaskRow, from?: HTMLElement) => void;
  /** An agent-only field was clicked: a request for an agent starts in the composer. */
  readonly ask: (task: TaskRow, field: AskField) => void;
  /** Focus moved into the row: it becomes the list's current row. */
  readonly current: (task: TaskRow) => void;
}

/** The actions that only read the task or stop its work: all a task in the Trash keeps. */
type Reading = "show" | "current" | "copy" | "folder" | "openInT3" | "stop";

/**
 * Every other action, for a task in the Trash: nothing happens. The type makes an action added
 * later choose: it is listed here, and does nothing there, or it is a reading.
 */
const INERT: Omit<RowActions, Reading> = {
  open: () => Promise.resolve(undefined),
  run: () => Promise.resolve(undefined),
  star: () => undefined,
  move: () => undefined,
  check: () => undefined,
  ask: () => undefined,
  folderChanged: () => undefined,
};

const readOnlyOf = new WeakMap<RowActions, RowActions>();

/** The actions of a task in the Trash: its readings, and nothing that changes it. Stable per list. */
export function readOnly(actions: RowActions): RowActions {
  let found = readOnlyOf.get(actions);
  if (found === undefined) {
    found = {
      ...INERT,
      show: actions.show,
      current: actions.current,
      copy: actions.copy,
      folder: actions.folder,
      openInT3: actions.openInT3,
      stop: actions.stop,
    };
    readOnlyOf.set(actions, found);
  }
  return found;
}
