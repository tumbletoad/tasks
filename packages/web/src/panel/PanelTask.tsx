// The shown tab's task, in the window's frame: the same task window, with what the panel changes.
// A task a link inside it opens comes as a tab beside it; its header offers "Open as a window" where
// a window offers "Open in the side panel"; the tabs close it, so it has no Close. A task that no
// longer exists keeps its tab, which says so; one that becomes a routine stays in it as one.
import { useEffect, useMemo } from "react";
import type { TaskRow } from "@ttasks/client/store";
import type { Instance } from "@ttasks/contracts/runs";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import type { RowActions } from "../row/actions.ts";
import { priorityOf } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import { useLive, useServes } from "../store/hooks.ts";
import { useAgentApps } from "../task/follow.tsx";
import { FollowedTaskWindow, useShownTask } from "../task/Tasks.tsx";
import { useTaskRow } from "../task/useTaskRow.ts";
import { frameClass } from "../window/Window.tsx";
import { usePanel, type BodyProps, type Item } from "./context.ts";
import css from "./Panel.module.css";

const styles = classes(css, ["frame", "gone", "mark"]);
const { cue } = classes(priorityCss, ["cue"]);
const NO_INSTANCES: readonly Instance[] = [];

/** A task as its tab shows it: the check circle, its priority's ring and filled once done. */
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

export function PanelTask({ tab, onRead, out }: BodyProps) {
  const t = useT();
  const state = useLive();
  const launches = useServes("launch/busy");
  const { busy, last, cannot } = useAgentApps();
  const { actions } = useShownTask();
  const panel = usePanel();
  // Read as the window reads its own.
  const read = useTaskRow(tab.ref, (why) => {
    if (why === "routine") panel?.moves.change(tab.ref, { kind: "routine" });
  });
  const { row } = read;
  useEffect(() => {
    onRead(row === undefined ? undefined : taskItem(row));
  }, [row, onRead]);

  // Inside the panel a task followed by a link opens as a tab beside this one.
  const panelActions = useMemo<RowActions>(
    () => ({
      ...actions,
      show: (task, how) => {
        if (how === "window" || panel === undefined) actions.show(task, how);
        else panel.open({ kind: "task", ref: task.ref, from: tab.ref }, true);
      },
      current: () => undefined,
    }),
    [actions, panel, tab.ref],
  );

  if (read.gone || (row === undefined && read.unresolved === "failed")) {
    return (
      <p className={styles.gone} data-part="panel-gone">
        {read.gone ? t("panel.gone", { name: tab.ref }) : t("panel.unread", { ref: tab.ref })}
      </p>
    );
  }
  if (row === undefined) return null;
  return (
    <div className={`${frameClass} ${styles.frame}`} data-part="panel-task" data-ref={row.ref}>
      <FollowedTaskWindow
        key={row.id}
        task={row}
        busy={busy.get(row.id)}
        unresolved={read.unresolved}
        instances={launches ? state.instances : NO_INSTANCES}
        last={last}
        cannot={cannot}
        actions={panelActions}
        move={{ to: "window", go: out }}
      />
    </div>
  );
}
