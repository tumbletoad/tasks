// A project of a tree space named by its path of any depth, as every tool names one, and organize's
// list as the tree.
// Each part of a path is a project's ID, or the name of a project in the level before it, ignoring
// case, or that name as a folder name; an ID after the first part lies in the level before it. To
// find a project, the first part may name one at any depth when none at the top has its name; a
// path that makes a project is read from the top. Of several, the one named exactly wins, then a
// live one; still several is ambiguous, with their paths in `data.suggestions`. A part that names
// nothing is not found, with the paths of close names in `data.suggestions` (stored names never
// reach a message). A renamed project answers to its new name only: its former name, which its
// folder keeps until a refresh, is answered with the project's path. Where a call makes a project, the parts
// after the last one found are new: a new one that is a former name or close to an existing name is
// refused, except the last when the call asks for a project by that name.
import { AppError, GROUP_PAGE, PLACE_MAX } from "@ttasks/contracts";
import { folderForm, isId } from "@ttasks/storage";
import { way, type Face } from "./errors.ts";
import { fold, typoOf } from "./groups.ts";

export /** A project of a tree space as organize names and lists it. */
interface TreeProject {
  readonly id: string;
  /** The node it sits in: the space or another project. */
  readonly parent: string;
  readonly title: string;
  /** Its folder's name among the readable files: after a rename, its former name until a refresh. */
  readonly slug: string;
  readonly position: string;
  readonly archived: boolean;
}

/** A project as its path names it. */
type Placed = Pick<TreeProject, "id" | "parent" | "title">;

/** A project as organize's list shows it. */
export interface ListedProject extends TreeProject {
  /** Open tasks anywhere below it, its projects' and subtasks included, each once. */
  readonly active: number;
}

/** At most this many close names or IDs in a refusal. */
const SUGGESTIONS = 5;

const named = (project: TreeProject, wanted: string): boolean =>
  fold(project.title) === fold(wanted) ||
  (folderForm(project.title) !== "" && folderForm(project.title) === fold(wanted));

/** Of the projects a name matches, the one it names: exactly by its title, then a live one. */
function narrowed(found: readonly TreeProject[], wanted: string): readonly TreeProject[] {
  let out = found;
  for (const keep of [(p: TreeProject) => p.title === wanted, (p: TreeProject) => !p.archived]) {
    const kept = out.filter(keep);
    if (kept.length > 0) out = kept;
  }
  return out;
}

/** A name that reads as a task's reference, as UNDER_PATH's GLOB '[A-Z]*-[1-9]*' does. */
const REF_LIKE = /^[A-Z].*-[1-9]/su;

/**
 * How a call names `project`, by the rule storage's UNDER_PATH gives a task's place: its names
 * from the top joined by `/`, or its ID where that path would not name it alone (a level's name
 * holds a `/`, a sibling has the same name, the one name at the top reads as `space` or as a
 * task's reference, or the path is longer than a place takes).
 */
export function pathOf(projects: readonly Placed[], project: Placed): string {
  const levels: Placed[] = [];
  for (let at: Placed | undefined = project; at !== undefined;) {
    levels.unshift(at);
    const parent: string = at.parent;
    at = projects.find((p) => p.id === parent);
  }
  const plain = levels.every(
    (level) =>
      !level.title.includes("/") &&
      !projects.some(
        (p) => p.parent === level.parent && p.id !== level.id && p.title === level.title,
      ),
  );
  const top =
    levels.length === 1 &&
    (project.title.toLowerCase() === "space" || REF_LIKE.test(project.title));
  const path = levels.map((p) => p.title).join("/");
  return plain && !top && path.length <= PLACE_MAX ? path : project.id;
}

/** How to name each of `found` in a next call. */
const namesOf = (projects: readonly TreeProject[], found: readonly TreeProject[]): string[] =>
  found.slice(0, SUGGESTIONS).map((p) => pathOf(projects, p));

const closeTo = (
  projects: readonly TreeProject[],
  level: readonly TreeProject[],
  wanted: string,
): string[] =>
  namesOf(
    projects,
    level.filter((p) => {
      const folder = folderForm(p.title);
      return typoOf(fold(p.title), fold(wanted)) || (folder !== "" && typoOf(folder, fold(wanted)));
    }),
  );

