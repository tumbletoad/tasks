// A project's screen, for a project at any depth: where it sits (its breadcrumbs, each crumb to that
// project), what it is (its brief, with the pen, and its folder's pill, as its window has it), how it
// stands (its status line, from its open tasks and everything below it), and its tabs, Tasks,
// Library and Notes. Under Tasks its own tasks come first, then each project below it as a headed
// group with its own short status line, which folds. Its own actions beside the tabs are icons, each
// named by its hover text: Copy, Move to… (anywhere else in the tree, never inside itself), Archive
// and New project. An archived project's screen offers the way back where its actions stood. At a
// narrow width the breadcrumbs keep the last two levels. The project's name is renamed with its pen
// in the crumbs, and a quiet line under its tasks opens what was completed in it and below it.
import { Link } from "@tanstack/react-router";
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "react-aria-components";
import { useIntl } from "react-intl";
import { childrenOf, isUnder, trail, type NodeRow, type TaskRow } from "@ttasks/client/store";
import { subtreeGroups, underFilter, type Clock, type GroupTasks } from "@ttasks/client/today";
import type { EffortLevel } from "@ttasks/contracts/preferences";
import { projectStatus, type StatusPart } from "@ttasks/contracts/project-status";
import { Session } from "../context.ts";
import { justMade } from "../folder/made.ts";
import { NewProjectWindow } from "../folder/NewProjectWindow.tsx";
import { ProjectFolderChip } from "../folder/ProjectFolder.tsx";
import { useT, type Translate } from "../i18n/intl.tsx";
import { LibraryLink, NodeLibrary } from "../library/Library.tsx";
import { ProjectNotes } from "../library/Notes.tsx";
import { BRIEF_MAX } from "../library/Library.tsx";
import { listsOf } from "../library/lists.ts";
import { Penned } from "../library/parts.tsx";
import { useLibraryWrites } from "../library/writes.ts";
import { useClock } from "../row/useClock.ts";
import { useLive, useServes } from "../store/hooks.ts";
import { Chips } from "../task/Chip.tsx";
import { shortDate } from "../task/Facts.tsx";
import { TaskList } from "../views/TaskList.tsx";
import { toolClass } from "../window/Window.tsx";
import { useRoutineActions } from "../routine/actions.ts";
import { RoutineItem } from "../routine/Routine.tsx";
import { projectRoutines } from "../routine/model.ts";
import { useRoutineWindow } from "../routine/address.ts";
import routineCss from "../routine/Routine.module.css";
import { useNewWindow } from "../window/history.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { PlacePicker } from "../task/PlacePicker.tsx";
import { ArchivedLine, useArchive } from "./Archived.tsx";
import { NodeOpen } from "./NodeOpen.tsx";
import { NodeRuns } from "./NodeRun.tsx";
import { useToast } from "./frame.ts";
import { useProjectWrites } from "./projectWrites.ts";
import { ArchiveIcon, MoveIcon, PlusIcon } from "./Icons.tsx";
import { classes } from "./css.ts";
import { useTitle } from "./frame.ts";
import css from "./ProjectScreen.module.css";
import taskCss from "../task/Task.module.css";

const styles = classes(css, [
  "head",
  "quiet",
  "crumbs",
  "far",
  "gap",
  "status",
  "pills",
  "tabs",
  "tab",
  "count",
  "line",
  "bar",
  "add",
  "done",
  "acts",
]);
const routineStyles = classes(routineCss, ["aligned", "alignedHead", "add"]);
// The brief reads as a task's and a routine's do, on the screen and in the window.
const { brief: briefClass } = classes(taskCss, ["brief"]);

/** A tab is current only on its own address: the task list's is not current under `/library`. */
const EXACT = { exact: true, includeSearch: false } as const;

