// The search results (search.ts has the pure parts): what the top field's search finds, in the one
// list, so every row expands, edits and checks off as in any view. Above it the projects whose
// name, brief or notes hold the words, each opening the project or its Notes, and the routines the
// search matches, each opening its card on the Routines page; after it the pages and the sources
// the same words find, each with what holds it, to open. The results are frozen: a
// change that could alter what matches shows "Results changed" with Refresh instead of moving
// rows, and an expired cursor starts the search again by itself.
import { useTaskRead } from "../task/Tasks.tsx";
import { ProjectLink } from "../app/project-link.tsx";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { OutputOf } from "@ttasks/contracts";
import { askField, isWanted, onWantResults, wantResults } from "../app/field.ts";
import { classes } from "../app/css.ts";
import { useTitle } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useEditState } from "../edit/useEdits.ts";
import { useT } from "../i18n/intl.tsx";
import { pageDay, useClock } from "../row/useClock.ts";
import { FoundSources } from "../library/Known.tsx";
import { FoundPageList, noteFollowed, useFocusReturn, type FoundPage } from "../library/parts.tsx";
import libraryCss from "../library/Library.module.css";
import listCss from "../list/List.module.css";
import { RoutineItem } from "../routine/Routine.tsx";
import routineCss from "../routine/Routine.module.css";
import { useLive, usePagedQuery } from "../store/hooks.ts";
import type { NodeRow, RoutineRow, TaskRow } from "@ttasks/client/store";
import {
  isExpired,
  pageWords,
  rowOfFound,
  searchFields,
  searchGroups,
  searchSource,
  sortsByEffort,
  type Found,
  type SearchRow,
  withWord,
  wordsOf,
} from "./search.ts";
import css from "./Search.module.css";
import { TaskList, type GroupsOf } from "./TaskList.tsx";

const styles = classes(css, [
  "line",
  "status",
  "action",
  "foot",
  "offer",
  "pages",
  "rest",
  "nothing",
  "close",
]);
const list = classes(listCss, ["label", "name"]);
const routineStyles = classes(routineCss, ["aligned"]);
const rowStyles = classes(libraryCss, ["rows", "row", "title", "brief", "meta"]);

/** The most pages a search shows: the best of them, those that hold every word first. */
const PAGES = 20;

type FoundSource = NonNullable<OutputOf<"task.search">["sources"]>[number];
type FoundRoutine = NonNullable<OutputOf<"task.search">["routines"]>[number];
type FoundProject = NonNullable<OutputOf<"task.search">["projects"]>[number];
type CloseWords = NonNullable<OutputOf<"task.search">["close"]>[number];
type Total = OutputOf<"task.search">["total"];

/** A search's count as the status line says it: exact, or the most a search keeps and more. */
const countOf = (total: Total | undefined) =>
  typeof total === "string"
    ? { n: Number.parseInt(total, 10), plus: "yes" }
    : { n: total ?? 0, plus: "no" };

interface FoundLibrary {
  /** Undefined until answered. */
  readonly pages: readonly FoundPage[] | undefined;
  /** The entries that hold the words beyond the limit, not listed. */
  readonly pagesMore: number;
  readonly sources: readonly FoundSource[];
  /** The sources that match and are not listed. */
  readonly sourcesMore: number;
  /** The request failed: its pages are not known, and `again` asks once more. */
  readonly failed: boolean;
  readonly again: () => void;
}

const NO_SOURCES = { rows: [], more: 0 } as const;
const NO_ROWS = [] as const;

/**
 * The pages that hold every word of `q`, as the library's search finds them, and the sources whose
 * title does, read once; none for a query with filters.
 */
