// A routine's row and the Routines page's lists. The box is round with a small loop: checking it
// off logs this time and shows the next, and never finishes the routine, which only "Finish
// routine…" in its card does. Due routines offer Skip beside it. A row without actions (the
// search's) checks nothing off. A routine's title opens its window over the page (RoutineCard.tsx).
import { useRouterState } from "@tanstack/react-router";
import { useLayoutEffect, useRef, type MouseEvent } from "react";
import { useIntl } from "react-intl";
import { routineWait, type Nodes, type RoutineRow } from "@ttasks/client/store";
import type { Clock } from "@ttasks/client/today";
import type { Instance } from "@ttasks/contracts/runs";
import { ContextMenu, useRowMenu, type MenuEntry } from "../app/ContextMenu.tsx";
import { classes } from "../app/css.ts";
import { Icon } from "../app/Icons.tsx";
import { useList, useT } from "../i18n/intl.tsx";
import { commandHeld, is } from "../keys/keymap.ts";
import { noteFollowed } from "../library/parts.tsx";
import { linkWay, usePanel } from "../panel/context.ts";
import { useRoutineWindow, withRoutine } from "./address.ts";
import css from "./Routine.module.css";
import listCss from "../list/List.module.css";
import { priorityOf, priorityTip, routineCheckName } from "../row/model.ts";
import priorityCss from "../row/priority.module.css";
import { sayMsg } from "../row/say.ts";

const { cue } = classes(priorityCss, ["cue"]);
import {
  lastOf,
  routineGroups,
  runOf,
  scheduleOf,
  whenOf,
  whoOf,
  type RoutinePlace,
} from "./model.ts";

const styles = classes(css, [
  "item",
  "box",
  "main",
  "still",
  "title",
  "open",
  "line",
  "late",
  "skip",
  "group",
  "place",
  "dot",
]);
const { empty: emptyLine } = classes(listCss, ["empty"]);

/** A loop: work that comes back. */
export const LoopIcon = () => (
  <Icon>
    <path d="M19 12a7 7 0 0 1-12 4.9M5 12a7 7 0 0 1 12-4.9M17 3.5v3.6h-3.6M7 20.5v-3.6h3.6" />
  </Icon>
);

/** A link to a routine's window over the page on screen: its title, or the caller's words. */
function RoutineLink({
  routine,
  className,
  children,
}: {
  readonly routine: Pick<RoutineRow, "ref" | "title">;
  readonly className?: string | undefined;
  readonly children?: string | undefined;
}) {
  const href = useRouterState({ select: (s) => withRoutine(s.location.href, routine.ref) });
  const windows = useRoutineWindow();
  const panel = usePanel();
  return (
    <a
      href={href}
      className={className ?? `${styles.title} ${styles.open}`}
      data-part="routine-open"
      data-ref={routine.ref}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        noteFollowed(event.currentTarget);
        const way = linkWay(event, panel !== undefined);
        if (way === "browser") return;
        event.preventDefault();
        windows.open(routine.ref, way === "panel" ? "panel" : undefined);
      }}
    >
      {children ?? routine.title}
    </a>
  );
}

export interface RoutineActions {
  readonly done: (routine: RoutineRow) => void;
  readonly skip: (routine: RoutineRow) => void;
  readonly pause: (routine: RoutineRow) => void;
  readonly resume: (routine: RoutineRow) => void;
  /** An agent's routine runs again for its open time. None: the line offers no Run again. */
  readonly run?: (routine: RoutineRow) => void;
}

/**
 * The routine its menu just paused or resumed: its row moves to another group, and the focus that
 * was on it goes to it there.
 */
let following:
  { readonly id: string; readonly paused: boolean; readonly keys: boolean } | undefined;

