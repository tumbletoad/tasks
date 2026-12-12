// The person's writes to the library: a page's title, brief or body, a version written back, the
// Trash and back, and a node's brief, description (a version of it too) and text for agents. Each
// goes in turn with the page's other edits, from the base the screen read. A new page, a page's
// words, its Trash and a node's texts are Undo's kinds, as a task's words are: their toasts offer
// Undo, and a new page's Undo moves it to the Trash.
import { useContext, useMemo } from "react";
import type { UploadedFile } from "../api.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import type { Msg } from "../row/model.ts";

export interface LibraryWrites {
  /**
   * A new page on the space, an area or a project, with its title alone: a person is never made to
   * write a brief. Resolves with its reference.
   */
  readonly create: (on: string, title: string) => Promise<string>;
  /** A page's title, brief or body, whole. */
  readonly page: (
    ref: string,
    set: {
      readonly title?: string;
      readonly brief?: string;
      readonly body?: string;
      /** The pictures the body names as `attachment:N`. */
      readonly uploads?: readonly UploadedFile[];
    },
    base: string | undefined,
  ) => Promise<unknown>;
  /** Writes the version change `seq` made back, as a new edit over the body read at `base`. */
  readonly restore: (ref: string, seq: number, when: string, base: string) => Promise<unknown>;
  readonly trash: (ref: string) => Promise<unknown>;
  readonly untrash: (ref: string) => Promise<unknown>;
  /** The space's, an area's or a project's brief or description, whole. */
  readonly node: (
    target: string,
    set: {
      readonly brief?: string;
      readonly description?: string;
      /** The pictures the description names as `attachment:N`. */
      readonly uploads?: readonly UploadedFile[];
    },
    base: string | undefined,
  ) => Promise<unknown>;
  /**
   * A version of the space's, an area's or a project's description written back whole, as a new
   * edit over the words read at `base`; its toast names `name` and the version's `when`.
   */
  readonly restoreDescription: (
    target: string,
    words: string,
    name: string,
    when: string,
    base: string,
  ) => Promise<unknown>;
  /** The person's text for agents on the space, an area or a project, whole; empty takes it away. */
  readonly instruct: (target: string, text: string, base: string | undefined) => Promise<unknown>;
}

export function useLibraryWrites(): LibraryWrites {
  const { api } = useContext(Session);
  const edits = useEdits();
  return useMemo(() => {
    const calls = api.client;
    const write = <T extends { as_of?: string; result?: unknown }>(
      send: (request: string, base: string | undefined) => Promise<T>,
      msg: Msg,
      base?: string,
      kept = false,
    ) => edits.write(send, () => msg, { base, undo: true, kept });
    return {
      create: (on, title) =>
        edits
          .write(
            (request) => calls.page.write({ action: "create", on, title, request_id: request }),
            (value) =>
              "target" in value
                ? { id: "toast.pageMade", values: { ref: value.target } }
                : undefined,
            { undo: true, undone: { id: "toast.undid", values: { act: "add", thing: title } } },
          )
          .then((value) => ("target" in value ? value.target : "")),
      page: (ref, { uploads, ...set }, base) =>
        write(
          (request, sent) =>
            calls.page.write({
              action: "set",
              target: ref,
              ...set,
              ...(uploads === undefined ? {} : { uploads: [...uploads] }),
              ...(sent === undefined ? {} : { base: sent }),
              request_id: request,
            }),
          { id: "toast.pageChanged", values: { ref } },
          base,
          true,
        ),
      restore: (ref, seq, when, base) =>
        write(
          (request, sent) =>
            calls.page.write({
              action: "set",
              target: ref,
              from_seq: seq,
              base: sent ?? base,
              request_id: request,
            }),
          { id: "toast.versionRestored", values: { name: ref, when } },
          base,
        ),
      trash: (ref) =>
        write(
          (request) => calls.page.write({ action: "trash", target: ref, request_id: request }),
          { id: "toast.pageTrashed", values: { ref } },
        ),
      untrash: (ref) =>
        write(
          (request) => calls.page.write({ action: "restore", target: ref, request_id: request }),
          { id: "toast.pageRestoredFromTrash", values: { ref } },
        ),
      node: (target, { uploads, ...set }, base) =>
        write(
          (request, sent) =>
            calls.page.write({
              action: "set",
              target,
              ...set,
              ...(uploads === undefined ? {} : { uploads: [...uploads] }),
              ...(sent === undefined ? {} : { base: sent }),
              request_id: request,
            }),
          { id: set.brief === undefined ? "toast.description" : "toast.brief" },
          base,
          true,
        ),
      restoreDescription: (target, words, name, when, base) =>
        write(
          (request, sent) =>
            calls.page.write({
              action: "set",
              target,
              description: words,
              base: sent ?? base,
              request_id: request,
            }),
          { id: "toast.versionRestored", values: { name, when } },
          base,
        ),
      instruct: (target, text, base) =>
        write(
          (request, sent) =>
            calls.node.instruct({ target, text, base: sent ?? base ?? "", request_id: request }),
          { id: "toast.forAgents" },
          base,
          true,
        ),
    } satisfies LibraryWrites;
  }, [api, edits]);
}
