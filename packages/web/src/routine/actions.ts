// What the page asks of a routine: check off or skip its open time, pause, resume, finish it for
// good, make it a task again, correct its words, schedule or agent, move it to the Trash. Each is
// a person's write in turn with the tab's others (edits.write), against what the screen shows, and
// its toast offers Undo, which takes it back unless the routine changed since.
import { useContext, useMemo } from "react";
import type { RoutineRow } from "@ttasks/client/store";
import type { RoutineChoice } from "@ttasks/contracts/runs";
import { requestId, type UploadedFile } from "../api.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { lostUpload } from "../files/attach.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { useToast } from "../app/frame.ts";
import type { Msg } from "../row/model.ts";
import type { RoutineActions } from "./Routine.tsx";

type Action = "done" | "skip" | "pause" | "resume" | "finish" | "to_task";

/** What the card corrects of a routine, one at a time. */
export type RoutineChange =
  | { readonly title: string }
  | { readonly rule: string }
  | { readonly agent: string }
  | { readonly agent: string; readonly choice: RoutineChoice }
  | { readonly words: string };

const SAID: Readonly<Record<Action, MessageId>> = {
  done: "routine.saidDone",
  skip: "routine.saidSkip",
  pause: "routine.saidPause",
  resume: "routine.saidResume",
  finish: "routine.saidFinish",
  to_task: "routine.saidToTask",
};

/** What a routine's card asks of it. */
export interface RoutineCardActions {
  readonly finish: (routine: RoutineRow) => void;
  /** Stop repeating: it is a plain task again. */
  readonly toTask: (routine: RoutineRow) => void;
  readonly trash: (routine: RoutineRow) => void;
  /** A new title, schedule, agent (with what its runs start with) or words; true once it is saved. */
  readonly change: (routine: RoutineRow, change: RoutineChange) => Promise<boolean>;
  /** An agent's routine runs now: for its open time once that has come, else an extra time. */
  readonly run: (routine: RoutineRow) => void;
  /**
   * Its brief or description, the description with the pictures it names as `attachment:N`:
   * resolves once saved, with the answer, and rejects with the refusal.
   */
  readonly text: (
    routine: RoutineRow,
    part: "brief" | "description" | "words",
    words: string,
    base: string | undefined,
    uploads?: readonly UploadedFile[],
  ) => Promise<unknown>;
}

export function useRoutineActions(): RoutineActions & RoutineCardActions {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  return useMemo(() => {
    // A new title or schedule; true once it is saved, so the card keeps what was typed until then.
    const change: RoutineCardActions["change"] = (routine, changed) =>
      edits
        .write(
          (request, base) =>
            api.client.routine.manage({
              action: "change",
              routine: routine.ref,
              ...changed,
              request_id: request,
              ...(base === undefined ? {} : { base }),
            }),
          () => ({ id: "routine.saidChange", values: { thing: routine.title } }),
          { undo: true },
        )
        .then(
          () => true,
          (failed: unknown) => {
            if (!live.failed(failed)) say(refusalText(failed, t("routine.notSaved")));
            return false;
          },
        );
    // A refusal rejects, so the editor keeps the person's words under the text as not saved.
    const text: RoutineCardActions["text"] = (routine, part, words, base, uploads) =>
      edits.write(
        (request, sent) =>
          api.client.routine.manage({
            action: "change",
            routine: routine.ref,
            [part]: words,
            ...(uploads === undefined ? {} : { uploads: [...uploads] }),
            request_id: request,
            ...(sent === undefined ? {} : { base: sent }),
          }),
        () => ({
          id:
            part === "brief"
              ? "toast.taskBrief"
              : part === "description"
                ? "toast.taskDescription"
                : "routine.saidWords",
          values: { thing: routine.title },
        }),
        { base, undo: true },
      );
    const trash = (routine: RoutineRow) => {
      void edits
        .write(
          (request, base) =>
            api.client.task.delete({
              tasks: [routine.ref],
              request_id: request,
              ...(base === undefined ? {} : { base }),
            }),
          () => ({ id: "routine.saidTrash", values: { thing: routine.title } }),
          { undo: true },
        )
        .catch((failed: unknown) => {
          if (!live.failed(failed)) say(refusalText(failed, t("routine.notSaved")));
        });
    };
    const run = (routine: RoutineRow) => {
      void api.startRun(routine.id, { instance: routine.by }, requestId()).then(
        () => {
          say(t("routine.saidRun", { title: routine.title }));
        },
        (failed: unknown) => {
          if (!live.failed(failed)) say(refusalText(failed, t("routine.notSaved")));
        },
      );
    };
    const act = (action: Action) => (routine: RoutineRow) => {
      void edits
        .write(
          (request, base) =>
            api.client.routine.manage({
              action,
              routine: routine.ref,
              request_id: request,
              ...(base === undefined ? {} : { base }),
            }),
          () => ({ id: SAID[action], values: { thing: routine.title } }),
          { undo: true },
        )
        .catch((failed: unknown) => {
          if (!live.failed(failed)) say(refusalText(failed, t("routine.notSaved")));
        });
    };
    return {
      done: act("done"),
      skip: act("skip"),
      pause: act("pause"),
      resume: act("resume"),
      finish: act("finish"),
      toTask: act("to_task"),
      change,
      text,
      trash,
      run,
    };
  }, [api, edits, live, say, t]);
}

