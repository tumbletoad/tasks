// The Trash: what was moved there on purpose, one group per change, newest first, read in pages
// (trash.ts) because the live store never holds removed tasks. A change of several tasks is headed
// by who moved them and when, with "Restore these"; every row says where its task was and has its
// own Restore. One field finds an old one by reference or title words across every page. The page
// reads again whenever the feed restores or removes a task (queries.ts). The routines in
// the Trash follow the tasks (routine/TrashedRoutines.tsx), then the library's pages
// (library/TrashedPages.tsx), found by the same field. At its foot: the unsent
// words of tasks in the Trash or that this space does not have now, with Copy and Discard, and
// what the Trash promises.
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import type { Instance } from "@ttasks/contracts/runs";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { useEdits } from "../edit/useEdits.ts";
import { useT, type Translate } from "../i18n/intl.tsx";
import { formatWhen, type Clock } from "@ttasks/client/today";
import { sayMsg } from "../row/say.ts";
import { useClock } from "../row/useClock.ts";
import { useLive, usePagedQuery, useServes } from "../store/hooks.ts";
import { affects } from "../store/queries.ts";
import type { Nodes, TaskRow } from "@ttasks/client/store";
import { parentRef, placeTitles } from "../task/place.ts";
import { pathText } from "../task/PlacePath.tsx";
import { onKept } from "../kept.ts";
import { whoWords } from "../actor.ts";
import { letGo, readDraftFiles, useUnsent } from "../unsent.ts";
import { readable } from "../files/attach.ts";
import { TaskList, type GroupsOf } from "./TaskList.tsx";
import { TrashedPages } from "../library/TrashedPages.tsx";
import { TrashedRoutines } from "../routine/TrashedRoutines.tsx";
import {
  keepTrashSeen,
  movedByOthers,
  seenName,
  trashGroups,
  trashSeen,
  trashSource,
  type Removal,
  type TrashedRow,
} from "./trash.ts";
import css from "./Trash.module.css";
import listCss from "./TaskList.module.css";

const styles = classes(css, [
  "page",
  "find",
  "where",
  "restore",
  "unsent",
  "word",
  "text",
  "kind",
  "act",
  "foot",
]);
const list = classes(listCss, ["line", "more"]);

/** No open task belongs to the Trash: its rows are the query's. */
const NONE = (): boolean => false;
const QUERY = { kind: "trash" } as const;
/** How far below the screen the list's end starts the next page: one screen ahead. */
const AHEAD = "0px 0px 100% 0px";
/** Typing in the find field reads once the person pauses this long. */
const FIND_MS = 250;

export function TrashPage() {
  const t = useT();
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  // Routines or pages in the Trash: it is not empty, whatever its tasks. Undefined until the
  // first read of them has its answer.
  const [routines, setRoutines] = useState<boolean>();
  const [pages, setPages] = useState<boolean>();
  const [listed, setListed] = useState(false);
  const settle = useCallback(() => {
    setListed(true);
  }, []);
  // The unsent words show once everything above them has its first answer, failed or not:
  // arriving later, it would move their Discard under a click.
  const settled = listed && routines !== undefined && pages !== undefined;
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(typed.trim());
    }, FIND_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [typed]);
  return (
    <div className={styles.page}>
      <input
        type="search"
        className={styles.find}
        data-part="trash-find"
        aria-label={t("trash.find")}
        placeholder={t("trash.find")}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {/* Another search is another query: it starts at its top. */}
      <TrashList key={q} q={q} others={routines === true || pages === true} onSettled={settle} />
      <TrashedRoutines q={q} onRows={setRoutines} />
      <TrashedPages q={q} onRows={setPages} />
      <UnsentWords hidden={!settled} />
      <p className={styles.foot}>{t("trash.footer")}</p>
    </div>
  );
}

/** A change's heading: who moved how many tasks there, when, and why when it was given. */
function changeTitle(
  removal: Removal,
  clock: Clock,
  t: Translate,
  instances: readonly Instance[],
): string {
  const values = {
    ...whoWords(removal.by, instances, t),
    count: removal.count,
    when: formatWhen(Date.parse(removal.at), clock),
  };
  return removal.reason === undefined
    ? t("trash.change", values)
    : t("trash.changeWhy", { ...values, why: removal.reason });
}

