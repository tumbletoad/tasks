// Where a read's `under` is, as the page names a place: `under` is for a caller to send back, and
// a person never reads it raw.
import { nodeFor, trail, type Nodes } from "@ttasks/client/store";
import type { Msg } from "../row/model.ts";

/** A project's ID, which a person never reads. */
const PROJECT_ID = /^p_[0-9a-hjkmnp-tv-z]{26}$/u;
/** A task's reference, as `under` names the task a subtask is under. */
const TASK_REF = /^[A-Z]{1,6}-[1-9][0-9]{0,9}$/u;

/** The task `under` names when it is a subtask's parent's reference, such as M-38. */
export const parentRef = (under: string | undefined): string | undefined =>
  under !== undefined && TASK_REF.test(under) ? under : undefined;

/**
 * The titles of the projects `under` names, from the top, from the tree the page holds; a path the
 * tree no longer holds (a deleted project's) by its own names. None for no place, or a project the
 * tree does not hold that the read named by its ID.
 */
export function placeTitles(nodes: Nodes, under: string | undefined): readonly string[] {
  if (under === undefined || under === "") return [];
  const id = nodeFor(nodes, under);
  if (id !== undefined) return trail(nodes, id).map((node) => node.title);
  return PROJECT_ID.test(under) ? [] : under.split("/");
}

/** The place as a message, the levels joined as the page joins them; none for no place. */
export function placeMsg(nodes: Nodes, under: string | undefined): Msg | string | undefined {
  const titles = placeTitles(nodes, under);
  if (titles.length === 0) return undefined;
  return titles
    .slice(1)
    .reduce<Msg | string>(
      (above, title) => ({ id: "fact.areaProject", values: { area: above, project: title } }),
      titles[0] ?? "",
    );
}
