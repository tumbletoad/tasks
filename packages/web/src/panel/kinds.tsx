// Each kind of thing a tab of the side panel holds, described once: how its tab shows it, its body,
// and where it opens outside the panel. The panel keeps the rest: the tabs, the one shown, the
// focus, and what this browser keeps of them.
import { useCallback, type ComponentType, type ReactNode } from "react";
import type { TaskRow } from "@ttasks/client/store";
import { classes } from "../app/css.ts";
import { priorityOf } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import type { LiveState } from "../store/store.ts";
import { useShownTask } from "../task/Tasks.tsx";
import { usePanel } from "./context.ts";
import css from "./Panel.module.css";
import { PanelTask } from "./PanelTask.tsx";
import type { PanelKey, PanelTab } from "./state.ts";

const styles = classes(css, ["mark"]);
const { cue } = classes(priorityCss, ["cue"]);

/** A tab's thing as its tab shows it. */
export interface Item {
  readonly title: string;
  /** The mark the thing has in a list. */
  readonly mark: ReactNode;
  /** Its row's key in a list, where the focus goes back when its tab closes. */
  readonly row?: string | undefined;
}

export interface BodyProps {
  readonly tab: PanelTab;
  /** What the body read of its thing, for its tab: newer than the live rows, or none. */
  readonly onRead: (item: Item | undefined) => void;
  /** Takes the thing out of the panel to where its kind opens outside it. */
  readonly out: () => void;
}

export interface PanelKind {
  /** The thing in the live rows; none when they do not hold it. */
  readonly find: (state: LiveState, ref: string) => Item | undefined;
  readonly Body: ComponentType<BodyProps>;
  /** Where it opens outside the panel: in a window over the page, or in the main view. */
  readonly outside: "window" | "main";
}

export const taskItem = (row: TaskRow): Item => ({
  title: row.title,
  row: row.id,
  mark: (
    <span
      className={`${styles.mark} ${cue}`}
      data-priority={priorityOf(row.priority)}
      data-done={row.lifecycle !== "active" || undefined}
      aria-hidden="true"
    />
  ),
});

export const KINDS: { readonly [K in PanelKey]: PanelKind } = {
  task: {
    find: (state, ref) => {
      const row = [...state.tasks.values()].find((r) => r.ref === ref);
      return row === undefined ? undefined : taskItem(row);
    },
    Body: PanelTask,
    outside: "window",
  },
};

/** The mark of a tab whose thing is not known: the plain circle. */
export const plainMark = <span className={styles.mark} aria-hidden="true" />;

/** Takes a tab's thing out of the panel to where its kind opens outside it. */
export function useOutside(): (tab: Pick<PanelTab, "kind" | "ref">) => void {
  const { actions } = useShownTask();
  const panel = usePanel();
  return useCallback(
    (tab) => {
      panel?.moves.close(tab.ref);
      actions.show(tab, "window");
    },
    [actions, panel],
  );
}