export function RoutineItem({
  routine,
  clock,
  actions,
  onOpen,
  instances = [],
  place,
}: {
  readonly routine: RoutineRow;
  readonly clock: Clock;
  /** Where it is filed, where the view does not say so already: first on its line. */
  readonly place?: RoutinePlace | undefined;
  /** None: the row checks nothing off, and its title links to the routine's window. */
  readonly actions?: RoutineActions | undefined;
  /** This computer's agents: who does an agent's routine, by its label. */
  readonly instances?: readonly Instance[];
  /** Its title opens the routine's window; with the command key held, in the side panel. */
  readonly onOpen?: ((routine: RoutineRow, how?: "panel") => void) | undefined;
}) {
  const t = useT();
  const list = useList();
  const { locale } = useIntl();
  const schedule = scheduleOf(routine, t, { t, list, locale });
  const when = whenOf(routine, clock);
  const last = lastOf(routine, clock);
  // A paused routine runs only when pressed: what its last run did shows as for any other.
  const run = runOf(routine, clock);
  const wait = routineWait(routine);
  const again = actions?.run !== undefined && (wait === "unfinished" || wait === "retry");
  const finished = routine.lifecycle !== "active";
  const due =
    actions !== undefined && !finished && !routine.paused && routine.due_date <= clock.today;
  // Its loop stays its glyph; its priority is the ring's, as on a task's circle.
  const priority = priorityOf(routine.priority);
  const tip = priorityTip(priority);
  const title = useRef<HTMLButtonElement>(null);
  const menu = useRowMenu(title);
  const panel = usePanel();
  useLayoutEffect(() => {
    if (following?.id !== routine.id || following.paused !== routine.paused) return;
    const keys = following.keys;
    following = undefined;
    if (document.activeElement === null || document.activeElement === document.body) {
      title.current?.focus({ focusVisible: keys });
    }
  });
  // Its menu (app/ContextMenu.tsx): Open and Open in the side panel, Active or Paused as its card
  // has them, and Skip where the row offers it.
  const entries = (): readonly MenuEntry[] => [
    {
      kind: "action",
      id: "open",
      text: t("menu.open"),
      part: "menu-open",
      run: () => onOpen?.(routine),
    },
    ...(panel === undefined
      ? []
      : [
          {
            kind: "action",
            id: "panel",
            text: t("panel.dock"),
            part: "menu-panel",
            run: () => onOpen?.(routine, "panel"),
          } as const,
        ]),
    ...(finished || actions === undefined
      ? []
      : [
          { kind: "line" } as const,
          {
            kind: "choices",
            id: "status",
            text: t("fact.status"),
            part: "menu-routine-status",
            value: routine.paused ? "paused" : "active",
            shown: t(routine.paused ? "routine.paused" : "routine.active"),
            choices: [
              { key: "active", text: t("routine.active") },
              { key: "paused", text: t("routine.paused") },
            ],
            choose: (key: string) => {
              following = {
                id: routine.id,
                paused: key === "paused",
                keys: menu.at?.x === undefined,
              };
              (key === "paused" ? actions.pause : actions.resume)(routine);
            },
          } as const,
        ]),
    ...(due
      ? [
          {
            kind: "action",
            id: "skip",
            text: t("routine.skip"),
            part: "menu-skip",
            run: () => {
              actions.skip(routine);
            },
          } as const,
        ]
      : []),
  ];
  // A row whose title opens nothing has no menu: the search's, whose title is a link.
  const menuable = actions !== undefined && onOpen !== undefined;
  return (
    <div
      className={styles.item}
      data-part="routine"
      data-ref={routine.ref}
      {...(menuable ? menu.rowProps : {})}
    >
      {/* A finished routine comes back no more: its box is its mark, and checks nothing off. */}
      {finished || actions === undefined ? (
        <span
          className={`${styles.box} ${styles.still} ${cue}`}
          data-priority={priority}
          aria-hidden="true"
        >
          <LoopIcon />
        </span>
      ) : (
        <button
          type="button"
          className={`${styles.box} ${cue}`}
          data-part="routine-check"
          data-priority={priority}
          data-tip={tip === undefined ? undefined : sayMsg(t, tip)}
          aria-label={sayMsg(t, routineCheckName(routine.title, priority))}
          onClick={() => {
            actions.done(routine);
          }}
        >
          <LoopIcon />
        </button>
      )}
      <div className={styles.main}>
        {actions === undefined ? (
          <RoutineLink routine={routine} />
        ) : onOpen === undefined ? (
          <div className={styles.title}>{routine.title}</div>
        ) : (
          <button
            ref={title}
            type="button"
            className={`${styles.title} ${styles.open}`}
            data-part="routine-open"
            data-row-title=""
            data-ref={routine.ref}
            onClick={(event) => {
              // With the command key held, beside the list in the side panel.
              onOpen(routine, commandHeld(event) ? "panel" : undefined);
            }}
            onKeyDown={(event) => {
              if (!is(event.nativeEvent, "open-in-panel")) return;
              event.preventDefault();
              onOpen(routine, "panel");
            }}
          >
            {routine.title}
          </button>
        )}
        <div className={`${styles.line} facts`}>
          {place === undefined ? null : (
            <span className={styles.place} data-part="routine-place">
              {place.slot === undefined ? null : (
                <span className={`${styles.dot} slot-${String(place.slot)}`} aria-hidden="true" />
              )}
              <span dir="auto">{place.text}</span>
            </span>
          )}
          <span data-part="routine-part">{schedule}</span>
          <span data-part="routine-part">{whoOf(routine, instances, t)}</span>
          {routine.paused && !finished ? null : (
            <span
              data-part="routine-part"
              className={when.id === "routine.late" ? styles.late : undefined}
            >
              {t(when.id, when.values)}
            </span>
          )}
          {last === undefined ? null : (
            <span data-part="routine-part">{t(last.id, last.values)}</span>
          )}
          {run === undefined ? null : (
            <span
              data-part="routine-run"
              className={
                run.id === "routine.running" || run.id === "routine.couldNotStart"
                  ? undefined
                  : styles.late
              }
            >
              {t(run.id, run.values)}
            </span>
          )}
        </div>
      </div>
      {again ? (
        <button
          type="button"
          className={styles.skip}
          data-part="routine-run-again"
          aria-label={t("routine.runAgainThis", { title: routine.title })}
          onClick={() => {
            actions.run?.(routine);
          }}
        >
          {t("routine.runAgain")}
        </button>
      ) : null}
      {due ? (
        <button
          type="button"
          className={styles.skip}
          data-part="routine-skip"
          aria-label={t("routine.skipThis", { title: routine.title })}
          onClick={() => {
            actions.skip(routine);
          }}
        >
          {t("routine.skip")}
        </button>
      ) : null}
      {menu.at === undefined ? null : (
        <ContextMenu
          at={menu.at}
          home={title}
          label={routine.title}
          entries={entries()}
          onClose={menu.close}
        />
      )}
    </div>
  );
}

