// What the phone's Search finds among the rows it holds: the open tasks whose title or the name of
// the project they sit in holds every word typed, then the live projects whose name holds them
// all, as Browse lists them. A project's name finds its own tasks, not those of the projects below
// it: those are one tap away in its list.
// Case and accents do not count. Finished tasks, notes and pages are on the computer only.
import type { NodeRow, TaskRow } from "../store/rows.ts";
import { sidebarTree, type TreeEntry } from "./groups.ts";

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export interface Found {
  readonly tasks: readonly TaskRow[];
  readonly projects: readonly TreeEntry[];
}

export function searchOf(
  query: string,
  tasks: Iterable<TaskRow>,
  nodes: ReadonlyMap<string, NodeRow>,
): Found {
  const words = fold(query)
    .split(/\s+/u)
    .filter((word) => word !== "");
  if (words.length === 0) return { tasks: [], projects: [] };
  const holds = (text: string) => {
    const folded = fold(text);
    return words.every((word) => folded.includes(word));
  };
  const place = (task: TaskRow) => {
    const node = nodes.get(task.parent);
    return node?.kind === "project" ? node.title : "";
  };
  // A task found by its own title comes before one found through its project.
  const found = [...tasks]
    .filter((task) => holds(`${task.title} ${place(task)}`))
    .map((task) => ({ task, own: holds(task.title) }))
    .sort((a, b) => Number(b.own) - Number(a.own) || names.compare(a.task.title, b.task.title))
    .map(({ task }) => task);
  const flat = (entry: TreeEntry): TreeEntry[] => [entry, ...entry.children.flatMap(flat)];
  const projects = sidebarTree(nodes)
    .live.flatMap(flat)
    .filter((entry) => holds(entry.node.title));
  return { tasks: found, projects };
}