function useFoundLibrary(q: string): FoundLibrary {
  const { api } = useContext(Session);
  const words = pageWords(q);
  const [pages, setPages] = useState<readonly FoundPage[] | undefined>(
    words === "" ? [] : undefined,
  );
  const [pagesMore, setPagesMore] = useState(0);
  const [sources, setSources] = useState<{
    readonly rows: readonly FoundSource[];
    readonly more: number;
  }>(NO_SOURCES);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const again = useCallback(() => {
    setRound((n) => n + 1);
  }, []);
  useEffect(() => {
    if (words === "") return;
    let current = true;
    api.client.task.search({ q: words, scope: "library", limit: PAGES }).then(
      (found) => {
        if (!current) return;
        setFailed(false);
        // Rows that hold only some of the words are left to the search of tasks.
        const rows = found.some_words === true ? [] : found.rows;
        setPages(
          rows.filter((row): row is Extract<SearchRow, { kind: "page" }> => row.kind === "page"),
        );
        setPagesMore(
          rows.length === 0 || typeof found.total !== "number" ? 0 : found.total - rows.length,
        );
        setSources({ rows: found.sources ?? [], more: found.sources_more ?? 0 });
      },
      () => {
        if (!current) return;
        setFailed(true);
        setPages([]);
        setPagesMore(0);
        setSources(NO_SOURCES);
      },
    );
    return () => {
      current = false;
    };
  }, [api, words, round]);
  return { pages, pagesMore, sources: sources.rows, sourcesMore: sources.more, failed, again };
}

export interface SearchPageProps {
  /** The search as the URL holds it. */
  readonly q: string;
}

/** A project as search finds it: its name, and its brief under it. */
function FoundProject({ node }: { readonly node: NodeRow }) {
  return (
    <>
      <span className={rowStyles.title} dir="auto">
        {node.title}
      </span>
      {node.brief === undefined || node.brief === "" ? null : (
        <span className={rowStyles.brief} dir="auto">
          {node.brief}
        </span>
      )}
    </>
  );
}

export function SearchPage({ q }: SearchPageProps) {
  const t = useT();
  useTitle(t("nav.search"));
  const query = q.trim();
  const title = wordsOf(query);
  if (query === "") return <p className={styles.line}>{t("search.hint")}</p>;
  return (
    <>
      {/* First, so that nothing the search answers later moves it from under the pointer. */}
      {title === "" ? null : (
        <p className={styles.offer}>
          <button
            type="button"
            className={styles.action}
            onClick={() => {
              askField({ kind: "add", text: title });
            }}
          >
            <span dir="auto">{t("search.addInstead", { text: title })}</span>
          </button>
        </p>
      )}
      <Results key={query} q={query} />
    </>
  );
}

/** `q`: the search trimmed, also what Enter in the field asks focus for. */
type ResultsProps = SearchPageProps;

/**
 * The first result as drawn: a project's, a routine's title, a task's (the one in the list's tab order), a
 * page's or a source's.
 */
function firstResult(): HTMLElement | null {
  return (
    document
      .getElementById("main")
      ?.querySelector<HTMLElement>(
        '[data-part="found-projects"] a, [data-part="found-routines"] [data-part="routine-open"], li[data-current="true"] [data-part="title"], [data-part="found-pages"] [data-part="page-row"], [data-part="found-sources"] a',
      ) ?? null
  );
}

/** How many frames the results wait for their first row to be drawn before giving up focus. */
const FOCUS_FRAMES = 10;

/** A word the search found nothing for, and the words the space holds close to it, each a press. */
function CloseLine({ q, close }: { readonly q: string; readonly close: CloseWords }) {
  const t = useT();
  const navigate = useNavigate();
  const space = useLive().space?.id ?? "";
  return (
    <span className={styles.close} data-part="close-words">
      <span dir="auto">{t("search.close", { written: close.written })}</span>
      {close.words.map((word) => (
        <button
          key={word}
          type="button"
          className={styles.action}
          onClick={() => {
            const next = withWord(q, close.written, word);
            wantResults(next);
            void navigate({
              to: "/s/$space/search",
              params: { space },
              search: ({ task }) => (task === undefined ? {} : { task }),
              state: { q: next },
              replace: true,
            });
          }}
        >
          <span dir="auto">{word}</span>
        </button>
      ))}
    </span>
  );
}