/**
 * Where a task in the Trash was: its parent task, its projects from the top, else its list. A
 * subtask listed under its parent says nothing: the parent stands above it.
 */
function whereOf(row: TrashedRow, nodes: Nodes, t: Translate, nested: boolean): string | undefined {
  const parent = parentRef(row.under);
  if (parent !== undefined) return nested ? undefined : t("trash.subtaskOf", { ref: parent });
  const titles = placeTitles(nodes, row.under);
  if (titles.length > 0) return pathText(titles, 0, t);
  if (row.lifecycle !== "active") return t("nav.completed");
  return row.inbox ? t("nav.inbox") : t("nav.open");
}

function TrashList({
  q,
  others,
  onSettled,
}: {
  readonly q: string;
  readonly others: boolean;
  readonly onSettled: () => void;
}) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const edits = useEdits();
  const clock = useClock(false);
  const { instances } = useLive();
  const source = useMemo(() => trashSource((input) => api.client.task.trash(input), q), [api, q]);
  const { state, query } = usePagedQuery(QUERY, source);
  const served = useServes("task.trash");
  // What the whole Trash shows is seen, also a removal that arrives while it is open.
  const space = live.spaceId;
  useEffect(() => {
    if (space !== undefined && q === "" && state.phase === "ready")
      keepTrashSeen(space, state.rows);
  }, [space, q, state.phase, state.rows]);
  useEffect(() => {
    if (state.phase === "ready" || state.phase === "failed") onSettled();
  }, [state.phase, onSettled]);
  // "Restore these": the change's tasks still in the Trash, as one change with its own Undo.
  const restoreChange = useCallback(
    (removal: Removal) => {
      edits
        .write(
          (request) =>
            api.client.task.delete({ restore: true, change: removal.id, request_id: request }),
          (value) => {
            if (!("moved" in value)) return { id: "toast.restoredSome" };
            const already = value.already?.length ?? 0;
            const later = value.later?.length ?? 0;
            return value.moved.length === 0
              ? undefined
              : {
                  id: "toast.restoredChange",
                  values: { count: value.moved.length, already, later },
                };
          },
          { undo: true },
        )
        .then(
          (value) => {
            if (!("moved" in value) || value.moved.length > 0) return;
            const already = value.already?.length ?? 0;
            const later = value.later?.length ?? 0;
            say(t("toast.restoredNone", { already, later }));
          },
          (error: unknown) => {
            if (live.failed(error)) return;
            const readOnly = readOnlyReason(error);
            if (readOnly !== undefined) {
              say(t("edit.notSavedReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }));
              return;
            }
            const reason = (error as { data?: { reason?: unknown } }).data?.reason;
            say(
              t(reason === "change_gone" ? "toast.restoreChangeGone" : "toast.restoreChangeFailed"),
            );
          },
        );
    },
    [api, edits, live, say, t],
  );
  const face = useMemo(
    () => ({
      title: (removal: Removal) => changeTitle(removal, clock, t, instances),
      restore: (removal: Removal) => ({
        label: t("trash.restoreThese", { count: removal.count }),
        run: () => {
          restoreChange(removal);
        },
      }),
    }),
    [clock, t, restoreChange, instances],
  );
  const groups = useCallback<GroupsOf>(() => trashGroups(state.rows, face), [state.rows, face]);
  const beneath = useCallback(
    (row: TaskRow, depth: number) =>
      row.deleted_at === undefined ? undefined : (
        <Where
          row={row as TrashedRow}
          nested={depth > 0}
          onRestore={() => {
            edits.restore(row);
          }}
        />
      ),
    [edits],
  );
  const more = useRef<HTMLButtonElement>(null);
  const [holding, setHolding] = useState(false);
  const next = state.phase === "ready" && state.more;
  useEffect(() => {
    const button = more.current;
    if (!next || button === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void query.more();
      },
      { rootMargin: AHEAD },
    );
    observer.observe(button);
    return () => {
      observer.disconnect();
    };
  }, [next, state.rows, query]);
  return (
    <>
      <TaskList
        key="trash"
        view="trash"
        grouping="area"
        filter={NONE}
        groups={groups}
        clock={clock}
        empty={
          state.phase !== "ready" || others
            ? undefined
            : t(q === "" ? "view.empty.trash" : "trash.noMatch")
        }
        beneath={beneath}
      />
      {!served ? (
        <p className={list.line} role="status">
          {t("trash.notYet")}
        </p>
      ) : state.phase === "failed" ? (
        <p className={list.line} role="status">
          {t("trash.failed")}
          <button
            type="button"
            className={list.more}
            onClick={() => {
              void query.refresh();
            }}
          >
            {t("edit.tryAgain")}
          </button>
        </p>
      ) : null}
      {(state.more && state.phase !== "failed") || holding ? (
        <button
          ref={more}
          type="button"
          className={list.more}
          aria-disabled={state.phase === "loading" || !state.more || undefined}
          onFocus={() => {
            setHolding(true);
          }}
          onBlur={() => {
            setHolding(false);
          }}
          onClick={() => {
            void query.more();
          }}
        >
          {t(state.more ? "completed.more" : "completed.all")}
        </button>
      ) : null}
    </>
  );
}

