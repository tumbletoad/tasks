// The space's tree as the store holds it: nodes by ID, the space at the root and each project under
// its parent. A task's `parent` names a node. The page calls a project at the top an area.
import type { NodeRow, TaskRow } from "./rows.ts";

export type Nodes = ReadonlyMap<string, NodeRow>;

/** Siblings in their order: by position, then by ID. */
export const byNodeOrder = (a: NodeRow, b: NodeRow): number => {
  const x = a.position ?? "";
  const y = b.position ?? "";
  if (x !== y) return x < y ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** The projects directly under `id`, archived ones too, in their order. */
export function childrenOf(nodes: Nodes, id: string): NodeRow[] {
  return [...nodes.values()]
    .filter((node) => node.kind === "project" && node.parent === id)
    .sort(byNodeOrder);
}

/**
 * The projects from the top down to `id`, `id` last: none for the space, or for a node the store
 * does not hold.
 */
export function trail(nodes: Nodes, id: string | undefined): NodeRow[] {
  const out: NodeRow[] = [];
  let node = id === undefined ? undefined : nodes.get(id);
  while (node?.kind === "project") {
    out.unshift(node);
    node = node.parent === undefined ? undefined : nodes.get(node.parent);
  }
  return out;
}

/**
 * Where a node lies as a task's place is named: the project at the top, which gives its colour,
 * and the node itself when it lies deeper. Neither for the space.
 */
export function placeOf(
  nodes: Nodes,
  id: string | undefined,
): readonly [NodeRow | undefined, NodeRow | undefined] {
  const path = trail(nodes, id);
  return [path[0], path.length > 1 ? path.at(-1) : undefined];
}

/** Whether `id` is `node` or lies below it. */
export const isUnder = (nodes: Nodes, id: string | undefined, node: string): boolean =>
  trail(nodes, id).some((n) => n.id === node);

/** The projects at the top, under the space, archived ones too, in their order. */
export function topLevel(nodes: Nodes): NodeRow[] {
  const space = [...nodes.values()].find((node) => node.kind === "space");
  return space === undefined ? [] : childrenOf(nodes, space.id);
}

/**
 * The project a read's `under` names, wholly: by its ID, or by its path from the top; none when
 * the tree here does not hold it (a step's `under` names a task, a deleted project is gone).
 */
export function nodeFor(nodes: Nodes, under?: string): string | undefined {
  if (under === undefined || under === "") return undefined;
  if (nodes.get(under)?.kind === "project") return under;
  let at = [...nodes.values()].find((n) => n.kind === "space")?.id;
  for (const name of under.split("/")) {
    if (at === undefined) return undefined;
    at = childrenOf(nodes, at).find((p) => p.kind === "project" && p.title === name)?.id;
  }
  return at;
}

/**
 * The node a read's `under` puts a row in: its project by ID, else as far as its path is found
 * from the top, else the space.
 */
export function nodeAt(nodes: Nodes, under?: string): string {
  if (under !== undefined && nodes.get(under)?.kind === "project") return under;
  let at = [...nodes.values()].find((n) => n.kind === "space")?.id ?? "";
  for (const name of under?.split("/") ?? []) {
    const next = childrenOf(nodes, at).find((p) => p.kind === "project" && p.title === name);
    if (next === undefined) break;
    at = next.id;
  }
  return at;
}

/** The title of the task `task` is a step of, while `tasks` holds that task. */
export function aboveTitle(
  task: Pick<TaskRow, "above">,
  tasks: ReadonlyMap<string, Pick<TaskRow, "title">>,
): string | undefined {
  return task.above === undefined ? undefined : tasks.get(task.above)?.title;
}

/** A task's steps on a tree: the tasks whose `above` it is, in their order. */
export function stepsOf<T extends Pick<TaskRow, "id" | "above" | "position">>(
  tasks: Iterable<T>,
  id: string,
): T[] {
  return [...tasks]
    .filter((t) => t.above === id)
    .sort((a, b) =>
      a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1,
    );
}

/** The open tasks at any depth below task `id`, nearest first: what finishing it asks about. */
export function openBelow<T extends Pick<TaskRow, "id" | "above" | "position" | "lifecycle">>(
  tasks: Iterable<T>,
  id: string,
): T[] {
  const all = [...tasks];
  const out: T[] = [];
  let level = [id];
  while (level.length > 0) {
    const next = level.flatMap((above) => stepsOf(all, above));
    out.push(...next.filter((t) => t.lifecycle === "active"));
    level = next.map((t) => t.id);
  }
  return out;
}
