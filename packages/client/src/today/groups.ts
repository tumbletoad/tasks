// The open tasks by area and project (the area view's grouping, for the whole space): a pure function of
// the live rows, so every order is a unit test.
//
// - New first: quick captures and tasks without an area that wait to be sorted, newest first.
// - Then each area with open tasks, in the space's order, with its colour slot (a stored
//   slot when the area has one, else its place in the order, so a theme switch keeps the mapping).
//   Inside an area, the tasks without a project, then each project that holds tasks, at any
//   depth, in the tree's order, named by its path from below the area.
// - Then tasks with no area that are not in the Inbox.
// - Inside a group: open first, then the other statuses, backlog last, then position.
// Each task appears exactly once.
import type { NodeRow, TaskRow } from "../store/rows.ts";
import { childrenOf, isUnder, topLevel, trail, type Nodes } from "../store/tree.ts";

interface Section {
  readonly key: string;
  /** The project's title; none for an area's tasks without a project. */
  readonly title?: string;
  readonly tasks: readonly TaskRow[];
}

/** A fact a view or group may already state, so its rows leave it out. */
export type Fact = "area" | "project" | "status" | "blocked_on" | "due";

/** The keys of the headings these groupings name: each app maps them to its own words. */
type GroupLabel = "group.nobody" | "nav.new" | "nav.review";

/** A list's group. `Label` is the keys its heading may take: an app's own groups add theirs. */
export interface Group<Label extends string = GroupLabel> {
  readonly key: string;
  /**
   * `section`: one of Today's sections, a small muted heading and no dot. `label`: the
   * same small heading with its own text (a person in Blocked, a month in Completed, New and Review
   * in the Inbox). `flat`: no heading at all (New, Review, the area view, whose side menu item names
   * it). `project`: a project under the one on screen, its heading opening it.
   */
  readonly kind: "new" | "area" | "loose" | "section" | "label" | "flat" | "project";
  /** The area's title (new and loose groups take theirs from the messages). */
  readonly title?: string;
  /** A project group's project: the heading opens it. */
  readonly node?: string;
  /** A section's heading, by its key. */
  readonly label?: Label;
  /** The heading's values, such as the effort a search's group holds. */
  readonly labelValues?: Readonly<Record<string, string>>;
  /** The area's colour slot, 1 to 8. */
  readonly slot?: number;
  /** Its rows are drawn as Completed draws them, whatever the list's view: a search's Completed. */
  readonly finished?: boolean;
  /** The heading's one action, such as the Trash's `"Restore these`" for its change. */
  readonly action?: { readonly label: string; readonly run: () => void };
  /** A short line after the heading's name, such as how a project stands. */
  readonly line?: string;
  /** What the group states beyond its view, such as the Inbox's Review its rows' status. */
  readonly implies?: readonly Fact[];
  /** The heading folds its rows away: whether they show, and the person's fold or unfold. */
  readonly fold?: { readonly open: boolean; readonly toggle: () => void };
  readonly sections: readonly Section[];
}

const STATUS_RANK: Readonly<Record<string, number>> = { open: 0, review: 1, blocked: 2 };
const rank = (status: string): number => (status === "backlog" ? 9 : (STATUS_RANK[status] ?? 5));

const byPosition = (a: { position: string; id: string }, b: { position: string; id: string }) =>
  a.position < b.position
    ? -1
    : a.position > b.position
      ? 1
      : a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : 0;

const byStatusThenPosition = (a: TaskRow, b: TaskRow) =>
  rank(a.status) - rank(b.status) || byPosition(a, b);

const newestFirst = (a: TaskRow, b: TaskRow) => b.created_at - a.created_at || byPosition(a, b);

/** An area's slot: the stored one (1 to 8), else its place in the order, wrapping after 8. */
export function slotOf(area: NodeRow, index: number): number {
  const stored = Number(area.color);
  return Number.isInteger(stored) && stored >= 1 && stored <= 8 ? stored : (index % 8) + 1;
}

/** Every area's slot, by its ID (the same slots the area headings use). */
export function areaSlots(nodes: Nodes): ReadonlyMap<string, number> {
  return new Map(topLevel(nodes).map((area, i) => [area.id, slotOf(area, i)]));
}

/** An archived area or project: kept, with its tasks, but out of the places work is filed into. */
const archived = (node: NodeRow): boolean => node.state === "archived";