/** The projects of `level` whose folder still has the name `wanted`: renamed from it. */
const renamedFrom = (
  projects: readonly TreeProject[],
  level: readonly TreeProject[],
  wanted: string,
): string[] =>
  namesOf(
    projects,
    level.filter((p) => p.slug === folderForm(wanted) && p.slug !== folderForm(p.title)),
  );

const RENAMED = "No project has this name now: the project that had it was renamed.";

function notFound(
  field: string,
  suggestions: readonly string[],
  face: Face,
  issue = "No such project",
): AppError {
  return new AppError({
    code: "not_found",
    message: "No project has this name.",
    hint:
      typeof face === "object"
        ? `List the names: ${String(way(face, "group.manage", "list"))}`
        : "Call organize with action list for the names.",
    data: {
      issues: [{ path: field, message: issue }],
      ...(suggestions.length === 0 ? {} : { suggestions }),
    },
  });
}

/** A project's former name, which names it no more. */
const renamed = (field: string, paths: readonly string[]): AppError =>
  new AppError({
    code: "not_found",
    message: RENAMED,
    hint: "Use its new name: see the suggestions.",
    data: { issues: [{ path: field, message: "A former name" }], suggestions: paths },
  });

/**
 * A new project's name that is a project's former name, or close to a name there: most likely
 * that project, renamed or mistyped.
 */
function closeName(field: string, close: readonly string[], face: Face, former = false): AppError {
  const tool = way(face, "group.manage", 'create "<project>/<project>"');
  const how =
    tool === undefined ? "" : face === "mcp" ? ` with ${tool} action create` : `: ${tool}`;
  return new AppError({
    code: "invalid_input",
    message: former ? RENAMED : "No project has this name, and one is close to it.",
    hint: `${former ? "Use its new name" : "Use the existing name"} if it is the same project: see the suggestions. If it is another one, create it first${how}, then use its name.`,
    data: {
      issues: [{ path: field, message: former ? "A former name" : "Close to an existing name" }],
      suggestions: close,
    },
  });
}

/** Refuses a new project's name that is a former name or close to a name in `level`. */
function refuseNear(
  projects: readonly TreeProject[],
  level: readonly TreeProject[],
  wanted: string,
  field: string,
  face: Face,
): void {
  const former = renamedFrom(projects, level, wanted);
  if (former.length > 0) throw closeName(field, former, face, true);
  const close = closeTo(projects, level, wanted);
  if (close.length > 0) throw closeName(field, close, face);
}

/** Where a path leads: the last project it found (none: the space) and the parts after it. */
interface Walked {
  readonly found: TreeProject | undefined;
  readonly rest: readonly string[];
  /** The projects the first part of `rest` was looked for among. */
  readonly level: readonly TreeProject[];
}

/** `nested`: the first part may name a project at any depth, when none at the top has its name. */
function walk(
  projects: readonly TreeProject[],
  space: string,
  given: string,
  field: string,
  nested: boolean,
): Walked {
  const whole = given.trim();
  const byId = (part: string) =>
    isId(part, "p") ? projects.find((p) => p.id === part) : undefined;
  const one = byId(whole);
  if (one !== undefined) return { found: one, rest: [], level: [] };
  const parts = whole.split("/").map((part) => part.trim());
  if (parts.some((part) => part === "")) {
    throw new AppError({
      code: "invalid_input",
      message: "Expected project names between slashes.",
      hint: 'Name it as "Home/Renovation/Kitchen", or by its ID.',
      data: { issues: [{ path: field, message: "An empty name in the path" }] },
    });
  }
  const among = (level: readonly TreeProject[], part: string) =>
    pick(
      projects,
      level.filter((p) => named(p, part)),
      part,
      field,
    );
  let found: TreeProject | undefined;
  for (const [i, part] of parts.entries()) {
    const at = found?.id ?? space;
    const level = projects.filter((p) => p.parent === at);
    const id = byId(part);
    if (id !== undefined && i > 0 && id.parent !== at) throw elsewhere(projects, id, field);
    const next =
      id ?? among(level, part) ?? (nested && i === 0 ? among(projects, part) : undefined);
    if (next === undefined)
      return { found, rest: parts.slice(i), level: i === 0 ? projects : level };
    found = next;
  }
  return { found, rest: [], level: [] };
}

/** An ID named after a level it does not lie in. */
function elsewhere(projects: readonly TreeProject[], id: TreeProject, field: string): AppError {
  const parent = projects.find((p) => p.id === id.parent);
  return new AppError({
    code: "invalid_input",
    message: "The project named holds no project of this ID.",
    hint: "Name the project by its ID alone, or by its path: see the suggestions.",
    data: {
      issues: [{ path: field, message: "A project in another project" }],
      ...(parent === undefined ? {} : { suggestions: [pathOf(projects, parent)] }),
    },
  });
}