/**
 * After a Restore, focus moves to the next row, or else the previous one, or else the view, as after
 * a check-off: a row keeps its place while it holds focus, and the restored task leaves the list.
 */
function focusAfter(from: HTMLElement): void {
  const rows = [
    ...(from.closest("[data-list]")?.querySelectorAll<HTMLElement>("li[data-task]") ?? []),
  ];
  const own = from.closest<HTMLElement>("li[data-task]");
  const at = own === null ? -1 : rows.indexOf(own);
  const next = rows[at + 1] ?? (at > 0 ? rows[at - 1] : undefined);
  (
    next?.querySelector<HTMLElement>('[data-part="title"]') ?? document.getElementById("main")
  )?.focus({
    preventScroll: true,
  });
}

/** Beneath a row of the Trash: where its task was, and its own Restore. */
function Where({
  row,
  nested,
  onRestore,
}: {
  readonly row: TrashedRow;
  readonly nested: boolean;
  readonly onRestore: () => void;
}) {
  const t = useT();
  const { nodes } = useLive();
  const where = whereOf(row, nodes, t, nested);
  return (
    <span className={styles.where} data-part="trash-where">
      {where === undefined ? null : <span dir="auto">{where}</span>}
      <button
        type="button"
        className={styles.restore}
        data-part="restore"
        aria-label={t("trash.restoreLabel", { ref: row.ref })}
        onClick={(event) => {
          focusAfter(event.currentTarget);
          onRestore();
        }}
      >
        {t("trash.restore")}
      </button>
    </span>
  );
}

/** A task ID as the service gives one: what is kept under another name is not asked about. */
const TASK_ID = /^t_[0-9a-hjkmnp-tv-z]{26}$/u;
/** Tasks per read of the Trash by task. */
const PAGE = 200;
/** Reads of a task's digest at once, for the words of tasks neither listed nor in the Trash. */
const AT_ONCE = 8;

const isGone = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "not_found";

/**
 * Of `tasks`, none of them in the live store: those in the Trash, with their reference, and those
 * the space does not have now (null). Every one is asked about. A task the space has outside the
 * Trash (a finished one) is neither: its words are its card's.
 */
async function whereAre(
  client: Client,
  tasks: readonly string[],
): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>();
  for (let at = 0; at < tasks.length; at += PAGE) {
    const page = await client.task.trash({ tasks: tasks.slice(at, at + PAGE), limit: PAGE });
    for (const row of page.rows) found.set(row.id, row.ref);
  }
  const rest = tasks.filter((task) => !found.has(task));
  for (let at = 0; at < rest.length; at += AT_ONCE) {
    await Promise.all(
      rest.slice(at, at + AT_ONCE).map((task) =>
        client.task.get({ task }).then(
          () => undefined,
          (error: unknown) => {
            if (isGone(error)) found.set(task, null);
          },
        ),
      ),
    );
  }
  return found;
}