/**
 * The group that keeps an area's or project's page archived: the project itself, else its area.
 * None while both are live.
 */
export function archivedGroup(
  area: NodeRow | undefined,
  project?: NodeRow,
):
  | { readonly kind: "area"; readonly row: NodeRow }
  | { readonly kind: "project"; readonly row: NodeRow }
  | undefined {
  if (project !== undefined && archived(project)) return { kind: "project", row: project };
  if (area !== undefined && archived(area)) return { kind: "area", row: area };
  return undefined;
}

/**
 * The areas and projects new work can be filed into: live ones at any depth, and none below an
 * archived one.
 */
export function liveGroups(nodes: Nodes): {
  readonly areas: NodeRow[];
  readonly projects: NodeRow[];
} {
  const areas = topLevel(nodes).filter((a) => !archived(a));
  const below = (id: string): NodeRow[] =>
    childrenOf(nodes, id)
      .filter((p) => !archived(p))
      .flatMap((p) => [p, ...below(p.id)]);
  return { areas, projects: areas.flatMap((a) => below(a.id)) };
}

/** A project in the side menu, at its depth (1 at the top), with its colour and what lies under it. */
export interface TreeEntry {
  readonly node: NodeRow;
  readonly depth: number;
  /** Its top-level project's colour slot. */
  readonly slot: number;
  readonly children: readonly TreeEntry[];
}

/** An archived project under Archived: the live projects above it, then it with all it holds. */
export interface ShelvedEntry extends TreeEntry {
  readonly above: readonly NodeRow[];
}

/**
 * The side menu's tree, in the space's order: the live projects at every depth, each with its
 * live projects; under Archived each archived project whose projects above are live, with
 * everything under it. A project keeps the colour of its top-level project among all of them, so
 * archiving one recolours no other.
 */
export function sidebarTree(nodes: Nodes): {
  readonly live: readonly TreeEntry[];
  readonly archived: readonly ShelvedEntry[];
} {
  const shelved: ShelvedEntry[] = [];
  /** `above` while the walk is in the live tree, where an archived project leaves for Archived. */
  const walk = (
    node: NodeRow,
    depth: number,
    slot: number,
    above: readonly NodeRow[] | undefined,
  ): TreeEntry => {
    const children: TreeEntry[] = [];
    const path = above === undefined ? undefined : [...above, node];
    for (const child of childrenOf(nodes, node.id)) {
      if (path !== undefined && archived(child)) {
        shelved.push({ ...walk(child, depth + 1, slot, undefined), above: path });
      } else children.push(walk(child, depth + 1, slot, path));
    }
    return { node, depth, slot, children };
  };
  const live: TreeEntry[] = [];
  topLevel(nodes).forEach((node, index) => {
    const slot = slotOf(node, index);
    if (archived(node)) shelved.push({ ...walk(node, 1, slot, undefined), above: [] });
    else live.push(walk(node, 1, slot, []));
  });
  return { live, archived: shelved };
}

export function groupTasks(tasks: Iterable<TaskRow>, nodes: Nodes): Group[] {
  const fresh: TaskRow[] = [];
  const loose: TaskRow[] = [];
  const inArea = new Map<string, TaskRow[]>();
  for (const task of tasks) {
    const area = trail(nodes, task.parent)[0];
    if (area === undefined) {
      (task.inbox ? fresh : loose).push(task);
      continue;
    }
    const list = inArea.get(area.id) ?? [];
    list.push(task);
    inArea.set(area.id, list);
  }
  const groups: Group[] = [];
  if (fresh.length > 0) {
    groups.push({
      key: "new",
      kind: "new",
      sections: [{ key: "new", tasks: fresh.sort(newestFirst) }],
    });
  }
  topLevel(nodes).forEach((area, index) => {
    const list = inArea.get(area.id);
    if (list === undefined) return;
    const sections: Section[] = [];
    const own = list.filter((t) => t.parent === area.id);
    if (own.length > 0) {
      sections.push({ key: `${area.id}:none`, tasks: own.sort(byStatusThenPosition) });
    }
    // Each project that holds tasks, at any depth, under its path from below the area.
    const add = (node: NodeRow, title: string) => {
      const inProject = list.filter((t) => t.parent === node.id);
      if (inProject.length > 0) {
        sections.push({ key: node.id, title, tasks: inProject.sort(byStatusThenPosition) });
      }
      for (const below of childrenOf(nodes, node.id)) add(below, `${title} › ${below.title}`);
    };
    for (const project of childrenOf(nodes, area.id)) add(project, project.title);
    groups.push({
      key: area.id,
      kind: "area",
      title: area.title,
      slot: slotOf(area, index),
      sections,
    });
  });
  if (loose.length > 0) {
    groups.push({
      key: "loose",
      kind: "loose",
      sections: [{ key: "loose", tasks: loose.sort(byStatusThenPosition) }],
    });
  }
  return groups;
}

