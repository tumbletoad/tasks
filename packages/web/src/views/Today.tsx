// Today: today's date and a few numbers about the day, the questions agents asked that wait for the
// person, the routines, then Focus, This week, Next and Changes, with no heading above them, and
// after the tasks the pages agents changed (PageChanges).
// The sections and their membership are `todayOf` (@ttasks/client/today), a pure function of the
// live rows; this component hands their rows to the one list (TaskList), which draws every row and
// keeps the list's rules: nothing moves under focus, and a task opens in a window over the list.
//
// The numbers count what the page each links to lists: late and due today (Search, its tasks and
// routines), blocked on others (Blocked), and done this week (Completed). Each keeps its place and width as it changes,
// and none is guessed: done this week shows a dash until a read answers, and while the last one
// failed.
import { Link } from "@tanstack/react-router";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useIntl } from "react-intl";
import { changeLogOf } from "../app/changes.ts";
import { classes } from "../app/css.ts";
import {
  dayNumbersOf,
  areaSlots,
  TODAY_LABEL,
  todayOf,
  weekStartOf,
  type DayNumbers,
  type Today,
  formatDay,
  type Clock,
} from "@ttasks/client/today";
import { Session } from "../context.ts";
import type { Group } from "../list/items.ts";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { affects } from "../store/queries.ts";
import { questionsWaiting, trail, type RowQuestion } from "@ttasks/client/store";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { useEdits } from "../edit/useEdits.ts";
import { Questions } from "./Questions.tsx";
import { useNodeRunList } from "../app/NodeRun.tsx";
import { countFinished, type FinishedCounts } from "./finished.ts";
import css from "./Today.module.css";
import { TaskList, type GroupsOf } from "./TaskList.tsx";
import { PageChanges } from "../library/PageChanges.tsx";
import { useRoutineActions } from "../routine/actions.ts";
import { RoutineItem } from "../routine/Routine.tsx";
import { routinePlace } from "../routine/model.ts";
import { ProjectLink } from "../app/project-link.tsx";
import { InPanel, usePanel } from "../panel/context.ts";
import { useShownTask } from "../task/Tasks.tsx";
import { useRoutineWindow } from "../routine/address.ts";
import { windowShowing } from "../window/Window.tsx";
import routineCss from "../routine/Routine.module.css";

const styles = classes(css, [
  "day",
  "date",
  "numbers",
  "number",
  "value",
  "label",
  "asking",
  "askingTask",
  "askingAll",
]);
const routineStyles = classes(routineCss, ["aligned", "alignedHead"]);

/** Agents' changes may touch any task, so Today announces and fades in every agent's row. */
const ANY = (): boolean => true;

const COMPLETED = { kind: "completed" } as const;

export function TodayPage() {
  const t = useT();
  const { live } = useContext(Session);
  const state = useLive();
  const log = changeLogOf(live);
  const changes = useSyncExternalStore(log.subscribe, log.getEntries);
  const timed = useMemo(
    () => [...state.tasks.values()].some((row) => row.due_at !== undefined),
    [state.tasks],
  );
  const clock = useClock(timed);
  const today = useMemo(
    () => todayOf(state.tasks.values(), clock, { changes, routines: state.routines.values() }),
    [state.tasks, state.routines, clock, changes],
  );
  const numbers = useMemo(
    () => dayNumbersOf(state.tasks.values(), clock, state.routines.values()),
    [state.tasks, state.routines, clock],
  );
  const finished = useFinished(clock);

  // The sections of the rows the list hands over: the live rows and the rows in their check-off
  // hold, so a checked-off task stays at its place for the hold here too.
  const groups = useCallback<GroupsOf>(
    (tasks) => {
      const sections =
        tasks === state.tasks
          ? today.sections
          : todayOf(tasks.values(), clock, { changes }).sections;
      return sections.map((section): Group => ({
        key: section.key,
        kind: "section",
        label: TODAY_LABEL[section.key],
        sections: [{ key: section.key, tasks: section.tasks }],
      }));
    },
    [today, state.tasks, clock, changes],
  );

  return (
    <div>
      <Day clock={clock} numbers={numbers} finished={finished} />
      <TodayQuestions />
      <TodayRoutines today={today} clock={clock} />
      <TaskList
        key="today"
        view="today"
        grouping="flat"
        filter={ANY}
        groups={groups}
        clock={clock}
        empty={t("today.nothing")}
      />
      <PageChanges />
    </div>
  );
}

