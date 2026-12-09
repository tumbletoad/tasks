// Each kind of thing a tab of the side panel holds, described once: how its tab shows it, its body,
// where it opens outside the panel, and its row in the main view. The panel does the rest for
// every kind alike: the tabs, the one shown, the opener, the focus, a thing that became another
// kind, and what this browser keeps of them.
//
// A task, a routine and a project stand in the window's frame, as their windows do; a page and a
// view (Activity, Agents, the Library) as on their screens, a page under the same frame's header.
// Each body names where the focus starts in it (PanelFocus). What is typed in one is kept for the
// thing (unsent.ts), so a tab that goes and comes back, or moves between window and panel, finds
// it. A thing that no longer exists keeps its tab, which says so.
import { useContext, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { trail } from "@ttasks/client/store";
import { areaSlots, VIEW_LABEL } from "@ttasks/client/today";
import { classes } from "../app/css.ts";
import { FileIcon, MainViewIcon, ViewIcon } from "../app/Icons.tsx";
import { ProjectCard } from "../app/ProjectWindow.tsx";
import { SpaceLibrary } from "../app/pages.tsx";
import { useT, type Translate } from "../i18n/intl.tsx";
import { PageView } from "../library/PageScreen.tsx";
import { useRoutineActions } from "../routine/actions.ts";
import { LoopIcon } from "../routine/Routine.tsx";
import { ReadRoutine } from "../routine/RoutineCard.tsx";
import { priorityOf } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import { useLive } from "../store/hooks.ts";
import type { LiveState } from "../store/store.ts";
import { focusRowOf } from "../task/Tasks.tsx";
import chipCss from "../task/Chips.module.css";
import { PathEnd, WindowPath } from "../task/WindowPath.tsx";
import { ActivityPage } from "../views/Activity.tsx";
import { AgentsPage } from "../views/Agents.tsx";
import { FrameHead, frameClass } from "../window/Window.tsx";
import { PanelFocus, usePanel, type BodyProps, type Item } from "./context.ts";
import css from "./Panel.module.css";
import { PanelFile } from "./PanelFile.tsx";
import { PanelTask, taskItem } from "./PanelTask.tsx";
import type { PanelKey, PanelTab } from "./state.ts";

const styles = classes(css, ["mark", "loop", "dot", "icon", "frame", "scroll", "view", "gone"]);
const { cue } = classes(priorityCss, ["cue"]);
const chip = classes(chipCss, ["openSplit", "open", "label"]);

export interface PanelKind {
  /** The thing in the live rows, named in the page's words; none when they do not hold it. */
  readonly find: (state: LiveState, ref: string, t: Translate) => Item | undefined;
  readonly Body: ComponentType<BodyProps>;
  /**
   * Where it opens outside the panel: its window over the page, or its address in the main view;
   * none for a file, which has no place of its own.
   */
  readonly outside?:
    | { readonly window: "task" | "routine" | "project" }
    | { readonly main: (space: string, ref: string) => string };
  /** Its tab's mark where the live rows do not hold it: a file's. */
  readonly mark?: ReactNode;
  /** Focuses its row in the main view; false when the main view shows none. */
  readonly toRow?: (ref: string, item: Item | undefined) => boolean;
  /**
   * Its body stays drawn, hidden, while another tab is shown, so the person comes back to the lines
   * and the row they left: a view, or a file, whose place is all its own.
   */
  readonly kept?: true;
}

/** Focuses the main view's element that `selector` finds; false when there is none. */
function focusInMain(selector: string): boolean {
  const found = document.getElementById("main")?.querySelector<HTMLElement>(selector);
  found?.focus();
  return found !== null && found !== undefined && found === document.activeElement;
}

const routineOf = (state: LiveState, ref: string) =>
  [...state.routines.values()].find((r) => r.ref === ref && r.deleted_at === undefined);

const projectOf = (state: LiveState, id: string) => {
  const node = state.nodes.get(id);
  return node?.kind === "project" ? node : undefined;
};

/** A thing that is no longer there: its tab stays, and says so. */
function Gone({ name }: { readonly name: string }) {
  const t = useT();
  return (
    <p className={styles.gone} data-part="panel-gone">
      {t("panel.gone", { name })}
    </p>
  );
}

function PanelRoutine({ tab, out }: BodyProps) {
  const state = useLive();
  const actions = useRoutineActions();
  const routine = routineOf(state, tab.ref);
  if (routine === undefined) return state.space === undefined ? null : <Gone name={tab.ref} />;
  return (
    <div className={`${frameClass} ${styles.frame}`} data-part="panel-routine" data-ref={tab.ref}>
      <ReadRoutine
        key={routine.id}
        routine={routine}
        actions={actions}
        move={{ to: "window", go: out }}
      />
    </div>
  );
}

function PanelProject({ tab, out }: BodyProps) {
  const state = useLive();
  const node = projectOf(state, tab.ref);
  if (node === undefined) return state.space === undefined ? null : <Gone name={tab.title} />;
  return (
    <div className={`${frameClass} ${styles.frame}`} data-part="panel-project" data-ref={tab.ref}>
      <ProjectCard key={node.id} node={node} move={{ to: "window", go: out }} />
    </div>
  );
}

function PanelPage({ tab, out }: BodyProps) {
  const t = useT();
  const panel = usePanel();
  // A page just made opens with its pen once: its tab forgets that as the page comes.
  const [fresh] = useState(tab.pen === true);
  useEffect(() => {
    if (fresh) panel?.moves.change(tab.ref, { kind: "page" });
  }, [fresh, panel, tab.ref]);
  const state = useLive();
  const row = [...state.pages.values()].find((p) => p.ref === tab.ref);
  return (
    <div className={`${frameClass} ${styles.frame}`} data-part="panel-page" data-ref={tab.ref}>
      <FrameHead
        path={
          <WindowPath
            nodes={row === undefined ? [] : trail(state.nodes, row.under)}
            end={<PathEnd>{tab.ref}</PathEnd>}
          />
        }
        // Open in the main view, the one act that makes a page beside the list useful: named where
        // the header has room, its mark alone where it has not.
        menu={
          <span className={chip.openSplit}>
            <button
              type="button"
              className={chip.open}
              data-part="to-main"
              aria-label={t("panel.toMain")}
              data-tip={t("panel.toMain")}
              onClick={out}
            >
              <MainViewIcon />
              <span className={chip.label} aria-hidden="true">
                <span>{t("panel.toMain")}</span>
              </span>
            </button>
          </span>
        }
      />
      <div className={styles.scroll}>
        <PageView page={tab.ref} fresh={fresh} inPanel />
      </div>
    </div>
  );
}

/**
 * The views a tab can hold: the view's own page in its own scroll, with no header, since the tab
 * names it already. The tab's menu has Open in the main view.
 */
const VIEWS = { activity: ActivityPage, agents: AgentsPage, library: SpaceLibrary } as const;

/** A view as a kind: its reference is its name, and it is always there. */
function viewKind(view: keyof typeof VIEWS): PanelKind {
  const Page = VIEWS[view];
  return {
    find: (_state, ref, t) =>
      ref === view
        ? {
            title: t(VIEW_LABEL[view]),
            mark: (
              <span className={styles.icon} aria-hidden="true">
                <ViewIcon view={view} />
              </span>
            ),
          }
        : undefined,
    Body: function PanelView() {
      return (
        <div className={`${frameClass} ${styles.frame}`} data-part="panel-view" data-ref={view}>
          <div
            ref={useContext(PanelFocus)}
            className={styles.scroll}
            data-scroller=""
            data-panel-focus=""
            tabIndex={-1}
          >
            <div className={styles.view}>
              <Page />
            </div>
          </div>
        </div>
      );
    },
    outside: { main: (space) => `/s/${space}/${view}` },
    kept: true,
  };
}

/** A file's tab, with the title of the thing it is attached to as the live rows hold it now. */
function FileBody(props: BodyProps) {
  const t = useT();
  const live = useLive();
  const { owner } = props.tab;
  const item = owner === undefined ? undefined : KINDS[owner.kind].find(live, owner.ref, t);
  return (
    <PanelFile
      {...props}
      owner={
        owner === undefined || item === undefined ? undefined : { ...owner, title: item.title }
      }
    />
  );
}

export const KINDS: { readonly [K in PanelKey]: PanelKind } = {
  task: {
    find: (state, ref) => {
      const row = [...state.tasks.values()].find((r) => r.ref === ref);
      return row === undefined ? undefined : taskItem(row);
    },
    Body: PanelTask,
    outside: { window: "task" },
    toRow: (_ref, item) => focusRowOf(item?.row),
  },
  routine: {
    find: (state, ref) => {
      const routine = routineOf(state, ref);
      if (routine === undefined) return undefined;
      return {
        title: routine.title,
        mark: (
          <span
            className={`${styles.loop} ${cue}`}
            data-priority={priorityOf(routine.priority)}
            aria-hidden="true"
          >
            <LoopIcon />
          </span>
        ),
      };
    },
    Body: PanelRoutine,
    outside: { window: "routine" },
    toRow: (ref) => focusInMain(`[data-part="routine-open"][data-ref="${CSS.escape(ref)}"]`),
  },
  project: {
    find: (state, id) => {
      const node = projectOf(state, id);
      if (node === undefined) return undefined;
      // Its area's colour, as the side menu's dot has it.
      const slot = areaSlots(state.nodes).get(trail(state.nodes, id)[0]?.id ?? id);
      return {
        title: node.title,
        mark: (
          <span
            className={slot === undefined ? styles.dot : `${styles.dot} slot-${String(slot)}`}
            aria-hidden="true"
          />
        ),
      };
    },
    Body: PanelProject,
    outside: { window: "project" },
  },
  page: {
    find: (state, ref) => {
      const page = [...state.pages.values()].find(
        (p) => p.ref === ref && p.deleted_at === undefined,
      );
      if (page === undefined) return undefined;
      return {
        title: page.title,
        mark: (
          <span className={styles.icon} aria-hidden="true">
            <ViewIcon view="library" />
          </span>
        ),
      };
    },
    Body: PanelPage,
    outside: { main: (space, ref) => `/s/${space}/page/${ref}` },
    toRow: (ref) => focusInMain(`a[data-part="page-row"][href$="/page/${CSS.escape(ref)}"]`),
  },
  activity: viewKind("activity"),
  agents: viewKind("agents"),
  library: viewKind("library"),
  // A file attached to a task: its tab's title is its name, which says how it is shown. A long one
  // is read for a while, so it stays drawn, as a view does.
  file: {
    find: () => undefined,
    Body: FileBody,
    kept: true,
    toRow: (ref) => focusInMain(`[data-file="${CSS.escape(ref)}"]`),
    mark: (
      <span className={styles.icon} aria-hidden="true">
        <FileIcon />
      </span>
    ),
  },
};

const KEYS = Object.keys(KINDS) as readonly PanelKey[];

/**
 * The kind whose live rows hold a tab's thing now: its own, else the one it became (a task that
 * became a routine, or one back), else its own still while no kind holds it.
 */
export function liveKind(state: LiveState, tab: PanelTab, t: Translate): PanelKey {
  if (KINDS[tab.kind].find(state, tab.ref, t) !== undefined) return tab.kind;
  return KEYS.find((key) => KINDS[key].find(state, tab.ref, t) !== undefined) ?? tab.kind;
}

/** The mark of a tab whose thing is not known: the plain circle. */
export const plainMark = <span className={styles.mark} aria-hidden="true" />;
