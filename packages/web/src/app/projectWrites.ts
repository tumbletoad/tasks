// A tree project's name and place, changed from its screen through organize, in turn with the
// page's other edits and from the base the screen read: a change made elsewhere since is a
// conflict, never overwritten. A move is a step Undo takes back, as the service counts it; a rename
// is put back by renaming again.
import { useContext, useMemo } from "react";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import type { Msg } from "../row/model.ts";

export interface ProjectWrites {
  readonly rename: (project: string, name: string, base: string | undefined) => Promise<unknown>;
  /** A project into the project `under`, or to the top; `where` names that place in the toast. */
  readonly move: (
    project: { readonly id: string; readonly title: string },
    under: string | undefined,
    where: string,
    base: string | undefined,
  ) => Promise<unknown>;
}

export function useProjectWrites(): ProjectWrites {
  const { api } = useContext(Session);
  const edits = useEdits();
  return useMemo(() => {
    const manage = (
      input: { readonly action: "rename" | "move"; readonly path: string; readonly to: string },
      done: {
        readonly id: "project.renamed" | "toast.moved";
        readonly values: Record<string, string>;
      },
      base: string | undefined,
      undone?: Msg,
    ) =>
      edits.write(
        (request, sent) =>
          api.client.group.manage({
            ...input,
            mode: "apply",
            request_id: request,
            ...(sent === undefined ? {} : { base: sent }),
          }),
        (result) => (result.result === "no_change" ? undefined : done),
        { base, ...(undone === undefined ? {} : { undo: true, undone }) },
      );
    return {
      rename: (project, name, base) =>
        manage(
          { action: "rename", path: project, to: name },
          { id: "project.renamed", values: { name } },
          base,
        ),
      move: (project, under, where, base) =>
        manage(
          // The tree's word for its top.
          { action: "move", path: project.id, to: under ?? "space" },
          { id: "toast.moved", values: { value: where, thing: project.title } },
          base,
          { id: "toast.undone", values: { thing: project.title } },
        ),
    };
  }, [api, edits]);
}
