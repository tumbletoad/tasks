// The way from a task's window to the task before and after it in the list beneath: the main view's
// rows as they show, in their order. The place is the one the task had when the window came to it,
// so a task that leaves the list (checked off, moved) or moves in it (an agent started it) is no
// reason to lose it: the next task is the row that followed it there, if the list still shows it.

/** The list beneath, by its tasks' IDs, as the window's task found it there. */
export interface Walk {
  readonly task: string;
  readonly order: readonly string[];
}

/**
 * The walk for `task` now: the one it had, or the list's order the first time it holds the task.
 * None while the list does not hold it: a task opened from a link to elsewhere.
 */
export function arrive(
  walk: Walk | undefined,
  task: string | undefined,
  order: readonly string[] | undefined,
): Walk | undefined {
  if (task === undefined) return undefined;
  if (walk?.task === task) return walk;
  return order?.includes(task) === true ? { task, order } : undefined;
}

/** The tasks before and after the walk's in the list beneath, of those it still shows. */
export function neighbours(
  walk: Walk,
  order: readonly string[],
): { readonly previous: string | undefined; readonly next: string | undefined } {
  const shown = new Set(order);
  const at = walk.order.indexOf(walk.task);
  return {
    previous: walk.order.slice(0, at).findLast((id) => shown.has(id)),
    next: walk.order.slice(at + 1).find((id) => shown.has(id)),
  };
}
