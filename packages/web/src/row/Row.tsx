// The task row: the model from `renderRow` drawn in fixed columns. The title is a
// button that opens the task in the view's window; the checkbox, the sources, the folder, the star
// and the launch tile are its siblings, never its children, and do their own thing without opening
// it. A click anywhere else in the title's column, empty space included, opens it as the title does.
// A row never grows. A roving tabindex puts only the current row in the tab order: its title first,
// then its other controls.
//
// The row is memoised: it renders again only when its own task, its area or project, what busies
// its agent apps, its place in the list or its state (current, fresh) changes. Every prop it takes
// is a value the list keeps by identity, so a store update that touches one task renders one row.
import {
  memo,
  useContext,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import { Session } from "../context.ts";
import { whoWords } from "../actor.ts";
import type { Leaving } from "../edit/edits.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT, type Translate } from "../i18n/intl.tsx";
import { commandHeld, is } from "../keys/keymap.ts";
import { useIntl } from "react-intl";
import { aboveTitle, type NodeRow, type TaskRow } from "@ttasks/client/store";
import { agentMarker } from "../task/runs.ts";
import { placeFact, sourceFacts } from "../task/sources.ts";
import { AppMark } from "../app/AppMark.tsx";
import { useRowMenu } from "../app/ContextMenu.tsx";
import { paneOf } from "../list/reach.ts";
import { classes } from "../app/css.ts";
import { readOnly, type RowActions } from "./actions.ts";
import { tileClick, type BusyOf } from "./launch.ts";
import { formatInstant } from "@ttasks/client/today";
import { priorityTip, renderRow, type RowContext, type RowModel } from "./model.ts";
import { sayMsg } from "./say.ts";
import { TaskMenu } from "./TaskMenu.tsx";
import { answer } from "../theme/motion.ts";
import { useServes } from "../store/hooks.ts";
import { useHasDraft, useKeptActions } from "../unsent.ts";
import {
  ClockIcon,
  CopyIcon,
  FolderElsewhereIcon,
  PencilIcon,
  FolderIcon,
  PersonIcon,
  SourceIcon,
  StarIcon,
} from "./icons.tsx";
import css from "./Row.module.css";
import priorityCss from "./priority.module.css";

const { cue } = classes(priorityCss, ["cue"]);

const styles = classes(css, [
  "row",
  "line",
  "beneath",
  "marker",
  "check",
  "box",
  "main",
  "tline",
  "title",
  "chip",
  "summary",
  "prefix",
  "dot",
  "text",
  "slots",
  "due",
  "age",
  "effort",
  "sources",
  "source",
  "more",
  "slot",
  "folder",
  "launch",
  "icon",
  "tile",
  "move",
]);

const NO_LAST: LastUsed = {};

export interface RowProps {
  readonly task: TaskRow;
  readonly area: NodeRow | undefined;
  readonly slot: number | undefined;
  readonly project: NodeRow | undefined;
  readonly instances: readonly Instance[];
  /** The instances the space last opened a task in and ran one with here. */
  readonly last?: LastUsed;
  /** What busies each agent app with the task on this machine. */
  readonly busy: BusyOf | undefined;
  readonly ctx: RowContext;
  /** The row in the tab order (the roving tabindex). */
  readonly current: boolean;
  /** An agent just added it: it fades in. */
  readonly fresh: boolean;
  readonly posinset: number;
  readonly setsize: number;
  readonly actions: RowActions;
  /** Checked off and in its hold, or completed by someone else and leaving. */
  readonly leaving?: Leaving | undefined;
  /** Its place in the view comes from what an agent did when the page last heard: shown muted. */
  readonly muted?: boolean;
  /** What the view shows beneath the row's line, such as the agents that work on the task. */
  readonly beneath?: ReactNode;
  /** In a virtual list: the item's index and its offset from the list's top, in px. */
  readonly index?: number;
  readonly start?: number;
  readonly measure?: ((element: HTMLElement | null) => void) | undefined;
  /** A subtask's depth under the task above it in the list: its line is indented. */
  readonly depth?: number;
}

/** A source opens in a new tab with no opener and no referrer. */
const LINK_REL = ["noopener", "noreferrer"].join(" ");

function Slots({
  model,
  task,
  tab,
  still,
  actions,
  t,
}: {
  readonly model: RowModel;
  readonly task: TaskRow;
  readonly tab: number;
  /** The row offers nothing that changes the task, nor a launch. */
  readonly still: boolean;
  readonly actions: RowActions;
  readonly t: Translate;
}) {
  const say = (m: Parameters<typeof sayMsg>[1]) => sayMsg(t, m);
  const { launch, folder } = model;
  const tileTip = say(launch.tip);
  // Copy is Open's too: a space that cannot open tasks yet shows no tile.
  const launches = useServes("launch/busy");
  return (
    <div className={styles.slots}>
      <span
        className={styles.due}
        data-part="row-due"
        data-tone={model.due?.tone}
        data-tip={model.due === undefined ? undefined : say(model.due.tip)}
      >
        {model.due?.tone === "late" ? <ClockIcon /> : null}
        {model.due === undefined ? null : say(model.due.text)}
      </span>
      <span
        className={styles.age}
        data-tip={model.age === undefined ? undefined : say(model.age.tip)}
      >
        {model.age === undefined ? null : say(model.age.text)}
      </span>
      {/* Focusable, so the keyboard brings up what the level means as the mouse does. */}
      <span
        className={styles.effort}
        data-part="row-effort"
        {...(model.effort === undefined
          ? {}
          : {
              "data-tip": say(model.effort.tip),
              "aria-description": say(model.effort.tip),
              tabIndex: tab,
            })}
      >
        {model.effort?.key}
      </span>
      <span className={styles.sources}>
        {model.sources.shown.map((source, i) => {
          const tip = say(source.tip);
          return source.href === undefined ? (
            <span key={i} className={styles.source} role="img" aria-label={tip} data-tip={tip}>
              <SourceIcon kind={source.kind} />
            </span>
          ) : (
            <a
              key={i}
              className={styles.source}
              href={source.href}
              target="_blank"
              rel={LINK_REL}
              aria-label={tip}
              data-tip={tip}
              tabIndex={tab}
            >
              <SourceIcon kind={source.kind} />
            </a>
          );
        })}
        {model.sources.more === undefined ? null : (
          <span className={styles.more}>{say(model.sources.more)}</span>
        )}
      </span>
      <span className={`${styles.slot} ${styles.folder}`}>
        {folder.state === "empty" ? null : (
          <button
            type="button"
            className={styles.icon}
            data-part="folder"
            data-state={folder.state}
            aria-label={folder.tip === undefined ? undefined : say(folder.tip)}
            // A folder not found is looked for again: a drive may have come back since.
            aria-disabled={folder.state === "elsewhere"}
            data-tip={folder.tip === undefined ? undefined : say(folder.tip)}
            tabIndex={tab}
            onClick={() => {
              if (folder.state !== "elsewhere") actions.folder(task);
            }}
          >
            {folder.state === "elsewhere" ? <FolderElsewhereIcon /> : <FolderIcon />}
          </button>
        )}
      </span>
      <span className={styles.slot}>
        <button
          type="button"
          className={styles.icon}
          data-part="star"
          data-on={model.starred}
          aria-label={t("row.star")}
          aria-pressed={model.starred}
          // A finished task takes no edit, nor one in the Trash: its star would only be
          // refused.
          aria-disabled={still || task.lifecycle !== "active" || undefined}
          data-tip={t("row.star")}
          tabIndex={tab}
          onClick={() => {
            if (!still && task.lifecycle === "active") actions.star(task, !model.starred);
          }}
        >
          <StarIcon />
        </button>
      </span>
      <span className={`${styles.slot} ${styles.launch}`}>
        {launch.state === "none" || still || !launches ? null : (
          <button
            type="button"
            className={styles.tile}
            data-part="tile"
            data-state={launch.state}
            data-instance={launch.instance?.key}
            aria-label={
              launch.instance === undefined
                ? tileTip
                : t("row.openIn", { label: launch.instance.label })
            }
            aria-disabled={launch.state === "elsewhere" || launch.state === "opening"}
            data-tip={tileTip}
            tabIndex={tab}
            onClick={(event) => {
              // A double click is one click, even when the first one's answer came in between.
              if (event.detail > 1) return;
              const action = tileClick(launch.state);
              if (action === "open" && launch.instance !== undefined)
                void actions.open(task, launch.instance);
              else if (action === "expand") actions.show(task);
              else if (action === "copy") void actions.copy(task, event.shiftKey);
            }}
          >
            {launch.state === "copy_only" ? (
              <CopyIcon />
            ) : launch.instance === undefined ? null : (
              <AppMark target={launch.instance.target} app={launch.instance.app} />
            )}
          </button>
        )}
      </span>
    </div>
  );
}

/**
 * After a check-off or a dismissed question, focus moves to the next row, or else the previous
 * one, or else the view: never to a row that is itself leaving, nor to one of `leaving`, the
 * tasks the same action may take along (a task's open subtasks). A row that holds focus stays
 * where it is, so the row the person acted on is free to move.
 */
export function focusAfter(from: HTMLElement, leaving: ReadonlySet<string> = new Set()): void {
  const list = from.closest("[data-list]");
  const own = from.closest("li")?.querySelector<HTMLElement>('[data-part="title"]');
  const titles = [...(list?.querySelectorAll<HTMLElement>('[data-part="title"]') ?? [])];
  const at = own === null || own === undefined ? -1 : titles.indexOf(own);
  const open = (e: HTMLElement) => {
    const row = e.closest<HTMLElement>("li[data-key]");
    return row?.dataset["done"] !== "true" && !leaving.has(row?.dataset["key"] ?? "");
  };
  const next =
    titles.slice(at + 1).find(open) ?? titles.slice(0, Math.max(at, 0)).reverse().find(open);
  // The list's pane: the panel's tab keeps the focus, at its view's start where it has one.
  const pane = paneOf(from);
  (next ?? pane?.querySelector<HTMLElement>("[data-panel-focus]") ?? pane)?.focus({
    preventScroll: true,
  });
}

/**
 * Every task under `id`, finished or not, that the store holds or the list beside `from` shows:
 * what a move to the Trash takes along. A view that reads its own rows (Completed, search) shows
 * finished steps the store may not hold.
 */
function under(from: HTMLElement, id: string, tasks: Iterable<TaskRow>): Set<string> {
  const above = new Map<string, string>();
  for (const task of tasks) if (task.above !== undefined) above.set(task.id, task.above);
  const rows = from.closest("[data-list]")?.querySelectorAll<HTMLElement>("li[data-above]") ?? [];
  for (const row of rows) above.set(row.dataset["key"] ?? "", row.dataset["above"] ?? "");
  const found = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [task, parent] of above) {
      if (found.has(parent) && !found.has(task)) {
        found.add(task);
        grew = true;
      }
    }
  }
  found.delete(id);
  return found;
}