/**
 * The question of the space's run that waits, as the service decides it for a project: the space
 * has no row in the feed, so its runs are read as the space's page reads them.
 */
function useSpaceQuestion(): RowQuestion | undefined {
  const asking = useNodeRunList("space")
    .runs.filter((run) => run.waits === true)
    .at(-1);
  if (asking === undefined) return undefined;
  return {
    ref: asking.id,
    by: asking.instance,
    instance: asking.instance,
    text: asking.answer ?? "",
    at: asking.ended_at ?? asking.queued_at,
  };
}

/** How many questions' lines Today shows at first: the rest open in place. */
const QUESTIONS_SHOWN = 3;

/**
 * The questions agents asked that wait for the person, under the title of their task, project or
 * space, the newest question first: three at most, then a line that shows all of them here. A
 * task's title opens its window, or in the side panel its tab beside Today, where a note or a reply
 * answers them, with the focus in its field; a project's opens its window and the space's its page,
 * each with the question and its reply.
 */
function TodayQuestions() {
  const t = useT();
  const { expand, shown: windowTask, actions } = useShownTask();
  const docked = useContext(InPanel) !== undefined;
  // The task the person is in: the window's, or in the side panel the shown tab's.
  const panelTab = usePanel()?.state.shown;
  const shown = docked ? panelTab : windowTask;
  const { tasks, asking, instances, space, nodes } = useLive();
  const edits = useEdits();
  const spaceAsks = useSpaceQuestion();
  // A project's or the space's question waits beside the tasks', without Dismiss: the reply or a
  // later run there answers it.
  const rows = useMemo(
    () =>
      [
        ...[...asking.values(), ...[...tasks.values()].filter((row) => questionsWaiting(row) > 0)],
        // An archived project takes no new work: its question shows again once it is restored.
        ...[...nodes.values()].filter(
          (n) =>
            n.deleted_at === undefined &&
            n.questions?.length &&
            trail(nodes, n.id).every((level) => level.state === "active"),
        ),
        ...(spaceAsks === undefined || space === undefined
          ? []
          : [{ id: space.id, kind: "space" as const, title: space.name, questions: [spaceAsks] }]),
      ].sort((a, b) => (b.questions?.[0]?.at ?? 0) - (a.questions?.[0]?.at ?? 0)),
    [tasks, asking, nodes, spaceAsks, space],
  );
  /**
   * The task whose window or tab opens, by its ID or in the side panel its reference, and whether
   * its newest question is a run's, answered in its field.
   */
  const [opening, setOpening] = useState<{ readonly id: string; readonly reply: boolean }>();
  // The rest open here: a project's or the space's question has no other list.
  const [allShown, setAllShown] = useState(false);
  // The window opens once the list has the task (a finished one is read first): then its field.
  useEffect(() => {
    if (opening === undefined) return;
    // A run's question: the field its answer is typed in, once its runs are read. Else the
    // composer, where a note answers; a window without one (a finished task's) its first control.
    const field = () => {
      const card = docked ? panelTask(opening.id) : windowShowing(opening.id);
      if (opening.reply) {
        return card?.querySelector<HTMLElement>('[data-part="reply-words"]') ?? null;
      }
      return (
        card?.querySelector<HTMLElement>('[data-part="composer"]:not([readonly])') ??
        card?.querySelector<HTMLElement>("textarea, input, button, a[href]") ??
        null
      );
    };
    const reach = (element: HTMLElement) => {
      element.scrollIntoView({ block: "center" });
      element.focus({ preventScroll: true });
      setOpening(undefined);
    };
    const now = field();
    if (now !== null) {
      reach(now);
      return;
    }
    const watch = new MutationObserver(() => {
      const found = field();
      if (found !== null) {
        watch.disconnect();
        reach(found);
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
    };
  }, [opening, docked]);
  // The window showed the task and then went, or another took its place before the field came:
  // the person went on, and the wait is over.
  const arrived = useRef(false);
  useEffect(() => {
    if (opening === undefined) {
      arrived.current = false;
      return;
    }
    if (shown === opening.id) arrived.current = true;
    else if (arrived.current || shown !== undefined) setOpening(undefined);
  }, [opening, shown]);
  if (rows.length === 0) return null;
  const count = rows.reduce(
    (n, row) => n + ("kind" in row ? (row.questions?.length ?? 0) : questionsWaiting(row)),
    0,
  );
  return (
    <section
      data-part="today-questions"
      className={routineStyles.aligned}
      aria-label={t("agents.needsYou")}
    >
      <h2 className={routineStyles.alignedHead}>{t("agents.needsYou")}</h2>
      <ul className={styles.asking}>
        {(allShown ? rows : rows.slice(0, QUESTIONS_SHOWN)).map((row) => (
          <li key={row.id}>
            {"kind" in row ? (
              row.kind === "space" ? (
                <Link
                  to="/s/$space/$view"
                  params={{ space: space?.id ?? "", view: "library" }}
                  className={styles.askingTask}
                >
                  {row.title}
                </Link>
              ) : (
                <ProjectLink node={row} className={styles.askingTask} />
              )
            ) : (
              <button
                type="button"
                className={styles.askingTask}
                onClick={() => {
                  if (docked) actions.show(row);
                  else expand(row);
                  setOpening({
                    id: docked ? row.ref : row.id,
                    reply: row.questions?.[0]?.ref.startsWith("ru_") === true,
                  });
                }}
              >
                {row.title}
              </button>
            )}
            <Questions
              row={row}
              instances={instances}
              onDismiss={
                "kind" in row
                  ? undefined
                  : (newest) => {
                      edits.dismissQuestions(row, newest);
                    }
              }
            />
          </li>
        ))}
      </ul>
      {rows.length > QUESTIONS_SHOWN && !allShown ? (
        <p className={styles.askingAll}>
          <button
            type="button"
            data-part="all-questions"
            onClick={() => {
              setAllShown(true);
            }}
          >
            {t("today.allQuestions", { count })}
          </button>
        </p>
      ) : null}
    </section>
  );
}

/** The side panel's tab that shows the task `ref`. */
const panelTask = (ref: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(
    `aside[data-panel] [data-part="panel-task"][data-ref="${CSS.escape(ref)}"]`,
  );

/**
 * The routines Today holds (yours, and an agent's that needs you), above its tasks under a quiet "Routines" line as Focus and
 * Next have theirs, aligned with the task rows: due today or late, then this week's. Each line says
 * when; a routine takes no section of the tasks.
 */
function TodayRoutines({ today, clock }: { readonly today: Today; readonly clock: Clock }) {
  const t = useT();
  const { instances, nodes } = useLive();
  const actions = useRoutineActions();
  const windows = useRoutineWindow();
  const slots = useMemo(() => areaSlots(nodes), [nodes]);
  const routines = today.sections.flatMap((s) => s.routines ?? []);
  if (routines.length === 0) return null;
  return (
    <section
      data-part="today-routines"
      className={routineStyles.aligned}
      aria-label={t("today.routines")}
    >
      <h2 className={routineStyles.alignedHead}>{t("today.routines")}</h2>
      {routines.map((routine) => (
        <RoutineItem
          key={routine.id}
          routine={routine}
          clock={clock}
          actions={actions}
          instances={instances}
          place={routinePlace(nodes, slots, routine)}
          onOpen={(r, how) => {
            windows.open(r.ref, how);
          }}
        />
      ))}
    </section>
  );
}

/**
 * The tasks completed today and this week, read again when a task is finished or reopened, after
 * a fresh snapshot, when the feed is live again, and when the day changes. One read at a time:
 * changes while it runs ask for one more after it, so a burst of completions costs two reads. A
 * failed read leaves no answer: an old count could miss what was finished since.
 */
function useFinished(clock: Clock): FinishedCounts | undefined {
  const { api, live } = useContext(Session);
  const { today, timeZone } = clock;
  const day = `${live.spaceId ?? ""} ${today} ${timeZone}`;
  const [found, setFound] = useState<{ day: string; counts: FinishedCounts } | undefined>();
  useEffect(() => {
    let alive = true;
    let reading = false;
    let again = false;
    const read = () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      again = false;
      countFinished((input) => api.client.task.finished(input), weekStartOf(today), today, timeZone)
        .then(
          (counts) => {
            if (alive && !again) setFound({ day, counts });
          },
          () => {
            if (alive && !again) setFound(undefined);
          },
        )
        .finally(() => {
          reading = false;
          if (alive && again) read();
        });
    };
    read();
    const stop = live.onChanges(({ changes }) => {
      if (changes.some((change) => affects(COMPLETED, change))) read();
    });
    const unwatch = live.onBack(read);
    return () => {
      alive = false;
      stop();
      unwatch();
    };
  }, [api, live, today, timeZone, day]);
  return found?.day === day ? found.counts : undefined;
}

/** Today's date, then the day's numbers, each a link to the page that lists what it counts. */
function Day({
  clock,
  numbers,
  finished,
}: {
  readonly clock: Clock;
  readonly numbers: DayNumbers;
  readonly finished: FinishedCounts | undefined;
}) {
  const t = useT();
  const intl = useIntl();
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const date = t("row.fullDate", {
    weekday: formatDay(clock.today, clock.locale, { weekday: "long" }),
    day: Number(clock.today.slice(8, 10)),
    month: formatDay(clock.today, clock.locale, { month: "long" }),
  });
  /** A number's figure: a dash while it is not known yet. */
  const figure = (n: number | undefined, more = false) =>
    n === undefined ? DASH : more ? t("today.atLeast", { n }) : intl.formatNumber(n);
  const item = (
    kind: string,
    label: MessageId,
    n: number | undefined,
    to: { readonly q: string } | { readonly view: "blocked" | "completed" },
    more = false,
    sub?: string,
  ) => {
    const shown = figure(n, more);
    const inner = (
      <>
        <span className={styles.value} data-zero={n === 0 || undefined}>
          {shown}
        </span>
        {/* A share of the number stands after its label, as a fact: the tile has one figure. */}
        <span className={`${styles.label} facts`}>
          <span>{t(label)}</span>
          {sub === undefined ? null : <span data-part="share">{sub}</span>}
        </span>
      </>
    );
    const common = {
      className: styles.number,
      "data-kind": kind,
      "aria-label":
        sub === undefined
          ? t("today.numberName", { label: t(label), value: shown })
          : t("today.numberNameSub", { label: t(label), value: shown, sub }),
    };
    return (
      <li key={kind}>
        {"q" in to ? (
          <Link to="/s/$space/search" params={{ space }} search={{ q: to.q }} {...common}>
            {inner}
          </Link>
        ) : (
          <Link to="/s/$space/$view" params={{ space, view: to.view }} {...common}>
            {inner}
          </Link>
        )}
      </li>
    );
  };
  return (
    <div className={styles.day} data-part="day">
      <p className={styles.date} data-part="date">
        {date}
      </p>
      <ul className={styles.numbers} aria-label={t("today.numbers")}>
        {item("late", "today.late", numbers.late + numbers.lateRoutines, { q: "is:overdue" })}
        {item("due", "today.dueToday", numbers.dueToday + numbers.dueRoutines, { q: DUE_TODAY })}
        {item("blocked", "today.blocked", numbers.blocked, { view: "blocked" })}
        {item(
          "done",
          "today.doneWeek",
          finished?.week,
          { view: "completed" },
          finished?.more ?? false,
          // Today's share only once there is one: "· 0 today" says nothing.
          finished === undefined || finished.today === 0
            ? undefined
            : t("today.doneToday", { value: figure(finished.today, finished.todayMore) }),
        )}
      </ul>
    </div>
  );
}

/** What Due today counts: the open tasks due today, not the finished ones. */
const DUE_TODAY = "due:today -is:completed -is:archived";

/** What a number shows until it is known. */
const DASH = "–";
