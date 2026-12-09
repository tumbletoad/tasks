// The shown tab's task, in the window's frame: the same task window, with what the panel changes.
// A task a link inside it opens comes as a tab beside it; its header offers "Open as a window" where
// a window offers "Open in the side panel"; the tabs close it, so it has no Close. A task the live
// rows do not hold (finished, or read before) is read with `task.get`, and while it leaves them it
// shows as it was last seen. A task that no longer exists keeps its tab, which says so.
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Instance } from "@ttasks/contracts/runs";
import type { TaskRow } from "@ttasks/client/store";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useEditState } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import type { RowActions } from "../row/actions.ts";
import { useClock } from "../row/useClock.ts";
import { useLive, useServes } from "../store/hooks.ts";
import { rowOfFacts } from "../task/detail.ts";
import { useAgentApps } from "../task/follow.tsx";
import { FollowedTaskWindow, useShownTask } from "../task/Tasks.tsx";
import { frameClass } from "../window/Window.tsx";
import { usePanel } from "./context.ts";
import css from "./Panel.module.css";
import type { PanelTab } from "./state.ts";

const styles = classes(css, ["frame", "gone"]);
const NO_INSTANCES: readonly Instance[] = [];

export function PanelTask({ tab }: { readonly tab: PanelTab }) {
  const t = useT();
  const { api, live } = useContext(Session);
  const state = useLive();
  const { leaving: holding, finishing } = useEditState();
  const launches = useServes("launch/busy");
  const { busy, last, cannot } = useAgentApps();
  const { actions } = useShownTask();
  const panel = usePanel();
  const { today } = useClock(false);
  const todayNow = useRef(today);
  todayNow.current = today;
  const fromStore = useMemo(
    () => [...state.tasks.values()].find((row) => row.ref === tab.ref),
    [state.tasks, tab.ref],
  );
  const own = (id: string | undefined) =>
    id === undefined ? undefined : (finishing.get(id) ?? holding.get(id)?.row);
  const seen = useRef<TaskRow | undefined>(undefined);
  const [read, setRead] = useState<
    { readonly row: TaskRow } | "reading" | "failed" | "gone" | undefined
  >(undefined);
  const row =
    own(seen.current?.id) ??
    fromStore ??
    (typeof read === "object" ? read.row : undefined) ??
    seen.current;
  if (row !== undefined) seen.current = row;
  // Not in the live rows: read as it is now, again each time it leaves them.
  const missing = fromStore === undefined;
  useEffect(() => {
    if (!missing || state.phase !== "live") return;
    let current = true;
    setRead("reading");
    api.client.task
      .get({ task: tab.ref })
      .then((answer) => {
        if (!current || answer.view !== "digest") return;
        setRead({ row: rowOfFacts(answer.task, live.getState().nodes, todayNow.current) });
      })
      .catch((error: unknown) => {
        if (!current || live.failed(error)) return;
        const code = (error as { code?: unknown } | null)?.code;
        setRead(code === "not_found" ? "gone" : "failed");
      });
    return () => {
      current = false;
    };
  }, [missing, tab.ref, api, live, state.phase]);

  // Inside the panel a task followed by a link opens as a tab beside this one.
  const panelActions = useMemo<RowActions>(
    () => ({
      ...actions,
      show: (task, how) => {
        if (how === "window" || panel === undefined) actions.show(task, how);
        else panel.open({ ref: task.ref }, true);
      },
      current: () => undefined,
    }),
    [actions, panel],
  );

  if (read === "gone" && fromStore === undefined) {
    return (
      <p className={styles.gone} data-part="panel-gone">
        {t("panel.gone", { ref: tab.ref })}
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
        // While it is read again it shows as it was last seen; a read that failed says so.
        unresolved={read === "failed" && fromStore === undefined ? "failed" : undefined}
        instances={launches ? state.instances : NO_INSTANCES}
        last={last}
        cannot={cannot}
        actions={panelActions}
        move={{
          to: "window",
          go: () => {
            panel?.moves.close(tab.ref);
            actions.show(row, "window");
          },
        }}
      />
    </div>
  );
}