function RowView({
  task,
  area,
  slot,
  project,
  instances,
  last = NO_LAST,
  busy,
  ctx,
  current,
  fresh,
  posinset,
  setsize,
  actions: given,
  leaving,
  muted = false,
  beneath,
  index,
  start,
  measure,
  depth = 0,
}: RowProps) {
  const t = useT();
  const intl = useIntl();
  // A task in the Trash is for reading until it is restored: its row gets only the actions that
  // read (actions.ts).
  const trashed = task.deleted_at !== undefined;
  const still = trashed;
  const actions = still ? readOnly(given) : given;
  const place = placeFact(task.place);
  const marker = agentMarker(task.run, instances, task.questions?.[0]);
  const { live } = useContext(Session);
  const draft = useHasDraft(live.spaceId ?? "", task.id);
  const edits = useEdits();
  const kept = useKeptActions(live.spaceId ?? "", task, edits.sending(task.id));
  // A subtask's task above it, by its title, while the page holds it.
  const above = useSyncExternalStore(live.subscribe, () => aboveTitle(task, live.getState().tasks));
  const model = renderRow(
    {
      task,
      ...(marker === undefined ? {} : { marker }),
      ...(area === undefined ? {} : { area: { title: area.title, slot: slot ?? 1 } }),
      ...(project === undefined ? {} : { project: { title: project.title } }),
      ...(above === undefined ? {} : { above: { title: above } }),
      ...(depth > 0 ? { nested: true } : {}),
      instances,
      last,
      ...(busy === undefined ? {} : { busy }),
      sources: sourceFacts(t, task.sources),
      ...(task.sources_more === undefined ? {} : { sourcesMore: task.sources_more }),
      ...(place === undefined ? {} : { place }),
      ...(task.blocked_since === undefined ? {} : { blockedSince: task.blocked_since }),
      ...(draft ? { draft } : {}),
      ...(kept.length > 0 ? { notDone: true } : {}),
    },
    ctx,
  );
  // A finished task's line says how it ended; an open task, and one without an ending, the summary.
  const text = model.ending ?? model.summary;
  const tab = current ? 0 : -1;
  // Checked: completed, or checked off and in its hold. The box takes a check-off of an open task,
  // and during this tab's own hold, its undo.
  const active = task.lifecycle === "active";
  const checked = leaving === undefined ? !active : leaving.done;
  const checkable = !still && (leaving === undefined ? active : leaving.by === undefined);
  const completedTip =
    leaving?.by === undefined
      ? undefined
      : t("row.completedBy", {
          ...whoWords(leaving.by, instances, t),
          time: formatInstant(leaving.at ?? 0, ctx.clock, { timeStyle: "short" }),
        });
  // Its own: the same task can stand in two lists, the main view's and the side panel's.
  const described = useId();
  const tipOf = (priority: RowModel["priority"]) => {
    const tip = priorityTip(priority);
    return tip === undefined ? undefined : sayMsg(t, tip);
  };
  // With the command key held, beside the list in the side panel; the focus stays on the row.
  const show = (click?: Parameters<typeof commandHeld>[0]) => {
    actions.show(task, click !== undefined && commandHeld(click) ? "panel" : undefined);
  };
  // The title is corrected in the window, for typo fixes: only an open task's, the one kind the
  // service changes.
  const rename = () => {
    if (active && !still) actions.show(task, "rename");
  };
  // The Trash takes the task's subtasks along, finished ones too: focus goes past them.
  const trash = (from: HTMLElement) => {
    focusAfter(from, under(from, task.id, live.getState().tasks.values()));
    edits.trash(task);
  };
  const title = useRef<HTMLButtonElement>(null);
  const menu = useRowMenu(title);
  // The row the person moved out of the view: while focus holds it there with the data it
  // had, its move is done, so the button goes. Newer data (an undo) brings it back.
  const [movedFrom, setMovedFrom] = useState<TaskRow | undefined>(undefined);
  // The offset is a custom property set through the CSSOM (React's style object), which the CSP's
  // style-src allows; the stylesheet turns it into a transform. Nothing writes a style attribute.
  const position =
    start === undefined && depth === 0
      ? undefined
      : ({
          ...(start === undefined ? {} : { "--k-y": `${String(start)}px` }),
          ...(depth === 0 ? {} : { "--k-depth": String(depth) }),
        } as CSSProperties);
  return (
    <li
      ref={measure}
      className={styles.row}
      style={position}
      data-index={index}
      data-key={task.id}
      data-task={task.ref}
      data-above={task.above}
      data-current={current}
      data-fresh={fresh || undefined}
      data-done={leaving?.done === true || undefined}
      data-muted={muted || undefined}
      data-depth={depth === 0 ? undefined : depth}
      data-leaving={leaving !== undefined || undefined}
      aria-posinset={posinset}
      aria-setsize={setsize}
      onFocus={() => {
        if (!current) actions.current(task);
      }}
      {...menu.rowProps}
    >
      <div className={styles.line} data-row-line="">
        <span className={styles.marker} data-kind={model.marker?.kind}>
          {model.marker === undefined ? null : (
            <span
              role="img"
              aria-label={sayMsg(t, model.marker.tip)}
              data-tip={sayMsg(t, model.marker.tip)}
            >
              {model.marker.kind === "draft" ? <PencilIcon /> : null}
            </span>
          )}
        </span>
        <span className={styles.check} data-tip={completedTip}>
          {/* Check-off is final at once: the row holds, the toast offers Undo. A task
              in the Trash has no box: Restore is its one action. */}
          {trashed ? null : (
            <input
              type="checkbox"
              className={`${styles.box} ${cue}`}
              data-part="check"
              data-dropped={(leaving === undefined && task.lifecycle === "archived") || undefined}
              data-priority={model.priority}
              data-tip={tipOf(model.priority)}
              aria-label={sayMsg(t, model.done)}
              checked={checked}
              disabled={!checkable}
              tabIndex={tab}
              onChange={(event) => {
                const box = event.currentTarget;
                if (box.checked) answer(box);
                actions.check(task, box);
              }}
            />
          )}
        </span>
        <div
          className={styles.main}
          onClick={(event) => {
            // A control in the column does only its own thing, and a click that ends a selection
            // of the text selects it.
            if ((event.target as Element).closest("button, a, input") !== null) return;
            if (!(window.getSelection()?.isCollapsed ?? true)) return;
            // The row becomes current, as if its title had been clicked.
            event.currentTarget
              .querySelector<HTMLElement>('[data-part="title"]')
              ?.focus({ preventScroll: true });
            show(event);
          }}
        >
          <div className={styles.tline}>
            <button
              ref={title}
              type="button"
              className={styles.title}
              data-part="title"
              aria-haspopup="dialog"
              aria-describedby={described}
              tabIndex={tab}
              onClick={(event) => {
                // The second click of a double-click is the editor's.
                if (event.detail < 2) show(event);
              }}
              onDoubleClick={rename}
              onKeyDown={(event) => {
                if (is(event.nativeEvent, "rename")) {
                  event.preventDefault();
                  rename();
                } else if (is(event.nativeEvent, "open-in-panel")) {
                  event.preventDefault();
                  actions.show(task, "panel");
                } else if (is(event.nativeEvent, "trash")) {
                  event.preventDefault();
                  // A held key moves one task: its repeats reach the next row's title.
                  if (event.repeat || still) return;
                  trash(event.currentTarget);
                }
              }}
            >
              <span dir="auto">{model.title}</span>
            </button>
            {model.chip === undefined ? null : (
              <span className={styles.chip} data-kind={model.chip.kind}>
                {model.chip.person ? <PersonIcon /> : null}
                <span dir="auto">{sayMsg(t, model.chip.text)}</span>
              </span>
            )}
            {model.move === undefined || movedFrom === task ? null : (
              // The view's move out of it, visible on the row.
              <button
                type="button"
                className={styles.move}
                data-part="move"
                data-move={model.move.kind}
                tabIndex={tab}
                onClick={(event) => {
                  // Focus goes to the title first: the row then stays where it is, with its new
                  // data, until focus leaves it, and the button that goes with
                  // the move takes no focus with it.
                  event.currentTarget
                    .closest("[data-row-line]")
                    ?.querySelector<HTMLElement>('[data-part="title"]')
                    ?.focus({ preventScroll: true });
                  if (model.move === undefined) return;
                  setMovedFrom(task);
                  actions.move(task, model.move.kind);
                }}
              >
                {sayMsg(t, model.move.text)}
              </button>
            )}
          </div>
          {model.prefix === undefined && text === undefined ? null : (
            <div
              className={styles.summary}
              data-part={model.ending === undefined ? "summary" : "ending"}
            >
              {model.prefix === undefined ? null : (
                <span className={styles.prefix}>
                  {model.prefix.slot === undefined ? null : (
                    <span
                      className={`${styles.dot} slot-${String(model.prefix.slot)}`}
                      aria-hidden="true"
                    />
                  )}
                  <span dir="auto">{model.prefix.text}</span>
                </span>
              )}
              {text === undefined ? null : (
                <span className={styles.text} dir="auto">
                  {text}
                </span>
              )}
            </div>
          )}
        </div>
        <Slots model={model} task={task} tab={tab} still={still} actions={actions} t={t} />
        <span id={described} hidden>
          {intl.formatList(
            model.description.map((m) => sayMsg(t, m)),
            { type: "unit", style: "short" },
          )}
        </span>
      </div>
      {beneath === undefined ? null : <div className={styles.beneath}>{beneath}</div>}
      {menu.at === undefined ? null : (
        <TaskMenu
          at={menu.at}
          home={title}
          task={task}
          starred={model.starred}
          actions={actions}
          busy={busy}
          instances={instances}
          last={last}
          trash={() => {
            if (title.current !== null) trash(title.current);
          }}
          onClose={menu.close}
        />
      )}
    </li>
  );
}

export const Row = memo(RowView);