/**
 * The words this browser holds for a task in the Trash or one the space does not have now (a
 * backup restored over it, or a creation undone), of every kind, from any tab (unsent.ts). Each
 * stays, with Copy and Discard, until the person discards it; Discard removes the value shown and
 * nothing else, so a newer one typed in another tab stays. Where each task is comes from the
 * service, asked again whenever a task is removed or restored or a snapshot replaces what the page
 * knew: a task that is live again leaves at once, and its words are its card's.
 */
function UnsentWords({ hidden }: { readonly hidden: boolean }) {
  const t = useT();
  const say = useToast();
  const { api, live } = useContext(Session);
  const { tasks: known } = useLive();
  const space = live.spaceId ?? "";
  const words = useUnsent(space).filter((word) => TASK_ID.test(word.task));
  const [where, setWhere] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [round, setRound] = useState(0);
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        const moved = changes.filter((change) => affects(QUERY, change));
        const back = moved
          .filter((change) => (change.after as TaskRow | undefined)?.deleted_at === undefined)
          .map((change) => change.id);
        if (back.length > 0) {
          setWhere((now) => new Map([...now].filter(([task]) => !back.includes(task))));
        }
        if (reset || moved.length > 0) setRound((n) => n + 1);
      }),
    [live],
  );
  const asked = [...new Set(words.map((word) => word.task))]
    .filter((task) => !known.has(task))
    .sort()
    .join(" ");
  useEffect(() => {
    if (asked === "") return;
    let current = true;
    whereAre(api.client, asked.split(" ")).then(
      (found) => {
        if (current) setWhere(found);
      },
      (error: unknown) => {
        live.failed(error);
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, asked, round]);
  const shown = words.filter((word) => where.has(word.task) && !known.has(word.task));
  if (hidden || shown.length === 0) return null;
  const textOf = (word: (typeof shown)[number]): string =>
    word.kind === "draft"
      ? readable(word.text, readDraftFiles(space, word.task))
      : word.kind !== "edit"
        ? word.text
        : typeof word.shown === "string"
          ? word.shown
          : sayMsg(t, word.shown);
  return (
    <section className={styles.unsent} aria-label={t("trash.unsent")}>
      <h2 className={list.line}>{t("trash.unsent")}</h2>
      <ul>
        {shown.map((word) => (
          <li key={word.key} className={styles.word} data-part="unsent-words" data-kind={word.kind}>
            <span>
              {where.get(word.task) ??
                (word.kind === "edit" ? word.ref : undefined) ??
                t("trash.unsentNoTask")}
            </span>
            <span className={styles.kind}>{t("trash.unsentKind", { kind: word.kind })}</span>
            <span className={styles.text} dir="auto">
              {textOf(word)}
            </span>
            <button
              type="button"
              className={styles.act}
              onClick={() => {
                navigator.clipboard.writeText(textOf(word)).then(
                  () => {
                    say(t("row.copied"));
                  },
                  () => {
                    say(t("row.copyFailed"));
                  },
                );
              }}
            >
              {t("row.copy")}
            </button>
            <button
              type="button"
              className={styles.act}
              onClick={() => {
                letGo(space, word);
              }}
            >
              {t("edit.discard")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * How many tasks agents moved to the Trash that the Trash has not shown in this browser: the
 * sidebar's mark on the Trash. Read again whenever a task is removed or restored, a snapshot
 * replaces what the page knew, or a tab shows the Trash; none while it is open.
 */
export function useMovedByOthers(open: boolean): number {
  const { api, live } = useContext(Session);
  const space = live.spaceId;
  const [count, setCount] = useState(0);
  const [round, setRound] = useState(0);
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        if (reset || changes.some((change) => affects(QUERY, change))) setRound((n) => n + 1);
      }),
    [live],
  );
  useEffect(() => {
    if (space === undefined) return;
    return onKept(seenName(space), () => {
      setRound((n) => n + 1);
    });
  }, [space]);
  useEffect(() => {
    if (space === undefined || open) return;
    let current = true;
    movedByOthers((input) => api.client.task.trash(input), trashSeen(space)).then(
      (n) => {
        if (current) setCount(n);
      },
      (error: unknown) => {
        live.failed(error);
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, space, open, round]);
  return open ? 0 : count;
}
