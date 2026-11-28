// A space on the new storage, one tree of nodes, four levels of projects deep, for the browser tests
// that walk a tree space as a person. It is made empty before the service opens it, then filled
// through the service's entries as a person fills one: organize, add_tasks, complete_task,
// add_entry and write_page. Made-up text only. Tests only.
import { createSpace, type CheckedDriver, type Id } from "../../packages/storage/src/index.ts";
import { day } from "./days.ts";

/** A project of the tree: its ID, title and brief. */
export interface TreeProject {
  readonly id: string;
  readonly title: string;
  readonly brief: string;
}

/** A task of the tree: its ID, reference and title. */
export interface TreeTask {
  readonly id: string;
  readonly ref: string;
  readonly title: string;
}

/**
 * The tree, top down: Home (1) holds Renovation (2), which holds Kitchen (3), which holds Worktop
 * (4); Writing (1) holds Essays (2). Each project holds tasks of its own.
 */
export interface TreeSpace {
  readonly folder: string;
  readonly name: string;
  readonly home: TreeProject;
  readonly renovation: TreeProject;
  readonly kitchen: TreeProject;
  readonly worktop: TreeProject;
  readonly writing: TreeProject;
  readonly essays: TreeProject;
  /** In Worktop (4), for Today: its focus is today. Holds notes and a page. */
  readonly measure: TreeTask;
  /** In Worktop (4), waiting on the fitters. */
  readonly quote: TreeTask;
  /** In Kitchen (3). */
  readonly handles: TreeTask;
  /** In Renovation (2), for Review. */
  readonly electrician: TreeTask;
  /** In Home (1), due in a week. */
  readonly insurance: TreeTask;
  /** In Essays (2), in the backlog. */
  readonly rivers: TreeTask;
  /** In Kitchen (3), finished. */
  readonly tiles: TreeTask;
  /** The page on Kitchen (3): its title. */
  readonly page: string;
}

/** Makes the empty tree space in `folder` for `machine`, the service's own. */
export function makeTreeSpace(
  checked: CheckedDriver,
  folder: string,
  machine: Id<"m">,
): { readonly folder: string; readonly name: string } {
  const name = "Grove";
  createSpace(checked, folder, {
    name,
    refPrefix: "G",
    machineId: machine,
    ownerLabel: "user",
    tree: true,
  });
  return { folder, name };
}

/** One call of an entry on the tree space, as the person. */
export type TreeCall = (op: string, input: Record<string, unknown>) => Promise<unknown>;

/** Fills the opened tree space through the service's entries. */
export async function fillTreeSpace(call: TreeCall): Promise<Omit<TreeSpace, "folder" | "name">> {
  let sent = 0;
  // Each change is based on the space as the one before it left it.
  let base: string | undefined;
  const send = async (op: string, input: Record<string, unknown>): Promise<unknown> => {
    sent += 1;
    const answer = (await call(op, {
      ...input,
      request_id: `e2e-tree-fixture-${String(sent).padStart(4, "0")}`,
      // A finish and a text set whole change what is there: they go from the last read.
      ...(base !== undefined && (op === "task.finish" || input["action"] === "set")
        ? { base }
        : {}),
    })) as { as_of?: string };
    if (typeof answer.as_of === "string") base = answer.as_of;
    return answer;
  };
  const project = async (title: string, brief: string, under?: TreeProject) => {
    const made = (await send("group.manage", {
      action: "create",
      path: under === undefined ? title : `${under.id}/${title}`,
    })) as { group: { id: string } };
    const id = made.group.id;
    await send("page.write", { action: "set", target: id, brief });
    return { id, title, brief, top: under === undefined };
  };
  const task = async (
    title: string,
    under: TreeProject & { top: boolean },
    more: Record<string, unknown> = {},
  ): Promise<TreeTask> => {
    const made = (await send("task.add", {
      tasks: [{ title, ...(under.top ? { area: under.id } : { project: under.id }), ...more }],
    })) as { tasks: { id: string; ref: string }[] };
    const [one] = made.tasks;
    if (one === undefined) throw new Error("the tree fixture made no task");
    return { id: one.id, ref: one.ref, title };
  };

  const home = await project("Home", "The house, its money and its paperwork");
  const renovation = await project("Renovation", "The kitchen and the attic, this winter", home);
  const kitchen = await project("Kitchen", "New cupboards and a worktop", renovation);
  const worktop = await project("Worktop", "Oak or stone, fitted by March", kitchen);
  const writing = await project("Writing", "Essays and letters in progress");
  const essays = await project("Essays", "Short pieces for the quarterly", writing);

  const measure = await task("Measure the corner for the worktop", worktop, {
    focus: true,
    effort: "M",
  });
  const quote = await task("Ask two fitters for a quote", worktop, {
    status: "waiting",
    waiting_on: "The fitters' replies",
  });
  const handles = await task("Choose the cupboard handles", kitchen, { effort: "S" });
  const electrician = await task("Book the electrician", renovation, { status: "review" });
  const insurance = await task("Renew the home insurance", home, { due: day(7).iso });
  const rivers = await task("Draft the essay on rivers", essays, { status: "backlog" });
  const tiles = await task("Pick the wall tiles", kitchen);
  await send("task.finish", { task: tiles.ref });

  await send("entry.add", {
    task: measure.ref,
    kind: "note",
    text: "The corner is not square: allow two centimetres.",
  });
  await send("entry.add", {
    task: measure.ref,
    kind: "progress",
    text: "Measured twice, both walls.",
  });
  const page = "Worktop materials";
  await send("page.write", {
    action: "create",
    on: kitchen.id,
    title: page,
    brief: "What oak and stone each ask of the kitchen",
    body: "Oak wants oil twice a year. Stone wants a template before it is cut.",
  });
  await send("page.write", {
    action: "create",
    on: measure.ref,
    title: "Corner measurements",
    brief: "The corner's three lengths",
    body: "Left wall 182 cm, right wall 96 cm, depth 62 cm.",
  });

  const bare = ({ id, title, brief }: TreeProject): TreeProject => ({ id, title, brief });
  return {
    home: bare(home),
    renovation: bare(renovation),
    kitchen: bare(kitchen),
    worktop: bare(worktop),
    writing: bare(writing),
    essays: bare(essays),
    measure,
    quote,
    handles,
    electrician,
    insurance,
    rivers,
    tiles,
    page,
  };
}
