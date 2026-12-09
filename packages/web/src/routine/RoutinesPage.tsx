// The Routines page: every routine that comes back, Due, Coming and Paused, each opening its window
// over the page (RoutineCard.tsx).
import { useMemo } from "react";
import { areaSlots } from "@ttasks/client/today";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { useMakeRoutine, useRoutineActions } from "./actions.ts";
import { NewRoutine } from "./NewRoutine.tsx";
import { useRoutineWindow } from "./address.ts";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import css from "./Routine.module.css";
import { RoutineItem, RoutineLists } from "./Routine.tsx";
import { routinePlace } from "./model.ts";

const styles = classes(css, ["aligned", "alignedHead"]);

export function RoutinesPage() {
  const state = useLive();
  const clock = useClock(false);
  const actions = useRoutineActions();
  const make = useMakeRoutine();
  const windows = useRoutineWindow();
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
      />
      {state.space === undefined ? null : (
        <NewRoutine
          space={state.space.id}
          clock={clock}
          instances={state.instances}
          onMake={(title, rule, agent) =>
            make({ title }, rule, clock.timeZone, undefined, agent).then((m) => m !== undefined)
          }
        />
      )}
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