/** A new routine's own words and place: its title, and what of the rest is given. */
export interface NewRoutine {
  readonly title: string;
  readonly brief?: string;
  readonly description?: string;
  /** The pictures its description names as attachment:N, uploaded first. */
  readonly uploads?: readonly UploadedFile[];
  /** The project it goes in, by ID; none: the top level. */
  readonly under?: string;
}

/** A new routine as `routine.manage` takes it. */
const makeInput = ({ uploads, ...own }: NewRoutine) => ({
  ...own,
  ...(uploads === undefined ? {} : { uploads: [...uploads] }),
});

/**
 * Makes a routine: a new one with its title, or the task that becomes one; an agent's with its
 * words, and the space's Refresh with its role. Resolves once saved with its reference when the answer
 * names it, and to undefined when it was not saved; rejects when the store lost one of its pictures.
 */
export function useMakeRoutine(): (
  made: NewRoutine | { readonly task: string },
  rule: string,
  timeZone: string,
  base?: string,
  agent?: {
    readonly key: string;
    readonly words: string;
    readonly choice?: RoutineChoice;
    readonly role?: "refresh";
  },
) => Promise<{ readonly ref?: string } | undefined> {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  return (made, rule, timeZone, base, agent) =>
    edits
      .write(
        (request, seen) =>
          api.client.routine.manage({
            action: "make",
            ...("task" in made ? { from_task: made.task } : makeInput(made)),
            rule,
            tz: timeZone,
            ...(agent === undefined ? {} : { agent: agent.key, words: agent.words }),
            ...(agent?.choice === undefined ? {} : { choice: agent.choice }),
            ...(agent?.role === undefined ? {} : { role: agent.role }),
            request_id: request,
            ...(seen === undefined ? {} : { base: seen }),
          }),
        (result): Msg | undefined =>
          result.routine !== undefined
            ? {
                id: agent?.role === "refresh" ? "refresh.saidMade" : "routine.saidMade",
                values: { thing: result.routine.title },
              }
            : undefined,
        // "Repeat…" on a task is taken back as any change is; a new routine goes to the Trash.
        {
          ...(base === undefined ? {} : { base }),
          undo: true,
          ...("task" in made
            ? {}
            : { undone: { id: "toast.undid", values: { act: "add", thing: made.title } } }),
        },
      )
      .then(
        (result) => (result.routine === undefined ? {} : { ref: result.routine.ref }),
        (failed: unknown) => {
          // A picture the store lost is the window's to send again: it rejects with the refusal.
          if ("uploads" in made && lostUpload(failed) !== undefined) throw failed;
          if (!live.failed(failed)) say(refusalText(failed, t("routine.notSaved")));
          return undefined;
        },
      );
}
