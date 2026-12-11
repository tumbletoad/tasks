// The person's corrections of a task's text: its brief and its description through task.update (an
// emptied one taken away, an earlier version written back), a note's or a log entry's words
// through entry.edit. Each goes as the person, in turn with the page's other edits, from the base
// the editor opened at, and its toast's Undo or Ctrl+Z puts the words before back: words are a
// nuisance to type again.
import { useContext, useMemo } from "react";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import type { UploadedFile } from "../api.ts";
import { Session } from "../context.ts";
import type { Edits } from "../edit/edits.ts";
import { useEdits } from "../edit/useEdits.ts";
import type { Msg } from "../row/model.ts";

interface Task {
  readonly ref: string;
  /** What its toast names it by. */
  readonly title: string;
}

type TextWrite = (task: Task, words: string, base: string | undefined) => Promise<unknown>;

export interface TextWrites {
  readonly brief: TextWrite;
  /** With the pictures the words name as `attachment:N`. */
  readonly description: (
    task: Task,
    words: string,
    base: string | undefined,
    uploads?: readonly UploadedFile[],
  ) => Promise<unknown>;
  /**
   * A version of the description written back whole, as a new edit over the words read at `base`:
   * refused words are not kept, the version is still there to restore.
   */
  readonly restore: (task: Task, words: string, when: string, base: string) => Promise<unknown>;
  /** A note's or a log entry's words, by its reference (n3, l4). */
  readonly entry: (task: Task, entry: string, words: string, base: string) => Promise<unknown>;
}

function textWrites(client: Client, edits: Pick<Edits, "write">): TextWrites {
  const write = <T extends { as_of?: string; result?: unknown }>(
    send: (request: string, base: string | undefined) => Promise<T>,
    msg: Msg,
    base: string | undefined,
  ) => edits.write(send, () => msg, { base, undo: true, kept: true });
  return {
    brief: (task, words, base) =>
      write(
        (request, sent) =>
          client.task.update({
            task: task.ref,
            ...(words === "" ? { clear: ["brief" as const] } : { set: { brief: words } }),
            ...(sent === undefined ? {} : { base: sent }),
            request_id: request,
          }),
        { id: "toast.taskBrief", values: { thing: task.title } },
        base,
      ),
    description: (task, words, base, uploads) =>
      write(
        (request, sent) =>
          client.task.update({
            task: task.ref,
            description: { mode: "replace", text: words },
            ...(uploads === undefined ? {} : { uploads: [...uploads] }),
            ...(sent === undefined ? {} : { base: sent }),
            request_id: request,
          }),
        { id: "toast.taskDescription", values: { thing: task.title } },
        base,
      ),
    restore: (task, words, when, base) =>
      edits.write(
        (request, sent) =>
          client.task.update({
            task: task.ref,
            description: { mode: "replace", text: words },
            base: sent ?? base,
            request_id: request,
          }),
        () => ({ id: "toast.versionRestored", values: { name: task.title, when } }),
        { base, undo: true },
      ),
    entry: (task, entry, words, base) =>
      write(
        (request, sent) =>
          client.entry.edit({
            task: task.ref,
            entry,
            text: words,
            base: sent ?? base,
            request_id: request,
          }),
        {
          id: entry.startsWith("n") ? "toast.noteEdited" : "toast.entryEdited",
          values: { thing: task.title },
        },
        base,
      ),
  };
}

export function useTextWrites(): TextWrites {
  const { api } = useContext(Session);
  const edits = useEdits();
  return useMemo(() => textWrites(api.client, edits), [api, edits]);
}