/** How a view groups the tasks it holds: the list hands it the view's rows and the space's tree. */
export type GroupTasks = (tasks: Iterable<TaskRow>, nodes: Nodes) => Group[];

/** One list without a heading, newest first (New and Review). */
export const flatGroups: GroupTasks = (tasks) => {
  const list = [...tasks].sort(newestFirst);
  return list.length === 0
    ? []
    : [{ key: "flat", kind: "flat", sections: [{ key: "flat", tasks: list }] }];
};

/** A person's name as a group's key: the same person whatever the case or the spaces around it. */
const personKey = (name: string): string => name.trim().toLocaleLowerCase();

const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * Blocked: one group per person waited on, the person as its heading, in the order of
 * their names; then the tasks that name no one. Inside a group: the space's order.
 */
export const personGroups: GroupTasks = (tasks) => {
  const people = new Map<string, { title: string; tasks: TaskRow[] }>();
  const nobody: TaskRow[] = [];
  for (const task of tasks) {
    const name = task.blocked_on?.trim() ?? "";
    if (name === "") {
      nobody.push(task);
      continue;
    }
    const key = personKey(name);
    const known = people.get(key);
    if (known === undefined) people.set(key, { title: name, tasks: [task] });
    else known.tasks.push(task);
  }
  const order = byPosition;
  const groups: Group[] = [...people]
    .sort(([ka, a], [kb, b]) => names.compare(a.title, b.title) || (ka < kb ? -1 : 1))
    .map(([key, person]) => ({
      key: `p:${key}`,
      kind: "label",
      title: person.title,
      sections: [{ key: `p:${key}`, tasks: person.tasks.sort(order) }],
    }));
  if (nobody.length > 0) {
    groups.push({
      key: "p:",
      kind: "label",
      label: "group.nobody",
      sections: [{ key: "p:", tasks: nobody.sort(order) }],
    });
  }
  return groups;
};

/**
 * A project's screen, for a project at any depth: its own tasks under no heading, then each
 * project directly under it as a headed group of everything beneath it: that project's own tasks,
 * then each deeper project's under its trail from there. A live project below is there with
 * nothing open too, so the screen always leads to it; an archived one only while it holds tasks.
 */
export function subtreeGroups(project: string): GroupTasks {
  return (tasks, nodes) => {
    const byParent = new Map<string, TaskRow[]>();
    for (const task of tasks) {
      // A task the list keeps though it sits elsewhere now (the expanded one) stays with the
      // project's own tasks.
      const parent = isUnder(nodes, task.parent, project) ? task.parent : project;
      const list = byParent.get(parent) ?? [];
      list.push(task);
      byParent.set(parent, list);
    }
    const own = (id: string) => [...(byParent.get(id) ?? [])].sort(byStatusThenPosition);
    const groups: Group[] = [];
    const mine = own(project);
    if (mine.length > 0) {
      groups.push({ key: project, kind: "flat", sections: [{ key: project, tasks: mine }] });
    }
    for (const child of childrenOf(nodes, project)) {
      const sections: Section[] = [];
      const add = (node: NodeRow, title: string | undefined) => {
        const list = own(node.id);
        if (list.length > 0) {
          sections.push({ key: node.id, ...(title === undefined ? {} : { title }), tasks: list });
        }
        for (const below of childrenOf(nodes, node.id)) {
          add(below, title === undefined ? below.title : `${title} › ${below.title}`);
        }
      };
      add(child, undefined);
      if (sections.length === 0 && archived(child)) continue;
      groups.push({ key: child.id, kind: "project", title: child.title, node: child.id, sections });
    }
    return groups;
  };
}
