// Each kind of thing a tab of the side panel holds, described once: how its tab shows it, its body,
// and where it opens outside the panel. The panel keeps the rest: the tabs, the one shown, the
// focus, and what this browser keeps of them.
//
// A task, a routine and a project stand in the window's frame, as their windows do; a page as on
// its screen. What is typed in one is kept for the thing (unsent.ts), so a tab that goes and comes
// back, or moves between window and panel, finds it. A thing that no longer exists keeps its tab,
// which says so.
import { useRouter } from "@tanstack/react-router";
import { useCallback, useContext, useEffect, useState, type ComponentType } from "react";
import { trail } from "@ttasks/client/store";
import { areaSlots } from "@ttasks/client/today";
import { classes } from "../app/css.ts";
import { MainViewIcon, ViewIcon } from "../app/Icons.tsx";
import { useProjectWindow } from "../app/project-link.tsx";
import { ProjectCard } from "../app/ProjectWindow.tsx";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { PageView } from "../library/PageScreen.tsx";
import { useRoutineActions } from "../routine/actions.ts";
import { useRoutineWindow } from "../routine/address.ts";
import { LoopIcon } from "../routine/Routine.tsx";
import { ReadRoutine } from "../routine/RoutineCard.tsx";
import { priorityOf } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import { useLive } from "../store/hooks.ts";
import type { LiveState } from "../store/store.ts";
import { useShownTask } from "../task/Tasks.tsx";
import chipCss from "../task/Chips.module.css";
import { PathEnd, WindowPath } from "../task/WindowPath.tsx";
import { FrameHead, frameClass } from "../window/Window.tsx";
import { usePanel, type BodyProps, type Item } from "./context.ts";
import css from "./Panel.module.css";
import { PanelTask, taskItem } from "./PanelTask.tsx";
import type { PanelKey, PanelTab } from "./state.ts";

const styles = classes(css, ["mark", "loop", "dot", "icon", "frame", "page", "gone"]);
const { cue } = classes(priorityCss, ["cue"]);
const chip = classes(chipCss, ["openSplit", "open", "label"]);

export interface PanelKind {
  /** The thing in the live rows; none when they do not hold it. */
  readonly find: (state: LiveState, ref: string) => Item | undefined;
  readonly Body: ComponentType<BodyProps>;
  /** Where it opens outside the panel: in a window over the page, or in the main view. */
  readonly outside: "window" | "main";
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
  const panel = usePanel();
  const actions = useRoutineActions();
  const routine = routineOf(state, tab.ref);
  // One that stops repeating is a task again, in the same tab.
  const task = routine === undefined && [...state.tasks.values()].some((r) => r.ref === tab.ref);
  useEffect(() => {
    if (task) panel?.moves.change(tab.ref, { kind: "task" });
  }, [task, panel, tab.ref]);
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
  const panel = usePanel();
  // A page just made opens with its pen once: its tab forgets that as the page comes.
  const [fresh] = useState(tab.pen === true);
  useEffect(() => {
    if (fresh) panel?.moves.change(tab.ref, { kind: "page" });
  }, [fresh, panel, tab.ref]);
  const t = useT();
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
        menu={
          // The one act that makes a page beside a task useful: named where the header has room.
          <span className={chip.openSplit}>
            <button
              type="button"
              className={chip.open}
              data-part="page-to-main"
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
      <div className={styles.page}>
        <PageView page={tab.ref} fresh={fresh} inPanel />
      </div>
    </div>
  );
}

export const KINDS: { readonly [K in PanelKey]: PanelKind } = {
  task: {
    find: (state, ref) => {
      const row = [...state.tasks.values()].find((r) => r.ref === ref);
      return row === undefined ? undefined : taskItem(row);
    },
    Body: PanelTask,
    outside: "window",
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
    outside: "window",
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
    outside: "window",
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
    outside: "main",
  },
};

/** The mark of a tab whose thing is not known: the plain circle. */
export const plainMark = <span className={styles.mark} aria-hidden="true" />;

/**
 * Takes a tab's thing out of the panel to where its kind opens outside it: a window over the page,
 * or the main view, and then the panel shows the tab the page was opened from.
 */
export function useOutside(): (tab: PanelTab) => void {
  const { actions } = useShownTask();
  const panel = usePanel();
  const routines = useRoutineWindow();
  const projects = useProjectWindow();
  const router = useRouter();
  const { live } = useContext(Session);
  return useCallback(
    (tab) => {
      panel?.moves.close(tab.ref);
      if (tab.kind === "task") actions.show(tab, "window");
      else if (tab.kind === "routine") routines.open(tab.ref, "window");
      else if (tab.kind === "project") projects.open(tab.ref, "window");
      else {
        if (tab.from !== undefined) panel?.moves.show(tab.from);
        panel?.leave();
        void router.navigate({
          to: "/s/$space/page/$ref",
          params: { space: live.spaceId ?? "", ref: tab.ref },
        });
      }
    },
    [actions, panel, routines, projects, router, live],
  );
}
