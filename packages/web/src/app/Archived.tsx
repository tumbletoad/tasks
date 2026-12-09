// Archive and Unarchive, and the line at the top of an archived project's screen: it says the
// project is archived and brings it back. A project under an archived one is archived with it, so
// the line there brings back that project, and says so.
import { useContext } from "react";
import { Button } from "react-aria-components";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { isUnder, trail, type NodeRow } from "@ttasks/client/store";
import type { Msg } from "../row/model.ts";
import type { LiveState } from "../live.ts";
import { useLive } from "../store/hooks.ts";
import css from "./Archived.module.css";
import { classes } from "./css.ts";
import { useToast } from "./frame.ts";

const styles = classes(css, ["act", "line", "words"]);

/**
 * The routines under a group that are on (or, with `paused`, paused) as the page holds them.
 * Archiving pauses them, and neither its Undo nor Unarchive switches them on: resuming may start an
 * agent's run at once, so it stays the person's own act, in Routines.
 */
function routinesUnder(state: LiveState, group: string, paused: boolean): number {
  let n = 0;
  for (const r of state.routines.values()) {
    if (r.lifecycle !== "active" || r.deleted_at !== undefined || r.paused !== paused) continue;
    if (isUnder(state.nodes, r.parent, group)) n += 1;
  }
  return n;
}

/**
 * Unarchive a group, with an Undo toast: the group is back in the sidebar, or, for a project whose
 * area stays archived, it is unarchived and stays under Archived with that area. Which of the two
 * is what the write's answer says of the project's area, so an area archived a moment ago, which
 * the page has not heard of yet, is still named. Resolves true once the service has the group
 * live; a refusal is said in a toast.
 */
export function useUnarchive(): (group: Pick<NodeRow, "id" | "title">) => Promise<boolean> {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  return (group) => {
    const name = group.title;
    const routines = routinesUnder(live.getState(), group.id, true);
    return edits
      .write(
        (request, base) =>
          api.client.group.manage({
            action: "unarchive",
            path: group.id,
            request_id: request,
            ...(base === undefined ? {} : { base }),
          }),
        (result): Msg => {
          const stays = result.project?.archived_in;
          return stays === undefined
            ? { id: "archived.back", values: { thing: name, routines } }
            : {
                id: "archived.backInProject",
                // Where no path names it, the answer gives its ID: the page has its name.
                values: {
                  thing: name,
                  area: live.getState().nodes.get(stays)?.title ?? stays,
                  routines,
                },
              };
        },
        { undo: true },
      )
      .then(
        () => true,
        (failed: unknown) => {
          if (!live.failed(failed)) say(refusalText(failed, t("archived.notBack")));
          return false;
        },
      );
  };
}

/**
 * Archive a project, with an Undo toast: it moves under Archived in the sidebar, and its screen
 * then begins with the way back. The toast says how many of its routines it paused, and its Undo
 * that they stay paused. Resolves true once the service has it archived; a refusal is said
 * in a toast.
 */
export function useArchive(): (group: Pick<NodeRow, "id" | "title">) => Promise<boolean> {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  return (group) => {
    const routines = routinesUnder(live.getState(), group.id, false);
    return edits
      .write(
        (request, base) =>
          api.client.group.manage({
            action: "archive",
            path: group.id,
            request_id: request,
            ...(base === undefined ? {} : { base }),
          }),
        (): Msg => ({ id: "archived.done", values: { thing: group.title, routines } }),
        {
          undo: true,
          ...(routines === 0
            ? {}
            : { undone: { id: "archived.undone", values: { thing: group.title, routines } } }),
        },
      )
      .then(
        () => true,
        (failed: unknown) => {
          if (!live.failed(failed)) say(refusalText(failed, t("archived.notDone")));
          return false;
        },
      );
  };
}

/**
 * What keeps a project archived: the nearest archived project from it up, itself or one it is in,
 * since unarchiving that one brings it back. None for a live project.
 */
export function shelvedOf(
  nodes: Parameters<typeof trail>[0],
  project: string,
): { readonly shelved: NodeRow; readonly byArea: boolean } | undefined {
  const path = trail(nodes, project);
  const shelved = path[path.findLastIndex((node) => node.state === "archived")];
  return shelved === undefined ? undefined : { shelved, byArea: shelved.id !== project };
}

export function ArchivedLine({ project }: { readonly project: string }) {
  const t = useT();
  const unarchive = useUnarchive();
  const state = useLive();
  const found = shelvedOf(state.nodes, project);
  if (found === undefined) return null;
  const { shelved, byArea } = found;
  const name = shelved.title;

  return (
    <div className={styles.line} data-part="archived-line">
      <span className={styles.words} dir="auto">
        {byArea ? t("archived.inProject", { area: name }) : t("archived.line")}
      </span>
      <Button
        className={styles.act}
        onPress={() => {
          void unarchive(shelved);
        }}
      >
        {byArea ? t("archived.unarchiveArea", { area: name }) : t("archived.unarchive")}
      </Button>
    </div>
  );
}
