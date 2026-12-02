// The page's routes: every screen has a URL, so reload, Back and Forward work and
// agents can print links. Each tab holds its space in its route (`/s/:space/…`, U24): the space
// layout keys its live session by the route's space, so switching space in one tab never touches
// another tab, and `/` opens the machine's default space (Landing).
//
//   /                                       the default space's landing view (`?task=` a task)
//   /s/:space                               the space's landing view (Today)
//   /s/:space/:view                         today, inbox, open, waiting, review, backlog,
//                                           completed, agents, activity, library (the space's),
//                                           trash
//   /s/:space/project/:project              a project at any depth; `/library` after it, its
//                                           Library; `/notes`, its notes (a tree space)
//   /s/:space/page/:ref                     a page of the library; where the person came from is
//                                           in the history entry (`from`), never the address
//   /s/:space/search                        search results of the top field (`?task=` too); the
//                                           query is in the history entry (route.ts)
//   /s/:space/task/:id                      a task link: resolved to its host view (host.ts),
//                                           which shows it in a window
//   /s/:space/settings[/:section]           Settings over the landing view
//
// A view or a project with `?task=<ref>` shows that task in a window over it (window/history.ts):
// a reload shows it again, Back closes it, and the link stays a link to the task. Any page of a
// space with `?settings=<section>` shows Settings in a window over it (settings-address.tsx).
//
// A path of another shape lands on `/`. Route parameters come from the URL, so each is checked by
// its shape before it is used.
import {
  createRootRoute,
  createRoute,
  createRouter,
  Navigate,
  Outlet,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { searchQueryOf, SPACE_ID, SEGMENT } from "../route.ts";
import { Landing } from "./Landing.tsx";
import { PageScreen } from "../library/PageScreen.tsx";
import { SearchPage, TaskPage, ViewPage } from "./pages.tsx";
import { ProjectScreen } from "./ProjectScreen.tsx";
import { settingsOf, type Section } from "./settings-address.tsx";
import { standWindowsOnTheirPage, valueOf, windowShown } from "../window/address.ts";
import { standWindowsOnTheirViews } from "../window/history.ts";
import { routineOf } from "../routine/address.ts";
import { SpaceSession } from "./session.tsx";
import { Shell } from "./Shell.tsx";
import { isView, LANDING } from "@ttasks/client/today";

/**
 * A view's search: the task its window shows, a reference or an ID, checked by its shape, when that
 * is the window the address shows (window/address.ts).
 */
export function taskSearch(search: Record<string, unknown>): { task?: string } {
  const task = search["task"];
  return typeof task === "string" && SEGMENT.test(task) && windowShown({ search }) === "task"
    ? { task }
    : {};
}

const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: () => <Navigate to="/" replace />,
});

const landingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: taskSearch,
  component: function LandingRoute() {
    const { task } = landingRoute.useSearch();
    return <Landing {...(task === undefined ? {} : { task })} />;
  },
});

/** Settings over the page, at a section or none, or a routine's window (routine/address.ts). */
function settingsSearch(search: Record<string, unknown>): {
  settings?: Section | "";
  routine?: string;
  project?: string;
} {
  const settings = settingsOf(search);
  const routine = routineOf(search);
  const project = valueOf(search, "project");
  return {
    ...(settings === undefined ? {} : { settings }),
    ...(routine === undefined ? {} : { routine }),
    ...(project === undefined ? {} : { project }),
  };
}

export const spaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/s/$space",
  validateSearch: settingsSearch,
  component: function SpaceLayout() {
    const { space } = spaceRoute.useParams();
    // A link to a space the page cannot have says so and lets the person choose: landing on the
    // default would put their next edit in another list without a word.
    if (!SPACE_ID.test(space)) return <Landing unknown />;
    return (
      <SpaceSession key={space} space={space}>
        <Shell space={space} />
      </SpaceSession>
    );
  },
});

const spaceIndexRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "/",
  component: function SpaceIndex() {
    const { space } = spaceRoute.useParams();
    return <Navigate to="/s/$space/$view" params={{ space, view: LANDING }} replace />;
  },
});

const viewRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "$view",
  validateSearch: taskSearch,
  component: function ViewRoute() {
    const { space, view } = viewRoute.useParams();
    const { task } = viewRoute.useSearch();
    if (!isView(view)) {
      return <Navigate to="/s/$space/$view" params={{ space, view: LANDING }} replace />;
    }
    return <ViewPage view={view} task={task} />;
  },
});

const projectRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "project/$project",
  validateSearch: taskSearch,
  component: function ProjectRoute() {
    const { project } = projectRoute.useParams();
    const { task } = projectRoute.useSearch();
    return <ProjectScreen key={project} project={project} task={task} />;
  },
});

const projectLibraryRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "project/$project/library",
  component: function ProjectLibraryRoute() {
    const { project } = projectLibraryRoute.useParams();
    return <ProjectScreen key={project} project={project} tab="library" />;
  },
});

const projectNotesRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "project/$project/notes",
  component: function ProjectNotesRoute() {
    const { project } = projectNotesRoute.useParams();
    return <ProjectScreen key={project} project={project} tab="notes" />;
  },
});

const pageRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "page/$ref",
  component: function PageRoute() {
    const { space, ref } = pageRoute.useParams();
    if (!SEGMENT.test(ref)) {
      return <Navigate to="/s/$space/$view" params={{ space, view: LANDING }} replace />;
    }
    // Keyed by the page: another page starts with nothing open.
    return <PageScreen key={ref} page={ref} />;
  },
});

/** A link's search text (at most what the field takes) and the result its window shows. */
export function searchSearch(search: Record<string, unknown>): { q?: string; task?: string } {
  const q = search["q"];
  return { ...(typeof q === "string" && q.length <= 500 ? { q } : {}), ...taskSearch(search) };
}

const searchRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "search",
  validateSearch: searchSearch,
  component: function SearchRoute() {
    const { q: linked, task } = searchRoute.useSearch();
    const q = useRouterState({ select: (s) => searchQueryOf(s.location) });
    const navigate = searchRoute.useNavigate();
    // A link's words (an older bookmark, Today's numbers) move into the tab's entry on arrival, so
    // the address that is copied or kept in the history from here holds none of them.
    useEffect(() => {
      if (linked === undefined) return;
      void navigate({
        search: task === undefined ? {} : { task },
        state: (kept) => ({ ...kept, q }),
        replace: true,
      });
    }, [linked, task, q, navigate]);
    return <SearchPage q={q} task={task} />;
  },
});

const taskRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "task/$task",
  component: function TaskRoute() {
    const { task } = taskRoute.useParams();
    return <TaskPage task={task} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "settings",
  component: function SettingsRoute() {
    const { space } = settingsRoute.useParams();
    return (
      <Navigate
        to="/s/$space/$view"
        params={{ space, view: LANDING }}
        search={{ settings: "" }}
        replace
      />
    );
  },
});

const settingsSectionRoute = createRoute({
  getParentRoute: () => spaceRoute,
  path: "settings/$section",
  component: function SettingsSection() {
    const { space, section } = settingsSectionRoute.useParams();
    return (
      <Navigate
        to="/s/$space/$view"
        params={{ space, view: LANDING }}
        search={{ settings: settingsOf({ settings: section }) ?? "" }}
        replace
      />
    );
  },
});

const routeTree = rootRoute.addChildren([
  landingRoute,
  spaceRoute.addChildren([
    spaceIndexRoute,
    viewRoute,
    projectRoute,
    projectLibraryRoute,
    projectNotesRoute,
    pageRoute,
    searchRoute,
    taskRoute,
    settingsRoute,
    settingsSectionRoute,
  ]),
]);

// Back and Forward bring a view back where it was scrolled to, so closing a task's window with
// Back leaves its list where it was.
export const router = createRouter({ routeTree, defaultPreload: false, scrollRestoration: true });
standWindowsOnTheirViews(router);
standWindowsOnTheirPage(router);

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
  // The search route's history entry holds its query (route.ts); a page's, where the person came
  // from: the address to go back to and its name.
  interface HistoryState {
    q?: string;
    from?: { readonly path: string; readonly label: string };
    /** A page the person just made: its body's pen is open. */
    pen?: "body";
    /** How many task windows stand on the view's own entry, this one included (window/history.ts). */
    window?: number;
    /** The task a window followed from, by its reference: its way back. */
    behind?: string;
    /** The new task's window stands on this entry (window/history.ts). */
    adding?: boolean;
    /** Settings was opened over the view: Close is Back (window/address.ts). */
    settings?: boolean;
    /** A routine's window stands on this entry (window/address.ts). */
    routine?: boolean;
    /** A project's window stands on this entry (window/address.ts). */
    project?: boolean;
    /** The first opening led here: New task takes the focus, and the empty Inbox asks for the first task. */
    welcomed?: boolean;
  }
}
