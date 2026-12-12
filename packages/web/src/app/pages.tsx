// The content of each route: Today's sections (views/Today.tsx), each status view's list grouped
// by `VIEW_LIST`, Completed (views/Completed.tsx),
// Agents (views/Agents.tsx) and Activity (views/Activity.tsx). No view has a heading; the
// sidebar's active item and the tab's title name it, or in the side panel its tab.
//
// A view shows a task in a window over its list, named in the URL (`?task=<ref>`,
// window/history.ts). A task link (`/s/:space/task/:id`) resolves to its host view (host.ts) and
// lands there with the task's window open over it. A project's screen is ProjectScreen.tsx.
import { Navigate, useRouterState } from "@tanstack/react-router";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { useLive } from "../store/hooks.ts";
import { nodeAt, type Nodes } from "@ttasks/client/store";
import type { TaskFacts } from "../task/detail.ts";
import { useTitle, useToast } from "./frame.ts";
import { hostOf, type Host } from "./host.ts";
import {
  isCounted,
  LANDING,
  VIEW_LABEL,
  VIEW_LIST,
  viewFilter,
  type View,
} from "@ttasks/client/today";
import { ActivityPage } from "../views/Activity.tsx";
import { AgentsPage } from "../views/Agents.tsx";
import { CompletedPage } from "../views/Completed.tsx";
import { TaskList } from "../views/TaskList.tsx";
import { TodayPage } from "../views/Today.tsx";
import { TrashPage } from "../views/Trash.tsx";
import { SearchPage as SearchResults } from "../views/Search.tsx";
import { NodeLibrary } from "../library/Library.tsx";
import { InPanel } from "../panel/context.ts";
import { NodeOpen } from "./NodeOpen.tsx";
import { NodeRuns } from "./NodeRun.tsx";
import css from "./ProjectScreen.module.css";
import { classes } from "./css.ts";

const styles = classes(css, ["head", "spaceName", "bar", "acts"]);
import { RoutinesPage } from "../routine/RoutinesPage.tsx";

export function ViewPage({ view }: { readonly view: View }) {
  const t = useT();
  useTitle(t(VIEW_LABEL[view]));
  return <ViewBody view={view} />;
}

/** A view's content, in the main view and in the side panel. */
export function ViewBody({ view }: { readonly view: View }) {
  const t = useT();
  const welcomed = useRouterState({ select: (s) => s.location.state.welcomed === true });
  const filter = useMemo(() => viewFilter(view), [view]);
  if (view === "today") {
    return <TodayPage />;
  }
  if (view === "routines") return <RoutinesPage />;
  if (view === "completed") return <CompletedPage />;
  if (view === "agents") return <AgentsPage />;
  if (view === "activity") return <ActivityPage />;
  if (view === "trash") return <TrashPage />;
  if (view === "library") return <SpaceLibrary />;
  if (filter === undefined || !isCounted(view)) return null;
  const list = VIEW_LIST[view];
  // Keyed by the view: another view starts at its top.
  return (
    <TaskList
      key={view}
      view={view}
      grouping={list.grouping}
      group={list.group}
      filter={filter}
      empty={t(welcomed && view === "inbox" ? "view.empty.first" : list.empty)}
    />
  );
}

const SPACE_NODE = { kind: "space" } as const;

/**
 * The space's own page, headed as a project's screen is: its name, Open, Run and Copy on the line
 * under it, and its runs under those; then its library. In the main view, and in the side panel.
 */
function SpaceLibrary() {
  const t = useT();
  const space = useLive().space;
  const inPanel = useContext(InPanel) !== undefined;
  return (
    <NodeLibrary
      node={SPACE_NODE}
      head={
        <div className={styles.head}>
          {/* In the side panel its tab names it. */}
          {inPanel ? null : (
            <h1 className={styles.spaceName} dir="auto">
              {t("library.of", { name: space?.name ?? "" })}
            </h1>
          )}
          {space === undefined || space.read_only !== undefined ? null : (
            <>
              <div className={styles.bar}>
                <div className={styles.acts} data-part="space-open">
                  <NodeOpen on="space" name={space.name} />
                </div>
              </div>
              <NodeRuns on="space" />
            </>
          )}
        </div>
      }
    />
  );
}