function Results({ q }: ResultsProps) {
  const t = useT();
  const { api, live } = useContext(Session);
  const state = useLive();
  // Read once per mount: a new search is a new key.
  const [def] = useState(() => ({ kind: "search" as const, fields: searchFields(q) }));
  // The projects and routines come with the open tasks' first page, each time it is read.
  const [foundRoutines, setFoundRoutines] = useState<readonly FoundRoutine[]>([]);
  const [foundProjects, setFoundProjects] = useState<readonly FoundProject[]>([]);
  const [close, setClose] = useState<readonly CloseWords[]>([]);
  // How many tasks each search matches, from its first page, each time that is read.
  const [openTotal, setOpenTotal] = useState<Total>();
  const [doneTotal, setDoneTotal] = useState<Total>();
  // Typing on replaces these results: a read they still wait to send is not sent.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  const [sources] = useState(() => {
    // The service answers a space's reads one after another, so the completed tasks' first page
    // leaves once the open tasks' has answered: To do, drawn first, does not wait for both.
    let openRead: Promise<unknown> = Promise.resolve();
    // A search counts `today` in the page's zone, as the views do; its next pages keep that zone.
    const search = async (input: Parameters<typeof api.client.task.search>[0]) => {
      if (input.scope === "finished") {
        await openRead.catch(() => undefined);
        if (left.current) throw new Error("The search was left.");
      }
      const asked = api.client.task.search(
        input.cursor === undefined ? { ...input, time_zone: pageDay().timeZone } : input,
      );
      if (input.scope === "active") openRead = asked;
      const answer = await asked;
      if (input.scope === "finished") setDoneTotal(answer.total);
      if (input.scope === "active") {
        setOpenTotal(answer.total);
        setFoundRoutines(answer.routines ?? []);
        setFoundProjects(answer.projects ?? []);
        setClose(answer.close ?? []);
      }
      return answer;
    };
    const rowOf = (row: SearchRow, found: Found, read: number) => {
      return rowOfFound(row, found, live.getState().nodes, read);
    };
    return {
      open: searchSource({ search, q, found: "open", rowOf }),
      finished: searchSource({ search, q, found: "finished", rowOf }),
    };
  });
  const options = useMemo(() => ({ expired: isExpired }), []);
  const open = usePagedQuery(def, sources.open, options);
  const done = usePagedQuery(def, sources.finished, options);
  const found = useFoundLibrary(q);
  const { pages } = found;
  // The sections arrive from the top down, so nothing lands above what is drawn: the projects,
  // routines and open tasks once the open tasks answered, the completed tasks once they did too,
  // then the pages and sources. A part that failed counts as answered. The completed tasks follow
  // the last open one: while To do has more, "Show more" reads on there.
  const [reached, setReached] = useState(0);
  const settled = (phase: string) => phase === "ready" || phase === "failed";
  const next = !settled(open.state.phase)
    ? 0
    : !settled(done.state.phase)
      ? 1
      : pages === undefined
        ? 2
        : 3;
  if (next > reached) setReached(next);
  const doneRows = reached >= 2 && !open.state.more ? done.state.rows : NO_ROWS;
  const reading = open.state.more ? open : done;
  // Drawn as the live store holds them, which keeps them current; one gone since is left out.
  const routines = useMemo(() => {
    const byRef = new Map([...state.routines.values()].map((r) => [r.ref, r]));
    return foundRoutines.flatMap((r) => byRef.get(r.ref) ?? []);
  }, [foundRoutines, state.routines]);
  const projects = useMemo(
    () =>
      foundProjects.flatMap((p) => {
        const node = state.nodes.get(p.id);
        return node?.kind === "project" ? [{ node, notes: p.notes === true }] : [];
      }),
    [foundProjects, state.nodes],
  );
  const clock = useClock(false);
  const projectsRoot = useRef<HTMLElement>(null);
  useFocusReturn(projectsRoot, projects.length > 0);
  // Back from a routine, a page or a Library opened here: focus goes to its row again.
  const routinesRoot = useRef<HTMLElement>(null);
  useFocusReturn(routinesRoot, routines.length > 0);
  const libraryRoot = useRef<HTMLDivElement>(null);
  useFocusReturn(libraryRoot, reached >= 3 && (pages?.length ?? 0) + found.sources.length > 0);

  const failed = [open.state, done.state].find((s) => s.phase === "failed");

  // The rows the list may hold: agents' changes to them are announced, a check-off by someone
  // else holds, and nothing else of the space's joins.
  const shown = useRef(new Set<string>());
  shown.current = new Set([...open.state.rows, ...done.state.rows].map((row) => row.id));
  const filter = useCallback((row: TaskRow) => shown.current.has(row.id), []);
  // A task this tab checked off or moved to the Trash shows as that leaves it, not as found.
  const { finishing } = useEditState();
  const rows = useMemo(
    () => (finishing.size === 0 ? state.tasks : new Map([...state.tasks, ...finishing])),
    [state.tasks, finishing],
  );
  const groups = useCallback<GroupsOf>(
    () => searchGroups(open.state.rows, doneRows, rows, sortsByEffort(q)),
    [open.state.rows, doneRows, rows, q],
  );

  // A task read again is shown as the read found it, where the search found it, also once its card
  // closes.
  const onRead = useCallback(
    (row: TaskRow) => {
      open.query.take(row);
      done.query.take(row);
    },
    [open.query, done.query],
  );
  useTaskRead(onRead);

  // What a search finds can depend on the day (due:today, a star, created:-7d, the ranking's
  // stars): on the page's next day it is read again, where the reader is. The answer shown is the
  // new day's only once a read of it succeeded: one that failed is read again when the feed is
  // back, as the service answers again.
  const { today, timeZone } = clock;
  const day = `${today} ${timeZone}`;
  const answered = useRef(day);
  const asked = useRef(day);
  const ready = open.state.phase === "ready" && done.state.phase === "ready" && pages !== undefined;
  useEffect(() => {
    if (ready) answered.current = asked.current;
  }, [ready, open.state, done.state]);
  useEffect(() => {
    const catchUp = () => {
      if (answered.current === day) return;
      const reading = [open.query, done.query].some((q) => q.getState().phase === "loading");
      if (asked.current === day && reading) return;
      asked.current = day;
      void open.query.refresh();
      void done.query.refresh();
    };
    catchUp();
    return live.onBack(catchUp);
  }, [day, live, open.query, done.query]);

  const changed = open.state.changed || done.state.changed;
  const refresh = () => {
    void open.query.refresh();
    void done.query.refresh();
    found.again();
  };
  const invalid =
    failed !== undefined &&
    (failed.error as { code?: unknown } | undefined)?.code === "invalid_input"
      ? (failed.error as { message?: unknown; hint?: unknown })
      : undefined;

  const openIds = new Set(open.state.rows.map((row) => row.id));
  const doneCount = done.state.rows.filter((row) => !openIds.has(row.id)).length;
  const nothing =
    projects.length +
      routines.length +
      open.state.rows.length +
      doneCount +
      (pages?.length ?? 0) +
      found.sources.length ===
    0;

  // Enter in the field asked for this search's first result: focus it once it is drawn.
  const [asks, setAsks] = useState(0);
  useEffect(
    () =>
      onWantResults(() => {
        setAsks((n) => n + 1);
      }),
    [],
  );
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    let frames = 0;
    const attempt = () => {
      if (!isWanted(q)) return;
      const title = firstResult();
      if (title !== null) {
        wantResults(undefined);
        title.focus();
      } else if (nothing || frames >= FOCUS_FRAMES) {
        wantResults(undefined);
      } else {
        frames += 1;
        frame = requestAnimationFrame(attempt);
      }
    };
    attempt();
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [ready, nothing, q, asks]);

  return (
    <>
      {/* One line that is always there, so "Results changed" never moves the rows under it. */}
      <p className={styles.status} role="status">
        {changed ? (
          <>
            {t("search.changed")}
            <button type="button" className={styles.action} onClick={refresh}>
              {t("search.refresh")}
            </button>
          </>
        ) : ready && !nothing ? (
          t("search.count", {
            open: countOf(openTotal).n,
            openPlus: countOf(openTotal).plus,
            done: countOf(doneTotal).n,
            donePlus: countOf(doneTotal).plus,
            pages: pages.length,
            pagesMore: found.pagesMore,
            pagesAll: pages.length + found.pagesMore,
            routines: routines.length,
            projects: projects.length,
            sources: found.sources.length,
            sourcesMore: found.sourcesMore,
            sourcesAll: found.sources.length + found.sourcesMore,
          })
        ) : null}
      </p>
      {failed !== undefined || found.failed ? (
        <p className={styles.line} role="status">
          {invalid === undefined ? (
            <>
              {t("search.failed")}
              <button type="button" className={styles.action} onClick={refresh}>
                {t("edit.tryAgain")}
              </button>
            </>
          ) : (
            t("search.invalid", {
              message: [invalid.message, invalid.hint]
                .filter((s) => typeof s === "string")
                .join(" "),
            })
          )}
        </p>
      ) : null}
      {projects.length === 0 ? null : (
        <section ref={projectsRoot} className={styles.pages} data-part="found-projects">
          <h2 className={list.label}>
            <span className={list.name}>{t("search.projects")}</span>
          </h2>
          <ul className={rowStyles.rows} aria-label={t("search.projects")}>
            {projects.map(({ node, notes }) => (
              <li key={node.id}>
                {notes ? (
                  <Link
                    to="/s/$space/project/$project/notes"
                    params={{ space: state.space?.id ?? "", project: node.id }}
                    className={rowStyles.row}
                    data-ref={node.id}
                    onClick={(event) => {
                      noteFollowed(event.currentTarget);
                    }}
                  >
                    <FoundProject node={node} />
                    <span className={rowStyles.meta}>{t("search.inNotes")}</span>
                  </Link>
                ) : (
                  <ProjectLink node={node} className={rowStyles.row}>
                    <FoundProject node={node} />
                  </ProjectLink>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {routines.length === 0 ? null : (
        <section ref={routinesRoot} data-part="found-routines">
          <h2 className={list.label}>
            <span className={list.name}>{t("today.routines")}</span>
          </h2>
          {/* The round box where a task's check box is. */}
          <div className={routineStyles.aligned}>
            {routines.map((routine: RoutineRow) => (
              <RoutineItem
                key={routine.id}
                routine={routine}
                clock={clock}
                instances={state.instances}
              />
            ))}
          </div>
        </section>
      )}
      {failed !== undefined && nothing ? null : (
        <TaskList
          key="search"
          view="today"
          grouping="flat"
          filter={filter}
          groups={groups}
          empty={
            !ready || !nothing || found.failed ? undefined : close.length === 0 ? (
              t("search.none")
            ) : (
              <span className={styles.nothing}>
                {t("search.none")}
                {close.map((c) => (
                  <CloseLine key={c.written} q={q} close={c} />
                ))}
              </span>
            )
          }
        />
      )}
      {reached >= 2 && reading.state.more && reading.state.phase !== "failed" ? (
        <p className={styles.foot}>
          <button
            type="button"
            className={styles.action}
            aria-disabled={reading.state.phase === "loading" || undefined}
            onClick={() => {
              void reading.query.more();
            }}
          >
            {t("search.more", { found: reading === open ? "open" : "finished" })}
          </button>
        </p>
      ) : null}
      <div ref={libraryRoot}>
        {reached < 3 || pages === undefined || pages.length === 0 ? null : (
          <section className={styles.pages} data-part="found-pages">
            <h2 className={list.label}>
              <span className={list.name}>{t("library.pages")}</span>
            </h2>
            <FoundPageList pages={pages} from={t("nav.search")} label={t("library.pages")} />
            {found.pagesMore === 0 ? null : (
              <p className={styles.rest}>{t("search.narrow", { count: found.pagesMore })}</p>
            )}
          </section>
        )}
        {reached < 3 || found.sources.length === 0 ? null : (
          <section className={styles.pages} data-part="found-sources">
            <h2 className={list.label}>
              <span className={list.name}>{t("known.sources")}</span>
            </h2>
            <FoundSources sources={found.sources} label={t("known.sources")} />
            {found.sourcesMore === 0 ? null : (
              <p className={styles.rest}>{t("search.narrow", { count: found.sourcesMore })}</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