function pick(
  projects: readonly TreeProject[],
  found: readonly TreeProject[],
  wanted: string,
  field: string,
) {
  const kept = narrowed(found, wanted);
  if (kept.length < 2) return kept[0];
  throw new AppError({
    code: "ambiguous",
    message: "Several projects have this name.",
    hint: "Name the one you mean as in the suggestions: by its path, or by its ID.",
    data: {
      issues: [{ path: field, message: "Several have this name" }],
      suggestions: namesOf(projects, kept),
    },
  });
}

/** The project a path names, archived or not; not found when it names none. */
export function lookupProject(
  projects: readonly TreeProject[],
  space: string,
  given: string,
  field: string,
  face: Face = "mcp",
): TreeProject {
  const { found, rest, level } = walk(projects, space, given, field, true);
  const missing = rest[0];
  if (missing === undefined && found !== undefined) return found;
  if (missing === undefined) throw notFound(field, [], face);
  const former = renamedFrom(projects, level, missing);
  if (former.length > 0) throw renamed(field, former);
  throw notFound(field, closeTo(projects, level, missing), face);
}

/**
 * What naming `given` makes: nothing when the project is there already, else the new projects
 * under the last one found (none: the space), top down, the last one as named. `create`: the call
 * asks for a project by this name (organize's create), so it is read from the top and a last name
 * close to another is new; else the call files a task, which a nested project's name finds, and
 * only the path's last level is made.
 */
export function projectToCreate(
  projects: readonly TreeProject[],
  space: string,
  given: string,
  face: Face,
  { field = "path", create = true }: { readonly field?: string; readonly create?: boolean } = {},
):
  | { readonly exists: TreeProject }
  | { readonly under: string; readonly above: readonly string[]; readonly title: string } {
  if (!create) {
    const named = walk(projects, space, given, field, true);
    if (named.rest.length === 0 && named.found !== undefined) return { exists: named.found };
    // A task's new project is named from the top, and only its last level is made, under levels
    // that exist: a typo higher up would otherwise leave a branch of stray projects.
    const { found, rest, level } = walk(projects, space, given, field, false);
    const [missing, ...after] = rest;
    if (missing !== undefined && !isId(missing, "p")) {
      refuseNear(projects, level, missing, field, face);
      if (after.length > 0) {
        const issue = `No project "${missing}" here: only the last level of a path is made`;
        throw new AppError({
          ...notFound(field, [], face, issue).toBody(),
          hint: "Make the level above first: name it in an earlier draft of this call, or create it with organize.",
        });
      }
      return { under: found?.id ?? space, above: [], title: missing };
    }
  }
  const { found, rest, level } = walk(projects, space, given, field, false);
  const [first, ...after] = rest;
  if (first === undefined && found !== undefined) return { exists: found };
  if (first === undefined || rest.some((part) => isId(part, "p"))) {
    throw new AppError({
      code: "not_found",
      message: "No project has this ID.",
      hint: "A new project takes a name: give it as a path of names, or under a project's ID.",
      data: { issues: [{ path: field, message: "No such project" }] },
    });
  }
  // A level named only to hold the new project keeps the checks.
  if (after.length > 0) refuseNear(projects, level, first, field, face);
  const names = [first, ...after];
  return {
    under: found?.id ?? space,
    above: names.slice(0, -1),
    title: names.at(-1) ?? first,
  };
}

/** The projects as organize lists them, with each one's folder here and the repository in it. */
export interface TreeGroups {
  readonly space: { readonly id: string; readonly asOf: string };
  readonly projects: readonly ListedProject[];
  readonly folders: ReadonlyMap<string, { readonly stored: string; readonly repo?: string }>;
}

/** Which projects a list holds, and where its page starts. */
export interface TreeListScope {
  readonly archived: boolean;
  /** The project a path named: it and everything under it. */
  readonly only?: string;
  /** The place the page before ended at. */
  readonly after?: TreePlace;
  readonly shows?: ((page: Record<string, unknown>) => boolean) | undefined;
}

/**
 * A place in the list's order: the positions of the project's levels from the top down, its own
 * last, then its ID. Siblings come in the order of their positions, then their IDs.
 */