/** The project a read names by its path; none for the space. */
function projectNamed(nodes: Nodes, under?: string): string | undefined {
  const id = nodeAt(nodes, under);
  return nodes.get(id)?.kind === "project" ? id : undefined;
}

const isNotFound = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "not_found";

/**
 * A task link: the task's host view, with the task's window open. A task in the live rows is
 * placed at once; another is read with `task.get` (a completed or archived task). One that is not
 * in the space (purged, or never was) lands on the space's landing view with a toast.
 */
export function TaskPage({ task }: { readonly task: string }) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const state = useLive();
  useTitle(t("nav.task"));
  /** What `task.get` said of a task the live rows do not hold, for this link's task. */
  const [read, setRead] = useState<
    { task: string; facts: TaskFacts } | { task: string; failed: "gone" | "error" } | undefined
  >(undefined);
  const asked = useRef<string | undefined>(undefined);

  const row = useMemo(
    () => [...state.tasks.values()].find((r) => r.ref === task || r.id === task),
    [state.tasks, task],
  );
  // The read depends on the task alone: a feed frame that changes the areas meanwhile does not
  // cancel it. The host is worked out at render, from the answer and the live areas.
  useEffect(() => {
    if (row !== undefined || state.phase !== "live" || asked.current === task) return;
    asked.current = task;
    let current = true;
    let answered = false;
    api.client.task
      .get({ task })
      .then((answer) => {
        answered = true;
        if (!current) return;
        setRead(answer.view === "digest" ? { task, facts: answer.task } : { task, failed: "gone" });
      })
      .catch((error: unknown) => {
        answered = true;
        if (!current || live.failed(error)) return;
        if (!isNotFound(error)) say(t("thread.failed"));
        setRead({ task, failed: isNotFound(error) ? "gone" : "error" });
      });
    return () => {
      current = false;
      // A read this render gave up on is asked again by the next one.
      if (!answered && asked.current === task) asked.current = undefined;
    };
  }, [row, state.phase, task, api, live, say, t]);

  const known = read?.task === task ? read : undefined;
  const resolved: Host | { readonly kind: "error" } | undefined =
    row !== undefined
      ? hostOf({
          ...row,
          project: state.nodes.get(row.parent)?.kind === "project" ? row.parent : undefined,
        })
      : known === undefined
        ? undefined
        : "failed" in known
          ? known.failed === "gone"
            ? { kind: "gone" }
            : { kind: "error" }
          : hostOf({
              lifecycle: known.facts.lifecycle,
              inbox: known.facts.inbox,
              status: known.facts.status,
              project: projectNamed(state.nodes, known.facts.under),
              deleted: known.facts.deleted !== undefined,
            });
  const space = state.space?.id;
  const ref = row?.ref ?? (known !== undefined && "facts" in known ? known.facts.ref : task);
  useEffect(() => {
    // The address leaves the task for its view next: the toast outlives that change of view.
    if (resolved?.kind === "gone") say(t("task.gone"), undefined, { outlivesView: true });
  }, [resolved?.kind, say, t]);
  if (resolved === undefined || space === undefined) return null;
  switch (resolved.kind) {
    case "view":
      return (
        <Navigate
          to="/s/$space/$view"
          params={{ space, view: resolved.view }}
          search={{ task: ref }}
          replace
        />
      );
    case "project":
      return (
        <Navigate
          to="/s/$space/project/$project"
          params={{ space, project: resolved.project }}
          search={{ task: ref }}
          replace
        />
      );
    case "trash":
      // In the Trash: there, with Restore.
      return (
        <Navigate
          to="/s/$space/$view"
          params={{ space, view: "trash" }}
          search={{ task: ref }}
          replace
        />
      );
    case "gone":
    case "error":
      return <Navigate to="/s/$space/$view" params={{ space, view: LANDING }} replace />;
  }
}

/** The search route: the top field's search, its result's window in the URL as in a view. */
export function SearchPage({
  q,
  task,
}: {
  readonly q?: string | undefined;
  readonly task?: string | undefined;
}) {
  // The words live in the tab's history entry, so an address copied from here names only the
  // task: in another tab it opens as a task link does.
  if (task !== undefined && (q ?? "").trim() === "") return <TaskPage task={task} />;
  return <SearchResults q={q ?? ""} />;
}