/** The status line's words: each part that is there, in its order. */
function statusWords(parts: readonly StatusPart[], clock: Clock, t: Translate): string[] {
  return parts.map((part) => {
    switch (part.kind) {
      case "open":
        return t("project.status.open", { count: part.count });
      case "blocked":
        return t("project.status.blocked", { count: part.count });
      case "effort":
        return part.minutes < 60
          ? t("project.status.minutes", { count: part.minutes })
          : t("project.status.hours", { count: Math.round(part.minutes / 60) });
      case "unsized":
        return t("project.status.unsized", { count: part.count });
      case "due":
        return t(part.late ? "project.status.late" : "project.status.due", {
          date: shortDate(part.date, clock, t),
        });
    }
  });
}

/**
 * The trail from the top down to the project, each crumb to that project's same tab; the last one
 * reads `name` with its `pen`, when it has one.
 */
function Crumbs({
  path,
  tab,
  name,
  pen = null,
}: {
  readonly path: readonly NodeRow[];
  readonly tab: Tab;
  readonly name?: string;
  readonly pen?: ReactNode;
}) {
  const t = useT();
  const { space } = useLive();
  const last = path.length - 1;
  const named = useRef<HTMLSpanElement>(null);
  const shown = path.at(-1)?.id;
  // A project just made opens with the focus on its name, where the page went.
  useEffect(() => {
    if (shown !== undefined && justMade(shown)) named.current?.focus();
  }, [shown]);
  return (
    <nav className={styles.crumbs} aria-label={t("project.crumbs")} data-part="crumbs">
      <ol>
        {path.map((node, i) => (
          <Fragment key={node.id}>
            {/* At a narrow width the levels above the last two step aside for this. */}
            {i === last - 1 && i > 0 ? (
              <li className={styles.gap} aria-hidden="true">
                {t("project.crumbsAbove")}
              </li>
            ) : null}
            <li className={i < last - 1 ? styles.far : undefined}>
              {i === last ? (
                <>
                  <span ref={named} aria-current="page" dir="auto" tabIndex={-1}>
                    {name ?? node.title}
                  </span>
                  {pen}
                </>
              ) : tab === "library" ? (
                <LibraryLink node={{ kind: "project", id: node.id }}>{node.title}</LibraryLink>
              ) : tab === "notes" ? (
                <Link
                  to="/s/$space/project/$project/notes"
                  params={{ space: space?.id ?? "", project: node.id }}
                  dir="auto"
                >
                  {node.title}
                </Link>
              ) : (
                <Link
                  to="/s/$space/project/$project"
                  params={{ space: space?.id ?? "", project: node.id }}
                  dir="auto"
                >
                  {node.title}
                </Link>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}

/** What the page remembers once the service said it does not set a project's brief here. */
const BRIEF_WRITE = "page.write:brief";

/**
 * The project's one line, under its crumbs, with the pen: as the feed carries it, so a change made
 * anywhere shows here at once. A change is based on the feed's state the line shows. A space whose
 * service does not set it yet keeps the pen from its first refusal on.
 */
export function Brief({ node }: { readonly node: NodeRow }) {
  const t = useT();
  const { api, live } = useContext(Session);
  const { space } = useLive();
  const writes = useLibraryWrites();
  const served = useServes(BRIEF_WRITE);
  const editable = space?.read_only === undefined && served;
  return (
    <Penned
      owner={node.id}
      part="brief"
      label={t("library.brief")}
      pen={t("library.briefEdit")}
      text={node.brief ?? ""}
      base={live.store.asOf}
      max={BRIEF_MAX}
      line
      clears
      save={
        editable
          ? (words, from) =>
              writes.node(node.id, { brief: words }, from).catch((error: unknown) => {
                if ((error as { code?: unknown }).code === "op_unknown") {
                  api.unserved.add(BRIEF_WRITE);
                }
                throw error;
              })
          : undefined
      }
      view={(text, pen) =>
        text === "" && pen === null ? null : (
          <div className={briefClass} data-part="project-brief">
            <span className={text === "" ? styles.quiet : undefined} dir="auto">
              {text === "" ? t("text.addBrief") : text}
            </span>
            {pen}
          </div>
        )
      }
    />
  );
}

/** A project's longest name. */
const NAME_MAX = 120;

/**
 * The crumbs, with the pen that renames the project where its name stands. A
 * change is based on the feed's state the crumbs show.
 */
function NamedCrumbs({
  path,
  tab,
  renames,
}: {
  readonly path: readonly NodeRow[];
  readonly tab: Tab;
  readonly renames: boolean;
}) {
  const node = path.at(-1);
  if (node === undefined) return <Crumbs path={path} tab={tab} />;
  return (
    <Named
      node={node}
      renames={renames}
      view={(text, pen) => <Crumbs path={path} tab={tab} name={text} pen={pen} />}
    />
  );
}

/** The project's name, renamed with its pen where it stands: in its crumbs, or as its window's heading. */
export function Named({
  node,
  renames,
  view,
}: {
  readonly node: NodeRow;
  readonly renames: boolean;
  readonly view: (name: string, pen: ReactNode) => ReactNode;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const writes = useProjectWrites();
  if (!renames) return view(node.title, null);
  return (
    <Penned
      owner={node.id}
      part="title"
      label={t("project.name")}
      pen={t("project.rename")}
      text={node.title}
      base={live.store.asOf}
      max={NAME_MAX}
      line
      save={(words, from) => writes.rename(node.id, words.trim(), from)}
      view={view}
    />
  );
}

/**
 * Move to…: the tree's live projects and its top, never the project itself or what is under it.
 * `look`: the caller's own button, as the end of a window's path.
 */
export function MoveTo({
  node,
  look,
}: {
  readonly node: NodeRow;
  readonly look?: {
    readonly className: string;
    readonly label: string;
    readonly children: ReactNode;
  };
}) {
  const t = useT();
  const say = useToast();
  const { live } = useContext(Session);
  const state = useLive();
  const writes = useProjectWrites();
  const top = node.parent === state.space?.id;
  const nameOf = (place: string | undefined) =>
    place === undefined
      ? t("place.top")
      : trail(state.nodes, place)
          .map((n) => n.title)
          .reduce((above, title) => t("fact.areaProject", { area: above, project: title }));
  return (
    <PlacePicker
      label={t("project.moveTo")}
      value={top ? undefined : node.parent}
      exclude={node.id}
      className={look?.className ?? toolClass}
      name={look?.label ?? t("project.move", { project: node.title })}
      {...(look === undefined ? { tip: t("project.moveTo") } : {})}
      onChange={(under) => {
        if (under === (top ? undefined : node.parent)) return;
        writes.move(node, under, nameOf(under), live.store.asOf).catch((failed: unknown) => {
          if (!live.failed(failed)) say(refusalText(failed, t("project.notMoved")));
        });
      }}
    >
      {look?.children ?? <MoveIcon />}
    </PlacePicker>
  );
}

/**
 * A project as a search names it: its path, which the person reads, or its ID when a name holds
 * what a path cannot.
 */
const searchPath = (path: readonly NodeRow[]): string =>
  path.some((node) => /["/]/u.test(node.title))
    ? (path.at(-1)?.id ?? "")
    : `"${path.map((node) => node.title).join("/")}"`;

/** Archive: the project goes under Archived, and its screen then offers Unarchive. */
function Archive({ node }: { readonly node: NodeRow }) {
  const t = useT();
  const archive = useArchive();
  return (
    <Button
      className={toolClass}
      data-part="archive-project"
      aria-label={t("archived.archiveName", { name: node.title })}
      data-tip={t("archived.archiveTip")}
      onPress={() => {
        void archive(node);
      }}
    >
      <ArchiveIcon />
    </Button>
  );
}

/** The project's open tasks, at any depth below it, and how it stands by them. */
export function useStatus(project: string): {
  readonly open: TaskRow[];
  readonly clock: Clock;
  readonly status: string[];
} {
  const t = useT();
  const state = useLive();
  const filter = useMemo(() => underFilter(state.nodes, project), [state.nodes, project]);
  const efforts = state.scales.efforts;
  const open = useMemo(
    (): TaskRow[] => [...state.tasks.values()].filter(filter),
    [state.tasks, filter],
  );
  // A due time turns late at its minute, as its row does: then the line reads the minute's clock.
  const clock = useClock(open.some((task) => task.due_at !== undefined));
  const status = useMemo(
    () => statusWords(projectStatus(open, efforts, clock), clock, t),
    [open, efforts, clock, t],
  );
  return { open, clock, status };
}

/** How the project stands, in one line. */
export function StatusLine({ status }: { readonly status: readonly string[] }) {
  const t = useT();
  return status.length === 0 ? null : (
    <p className={styles.status} data-part="project-status">
      {status.map((words, i) => (
        <Fragment key={i}>
          {i === 0 ? null : t("project.status.between")}
          <span>{words}</span>
        </Fragment>
      ))}
    </p>
  );
}

type Tab = "tasks" | "library" | "notes";

/** Tasks, Library with its count of pages, and Notes. The status line above counts the tasks. */
function Tabs({ project }: { readonly project: string }) {
  const t = useT();
  const intl = useIntl();
  const state = useLive();
  const pages = useMemo(() => {
    const lists = listsOf({ kind: "project", id: project }, state.pages.values(), "", state.nodes);
    return lists.own.length + lists.tasks.length;
  }, [project, state.pages, state.nodes]);
  const count = (n: number) =>
    n === 0 ? null : (
      <span className={styles.count} aria-hidden="true">
        {intl.formatNumber(n)}
      </span>
    );
  return (
    <nav className={styles.tabs} aria-label={t("library.tabs")} data-part="node-tabs">
      <Link
        to="/s/$space/project/$project"
        params={{ space: state.space?.id ?? "", project }}
        className={styles.tab}
        activeOptions={EXACT}
      >
        {t("library.tasksTab")}
      </Link>
      <LibraryLink node={{ kind: "project", id: project }} className={styles.tab}>
        {t("library.libraryTab")}
        {count(pages)}
      </LibraryLink>
      {state.space === undefined ? null : (
        <Link
          to="/s/$space/project/$project/notes"
          params={{ space: state.space.id, project }}
          className={styles.tab}
          data-part="notes-tab"
        >
          {t("library.notesTab")}
        </Link>
      )}
    </nav>
  );
}

/**
 * The project's groups with each subproject's heading as the screen shows it: its short status
 * line, from the same live open tasks the screen's own line counts (a row kept on screen for
 * reading, such as a finished task's open card, counts for nothing), and its tasks out of sight
 * while the person has it folded. A heading with nothing beneath it has neither.
 */
function useGroups(
  project: string,
  open: readonly TaskRow[],
  efforts: readonly EffortLevel[],
  clock: Clock,
): GroupTasks {
  const t = useT();
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((key: string) => {
    setFolded((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }, []);
  return useMemo(() => {
    const grouped = subtreeGroups(project);
    return (tasks, nodes) =>
      grouped(tasks, nodes).map((group) => {
        const node = group.node;
        if (node === undefined) return group;
        const parts = projectStatus(
          open.filter((task) => isUnder(nodes, task.parent, node)),
          efforts,
          clock,
        ).filter((part) => part.kind === "open" || part.kind === "due");
        const line = statusWords(parts, clock, t).join(t("project.status.between"));
        if (group.sections.length === 0) return { ...group, line };
        const shown = !folded.has(group.key);
        return {
          ...group,
          line,
          fold: {
            open: shown,
            toggle: () => {
              toggle(group.key);
            },
          },
          sections: shown ? group.sections : [],
        };
      });
  }, [project, open, folded, toggle, efforts, clock, t]);
}

export function ProjectScreen({
  project,
  tab = "tasks",
}: {
  readonly project: string;
  readonly tab?: Tab;
}) {
  const t = useT();
  const state = useLive();
  const path = useMemo(() => trail(state.nodes, project), [state.nodes, project]);
  const row = path.at(-1);
  useTitle(row?.title ?? "");
  const filter = useMemo(() => underFilter(state.nodes, project), [state.nodes, project]);
  const efforts = state.scales.efforts;
  const { open, clock, status } = useStatus(project);
  const group = useGroups(project, open, efforts, clock);
  const [adding, setAdding] = useState(false);
  // The rows are known from the first snapshot on (an offline tab keeps them).
  const count = state.space === undefined ? undefined : open.length;
  if (row === undefined) return <p className={styles.line}>{t("view.noProject")}</p>;
  const below = childrenOf(state.nodes, project).some((node) => node.state !== "archived");
  // A folded group hides its rows, not the project's tasks, and a project below is a heading with
  // nothing open too: the project is empty only when there is neither.
  const empty = count === 0 && !below;
  // A project holds a project at any depth. An archived one, or one inside an archived one, takes
  // no new work and is not reshaped until it is back.
  const active = path.every((node) => node.state !== "archived");
  const holds = active && state.space !== undefined;
  const tools = (
    <>
      {holds ? <MoveTo node={row} /> : null}
      {active ? <Archive node={row} /> : null}
      {/* Archived, the way back stands where the actions stood: the heading stays put. */}
      <ArchivedLine project={project} />
      {holds ? (
        <Button
          className={toolClass}
          data-part="new-project-in"
          aria-label={t("project.newIn", { area: row.title })}
          data-tip={t("project.newIn", { area: row.title })}
          onPress={() => {
            setAdding(true);
          }}
        >
          <PlusIcon />
        </Button>
      ) : null}
    </>
  );
  return (
    <>
      <div className={styles.head}>
        <NamedCrumbs path={path} tab={tab} renames={holds && state.space.read_only === undefined} />
        <Brief node={row} />
        <StatusLine status={status} />
        <div className={styles.pills}>
          <Chips>
            <ProjectFolderChip project={project} />
          </Chips>
        </div>
        <div className={styles.bar}>
          <Tabs project={project} />
          {/* One group, so a narrow screen moves the actions under the tabs together. */}
          <div className={styles.acts}>
            {holds ? <NodeOpen on={row.id} name={row.title} tools={tools} /> : tools}
          </div>
        </div>
        {holds ? <NodeRuns on={row.id} /> : null}
      </div>
      {adding ? (
        <NewProjectWindow
          space={state.space?.id ?? ""}
          parent={row.id}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
      {tab === "library" ? (
        <NodeLibrary node={{ kind: "project", id: project }} />
      ) : tab === "notes" ? (
        <ProjectNotes project={project} />
      ) : (
        <>
          <TaskList
            view="area"
            grouping="project"
            group={group}
            filter={filter}
            empty={empty ? t("project.noOpen") : undefined}
          />
          {state.space === undefined ? null : (
            <p className={styles.done}>
              <Link
                to="/s/$space/search"
                params={{ space: state.space.id }}
                search={{ q: `project:${searchPath(path)} is:completed` }}
                data-part="project-completed"
              >
                {t("project.completed")}
              </Link>
            </p>
          )}
          <ProjectRoutines project={project} clock={clock} adds={holds} />
        </>
      )}
    </>
  );
}

/**
 * The project's routines and those of the projects in it, after its open tasks under a quiet line:
 * they count in none of its views. New routine closes it, also while it holds none, and the window
 * it opens starts in this project.
 */
function ProjectRoutines({
  project,
  clock,
  adds,
}: {
  readonly project: string;
  readonly clock: Clock;
  /** The project takes new work: New routine is offered. */
  readonly adds: boolean;
}) {
  const t = useT();
  const state = useLive();
  const actions = useRoutineActions();
  const windows = useRoutineWindow();
  const newRoutine = useNewWindow("routine");
  const routines = projectRoutines(state.nodes, state.routines.values(), project);
  if (routines.length === 0 && !adds) return null;
  return (
    <section data-part="project-routines" className={routineStyles.aligned}>
      {routines.length === 0 ? null : (
        <h2 className={routineStyles.alignedHead}>{t("project.routines")}</h2>
      )}
      {routines.map(({ routine, place }) => (
        <RoutineItem
          key={routine.id}
          routine={routine}
          place={place}
          clock={clock}
          actions={actions}
          instances={state.instances}
          onOpen={(r, how) => {
            windows.open(r.ref, how);
          }}
        />
      ))}
      {adds ? (
        <button
          type="button"
          className={routineStyles.add}
          data-part="routine-new"
          onClick={newRoutine.open}
        >
          <PlusIcon />
          {t("routine.new")}
        </button>
      ) : null}
    </section>
  );
}