export interface TreePlace {
  readonly positions: readonly string[];
  readonly id: string;
}

/** Whether the place `a` comes after `b` in the list's order. */
function isAfter(a: TreePlace, b: TreePlace): boolean {
  const shared = Math.min(a.positions.length, b.positions.length);
  for (let i = 0; i < shared; i += 1) {
    const [x = "", y = ""] = [a.positions[i], b.positions[i]];
    if (x !== y) return x > y;
  }
  // A project comes before what is under it.
  if (a.positions.length !== b.positions.length) return a.positions.length > b.positions.length;
  return a.id > b.id;
}

/** A cursor: the space, then the place of the page's last project. */
const treeCursor = (space: string, place: TreePlace): string =>
  [space, ...place.positions, place.id].join(".");

/**
 * Every project in tree order, each after the one it is in, by the path a call names it by. An archived project is left out unless the caller asks for archived ones, names it,
 * or a project the list holds is under it, as today's lists an archived area with its live
 * projects. A page goes on after the place the cursor names, wherever its project is now: what
 * stayed put is listed once, and a project that moved between two pages may come twice or not.
 */
export function treeGroupList(read: TreeGroups, scope: TreeListScope): Record<string, unknown> {
  const children = new Map<string, ListedProject[]>();
  for (const p of read.projects) children.set(p.parent, [...(children.get(p.parent) ?? []), p]);
  const order: {
    project: ListedProject;
    place: TreePlace;
    shown: boolean;
    archivedIn?: string;
  }[] = [];
  /** `archivedIn`: the path of the nearest level above that is archived. */
  const visit = (p: ListedProject, positions: readonly string[], archivedIn?: string): boolean => {
    const place = { positions: [...positions, p.position], id: p.id };
    const shown = scope.archived || !p.archived || p.id === scope.only;
    const entry = { project: p, place, shown, ...(archivedIn === undefined ? {} : { archivedIn }) };
    order.push(entry);
    const below = p.archived ? pathOf(read.projects, p) : archivedIn;
    for (const child of children.get(p.id) ?? []) {
      entry.shown = visit(child, place.positions, below) || entry.shown;
    }
    return entry.shown;
  };
  const byId = new Map(read.projects.map((p) => [p.id, p]));
  const root = scope.only === undefined ? undefined : byId.get(scope.only);
  if (root === undefined) {
    for (const top of children.get(read.space.id) ?? []) visit(top, []);
  } else {
    const above: ListedProject[] = [];
    for (let at = byId.get(root.parent); at !== undefined; at = byId.get(at.parent)) {
      above.unshift(at);
    }
    visit(
      root,
      above.map((p) => p.position),
      ((at) => (at === undefined ? undefined : pathOf(read.projects, at)))(
        above.findLast((p) => p.archived),
      ),
    );
  }
  const all = order.filter((o) => o.shown);
  const { after } = scope;
  const rest = after === undefined ? all : all.filter((o) => isAfter(o.place, after));
  const row = ({ project: p, place, archivedIn }: (typeof order)[number]) => {
    const folder = read.folders.get(p.id);
    const path = pathOf(read.projects, p);
    return {
      id: p.id,
      path,
      // Where no path names it, its own name says which it is.
      ...(path === p.id ? { name: p.title } : {}),
      depth: place.positions.length,
      active: p.active,
      ...(folder === undefined ? {} : { folder: folder.stored }),
      ...(folder?.repo === undefined ? {} : { repo: folder.repo }),
      ...(p.archived ? { archived: true } : {}),
      ...(archivedIn === undefined ? {} : { archived_in: archivedIn }),
    };
  };
  const pageOf = (count: number): Record<string, unknown> => {
    const page = rest.slice(0, count);
    const last = page.at(-1);
    return {
      action: "list",
      as_of: read.space.asOf,
      projects: page.map(row),
      total_projects: all.length,
      ...(rest.length > count && last !== undefined
        ? { cursor: treeCursor(read.space.id, last.place) }
        : {}),
    };
  };
  // The most projects the caller's face shows whole: the next page starts at the first it would cut.
  let count = Math.min(GROUP_PAGE, rest.length);
  const { shows } = scope;
  if (shows !== undefined && count > 1 && !shows(pageOf(count))) {
    let low = 1;
    let high = count - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (shows(pageOf(mid))) low = mid;
      else high = mid - 1;
    }
    count = low;
  }
  return pageOf(count);
}
