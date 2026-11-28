// The Routines page: every routine that comes back, Due, Coming and Paused, each opening its card in
// place. The card's words, notes and times are get_task's routine view, read again when the
// routine changes.
import { useRouterState } from "@tanstack/react-router";
import { Fragment, useContext, useEffect, useState } from "react";
import type { RoutineRow } from "@ttasks/client/store";
import { Session } from "../context.ts";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { useMakeRoutine, useRoutineActions } from "./actions.ts";
import { NewRoutine } from "./NewRoutine.tsx";
import { classes } from "../app/css.ts";
import { useT } from "../i18n/intl.tsx";
import css from "./Routine.module.css";
import { RoutineItem, RoutineLists } from "./Routine.tsx";
import { notesOf, RoutineCard, type RoutineRead } from "./RoutineCard.tsx";

const styles = classes(css, ["aligned", "alignedHead"]);

export function RoutinesPage() {
  const state = useLive();
  const clock = useClock(false);
  const actions = useRoutineActions();
  const asked = useRouterState({ select: (s) => s.location.state.routine });
  const arrival = useRouterState({ select: (s) => s.location.state.__TSR_key });
  const [open, setOpen] = useState<string | undefined>(asked);
  // Each arrival with a routine named opens its card, also when the page is on screen already.
  useEffect(() => {
    if (asked !== undefined) setOpen(asked);
  }, [asked, arrival]);
  const make = useMakeRoutine();
  return (
    <>
      <RoutineLists
        routines={state.routines.values()}
        clock={clock}
        actions={actions}
        instances={state.instances}
        open={open}
        onOpen={(routine) => {
          setOpen((now) => (now === routine.id ? undefined : routine.id));
        }}
        below={(routine) => <OpenCard routine={routine} />}
      />
      {/* Only a space that keeps routines makes one, as the side menu lists them only there. */}
      {state.space?.tree === true ? (
        <NewRoutine
          clock={clock}
          instances={state.instances}
          onMake={(title, rule, agent) =>
            make({ title }, rule, clock.timeZone, undefined, agent).then((m) => m !== undefined)
          }
        />
      ) : null}
    </>
  );
}

/**
 * An open routine's card, with what it reads: its description, notes and times done, read again
 * when the feed brings a change of the routine (its row, or a note on it) and when the feed is back
 * after a break. Only the newest read applies; a failed one keeps what shows, and says so.
 */
export function OpenCard({ routine }: { readonly routine: RoutineRow }) {
  const { api, live } = useContext(Session);
  const clock = useClock(false);
  const actions = useRoutineActions();
  const [read, setRead] = useState<RoutineRead | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    let newest = 0;
    const load = () => {
      newest += 1;
      const mine = newest;
      const base = live.store.asOf;
      api.client.task
        .get({ task: routine.ref, sections: ["context", "notes", "instructions"] })
        .then(
          (got) => {
            if (!current || mine !== newest || got.view !== "routine") return;
            setRead({
              context: got.routine.context ?? "",
              notes: notesOf(got.sections ?? {}),
              entries: got.history,
              base,
            });
            setFailed(false);
          },
          (error: unknown) => {
            if (!current || mine !== newest || live.failed(error)) return;
            setFailed(true);
          },
        );
    };
    load();
    const changed = live.onChanges(({ changes }) => {
      if (changes.some((c) => c.type === "routine" && c.id === routine.id)) load();
    });
    const back = live.onBack(load);
    return () => {
      current = false;
      changed();
      back();
    };
  }, [api, live, routine.ref, routine.id]);
  return (
    <RoutineCard routine={routine} read={read} failed={failed} clock={clock} actions={actions} />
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
  const [open, setOpen] = useState<string | undefined>(undefined);
  const finished = [...state.routines.values()]
    .filter((r) => r.lifecycle !== "active")
    .sort((a, b) => (b.completed_at ?? 0) - (a.completed_at ?? 0));
  if (finished.length === 0) return null;
  return (
    <section data-part="routines-finished" className={styles.aligned}>
      <h2 className={styles.alignedHead}>{t("routines.finished")}</h2>
      {finished.map((routine) => (
        <Fragment key={routine.id}>
          <RoutineItem
            routine={routine}
            clock={clock}
            actions={actions}
            instances={state.instances}
            onOpen={(r) => {
              setOpen((now) => (now === r.id ? undefined : r.id));
            }}
          />
          {open === routine.id ? <OpenCard routine={routine} /> : null}
        </Fragment>
      ))}
    </section>
  );
}
