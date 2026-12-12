// Refresh in the top bar: the space's own agent's routine that brings the person's tasks up to date
// from what came in. Its first press makes it, with the app's words, the first agent of this
// computer that runs in the background and weekdays at 07:00, paused, so it runs only when pressed
// until the person resumes it, and opens its card on Routines, where the person reads and corrects
// all of it. After that a press runs it now, or opens its card while it works, asks something or
// its agent is not on this computer.
import { useState } from "react";
import { Button } from "react-aria-components";
import { routineWait, type RoutineRow, type RoutineWait } from "@ttasks/client/store";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import css from "../app/TopBar.module.css";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { runners } from "../task/runs.ts";
import { useMakeRoutine, useRoutineActions } from "./actions.ts";
import { useRoutineWindow } from "./address.ts";
import { LoopIcon } from "./Routine.tsx";

const styles = classes(css, ["button", "refresh"]);

const REFRESH_RULE = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=7;BYMINUTE=0";

/** The space's Refresh: its live routine marked so, finished and trashed ones not. */
const refreshOf = (routines: Iterable<RoutineRow>): RoutineRow | undefined =>
  [...routines].find(
    (r) => r.role === "refresh" && r.deleted_at === undefined && r.lifecycle === "active",
  );

/** What the button shows: none yet, ready to run, its agent not on this computer, or its wait. */
type Shown = "make" | "ready" | "elsewhere" | RoutineWait;

const SAYS: Readonly<Record<Shown, MessageId>> = {
  make: "refresh.make",
  ready: "refresh.run",
  working: "refresh.working",
  asks: "refresh.asks",
  retry: "refresh.retry",
  unfinished: "refresh.unfinished",
  elsewhere: "refresh.elsewhere",
};

export function Refresh({ live }: { readonly live: boolean }) {
  const t = useT();
  const say = useToast();
  const state = useLive();
  const clock = useClock(false);
  const routines = useRoutineWindow();
  const actions = useRoutineActions();
  const make = useMakeRoutine();
  const [making, setMaking] = useState(false);
  const agents = runners(state.instances);
  const refresh = refreshOf(state.routines.values());
  const wait = refresh === undefined ? undefined : routineWait(refresh);
  const here = refresh !== undefined && agents.some((i) => i.key === refresh.by);
  // Until the space is read the button stands in its place, not pressable, so New task beside it
  // never shifts under a press aimed at it.
  const shown: Shown | undefined =
    state.space === undefined
      ? undefined
      : refresh === undefined
        ? "make"
        : !here
          ? "elsewhere"
          : (wait ?? "ready");
  // While it works, asks or cannot run here, its card is where the person goes on.
  const opens = shown === "working" || shown === "asks" || shown === "elsewhere";
  const open = routines.open;
  const label = t(shown === undefined ? "refresh.title" : SAYS[shown]);
  return (
    <Button
      className={`${styles.button} ${styles.refresh}`}
      data-part="top-refresh"
      data-state={shown}
      aria-label={label}
      data-tip={label}
      isDisabled={!live || making || shown === undefined}
      onPress={() => {
        if (refresh !== undefined) {
          if (opens) open(refresh.ref);
          else actions.run(refresh);
        } else {
          const agent = agents[0];
          if (agent === undefined) {
            say(t("refresh.noAgent"));
            return;
          }
          setMaking(true);
          void make({ title: t("refresh.title") }, REFRESH_RULE, clock.timeZone, undefined, {
            key: agent.key,
            words: t("refresh.words"),
            role: "refresh",
          }).then((made) => {
            setMaking(false);
            if (made?.ref !== undefined) open(made.ref);
          });
        }
      }}
    >
      <LoopIcon />
    </Button>
  );
}
