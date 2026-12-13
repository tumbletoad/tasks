// The Routines page: every routine that comes back, Due, Coming and Paused, each opening its window
// over the page (RoutineCard.tsx), or a line that says what a routine is while there is none, and
// New routine under them, which opens the new routine's (NewRoutineWindow.tsx).
import { useMemo } from "react";
import { areaSlots } from "@ttasks/client/today";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { useRoutineActions } from "./actions.ts";
import { useRoutineWindow } from "./address.ts";
import { classes } from "../app/css.ts";
import { PlusIcon } from "../app/Icons.tsx";
import { useNewWindow } from "../window/history.ts";
import { useT } from "../i18n/intl.tsx";
import css from "./Routine.module.css";
import { RoutineItem, RoutineLists } from "./Routine.tsx";
import { routinePlace } from "./model.ts";

const styles = classes(css, ["aligned", "alignedHead", "add"]);

export function RoutinesPage() {
  const t = useT();
  const state = useLive();
  const clock = useClock(false);
  const actions = useRoutineActions();
  const windows = useRoutineWindow();
  const newRoutine = useNewWindow("routine");
  const slots = useMemo(() => areaSlots(state.nodes), [state.nodes]);
  return (
    <>
      <RoutineLists
        placeOf={(routine) => routinePlace(state.nodes, slots, routine)}
        nodes={state.nodes}
        routines={state.routines.values()}
        clock={clock}
        actions={actions}
        instances={state.instances}
        onOpen={(routine, how) => {
          windows.open(routine.ref, how);
        }}
        // The line shows once the routines are live, not while they load.
        empty={state.phase === "live" ? t("routines.empty") : undefined}
      />
      <button
        type="button"
        className={styles.add}
        data-part="routine-new"
        onClick={newRoutine.open}
      >
        <PlusIcon />
        {t("routine.new")}
      </button>
    </>
  );
}

/**
 * The routines finished for good, newest first, for Completed: each marked as a routine, its card
 * with its times done. Undo of the finish, or of its toast, brings one back.
 */
export function FinishedRoutines() {
  const t = useT();
  const state = useLive();
  const clock = useClock(false);
  const actions = useRoutineActions();
  const windows = useRoutineWindow();
  const finished = [...state.routines.values()]
    .filter((r) => r.lifecycle !== "active")
    .sort((a, b) => (b.completed_at ?? 0) - (a.completed_at ?? 0));
  if (finished.length === 0) return null;
  return (
    <section data-part="routines-finished" className={styles.aligned}>
      <h2 className={styles.alignedHead}>{t("routines.finished")}</h2>
      {finished.map((routine) => (
        <RoutineItem
          key={routine.id}
          routine={routine}
          clock={clock}
          actions={actions}
          instances={state.instances}
          onOpen={(r, how) => {
            windows.open(r.ref, how);
          }}
        />
      ))}
    </section>
  );
}