/** The Routines page's lists: Due, Coming, then Paused with its count. */
export function RoutineLists({
  routines,
  clock,
  actions,
  instances = [],
  onOpen,
  placeOf,
  nodes,
  empty,
}: {
  readonly routines: Iterable<RoutineRow>;
  readonly clock: Clock;
  readonly actions: RoutineActions;
  readonly instances?: readonly Instance[];
  readonly onOpen?: (routine: RoutineRow, how?: "panel") => void;
  /** Where each is filed. */
  readonly placeOf?: (routine: RoutineRow) => RoutinePlace | undefined;
  /** The tree, whose order lists routines due at one time with one title. */
  readonly nodes?: Nodes;
  /** The words of the line shown instead when there is no routine. None: nothing shows. */
  readonly empty?: string | undefined;
}) {
  const t = useT();
  const groups = routineGroups(routines, clock, nodes);
  const section = (key: "due" | "coming" | "paused", rows: readonly RoutineRow[]) =>
    rows.length === 0 ? null : (
      <section key={key} data-part={`routines-${key}`}>
        <h2 className={styles.group}>
          {key === "paused"
            ? t("routines.paused", { count: rows.length })
            : t(key === "due" ? "routines.due" : "routines.coming")}
        </h2>
        {rows.map((routine) => (
          <RoutineItem
            key={routine.id}
            routine={routine}
            clock={clock}
            actions={actions}
            instances={instances}
            onOpen={onOpen}
            place={placeOf?.(routine)}
          />
        ))}
      </section>
    );
  if (
    empty !== undefined &&
    groups.due.length + groups.coming.length + groups.paused.length === 0
  ) {
    return (
      <p className={emptyLine}>
        <span data-empty-line="" tabIndex={-1}>
          {empty}
        </span>
      </p>
    );
  }
  return (
    <>
      {section("due", groups.due)}
      {section("coming", groups.coming)}
      {section("paused", groups.paused)}
    </>
  );
}
