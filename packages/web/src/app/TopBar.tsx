// The top bar: one field that searches or adds a task, a New task button that opens the new-task
// window, and Refresh (routine/Refresh.tsx).
//
// The field searches: typing in it opens the search route, which shows the results after a short
// quiet; Enter or the down arrow moves to the first result; Escape goes back to where the person
// was. `/` and Ctrl+K bring the focus here.
// The switch at the field's start turns it into the quick add, a mode a person chooses: type, Enter.
// It lasts until Escape, the field left empty, or its words handed to the new-task window; a load
// starts in search. Its draft is kept apart from the mode, and shows again at the next switch. The text's shortcuts (a date, p1 to p4, effort:<level>, #area/project, @person, *)
// show under the field as what they became, each with a cross that keeps its words as text, and the
// title they leave. In an area's view the task lands in that area unless the person turns that off.
// An archived area or project takes no new task here: `#` does not offer it, a `#name` of one says
// it is archived and leaves its words in the title (an area's name never falls through to a live
// project of that name), and an archived area's own view adds to no area. The switch takes the text
// along: a draft is copied into the search and stays, a search becomes the draft when there is none.
//
// The draft is kept per space for the tab (kept.ts), so it survives a switch to another space and
// back, and a reload; another tab keeps its own. A draft typed while an add was on its way stays. An add's text stays in
// the field until the feed confirms the add, so the field tracks it until then: the same text is
// not sent again while it is on its way, and when the space's session ends first (a switch of
// space stops its store, which then confirms nothing), an add the service took drops its text from
// the space's kept draft.
import { useNavigate, useParams, useRouter, useRouterState } from "@tanstack/react-router";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "react-aria-components";
import {
  captureGroups,
  HERE_KEY,
  groupSuggestions,
  groupTyped,
  parseCapture,
  type Chip,
} from "@ttasks/client/capture";
import { parseRule } from "@ttasks/contracts/schedule";
import { joinRest, splitPaste } from "../capture/paste.ts";
import { requestId } from "../api.ts";
import { Session } from "../context.ts";
import { placeOf, trail } from "@ttasks/client/store";
import { formatDay, LANDING } from "@ttasks/client/today";
import { useT, type Translate } from "../i18n/intl.tsx";
import { tabKept } from "../kept.ts";
import { TYPED_MAX } from "../unsent.ts";
import { readOnlyReason, readOnlyWhy } from "../edit/read-only.ts";
import { searchQueryOf } from "../route.ts";
import { Refresh } from "../routine/Refresh.tsx";
import { keepDraft, readDraft } from "../task/newDraft.ts";
import { NewTaskWindow } from "../task/NewTaskWindow.tsx";
import { windowShown } from "../window/address.ts";
import { useNewTaskWindow } from "../window/history.ts";
import { pathText } from "../task/PlacePath.tsx";
import { CopyIcon } from "../row/icons.tsx";
import { sayMsg } from "../row/say.ts";
import { scheduleWords } from "../row/schedule.ts";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import { actionOf, ariaKeys, isMac, keysOf } from "../keys/keymap.ts";
import { useKeyLabel } from "../keys/labels.ts";
import { onFieldRequest, wantResults } from "./field.ts";
import { useToast } from "./frame.ts";
import { useMachine } from "./machine.ts";
import { CrossIcon, PlusIcon, SearchIcon } from "./Icons.tsx";
import css from "./TopBar.module.css";
import { classes } from "./css.ts";

const styles = classes(css, [
  "bar",
  "button",
  "chip",
  "chips",
  "field",
  "hint",
  "input",
  "keep",
  "mode",
  "panel",
  "rest",
  "restLabel",
  "restText",
  "suggestion",
  "suggestions",
  "title",
]);

/** What a paste may keep for the new task's description: a description's own limit. */
const REST_MAX = 65_536;

/**
 * The field's draft of a space, with the shortcuts the person kept as text: without them a word
 * turned back into text would become a shortcut again after a switch of space or a reload.
 */
interface Draft {
  readonly text: string;
  readonly kept: ReadonlySet<string>;
  /**
   * The request ID of the add of this text that got no answer: the same add again, also after a
   * reload, carries it, so the service gives back the task it made instead of a second.
   */
  readonly request?: string;
  /** What a paste brought beyond the title: the new task's description. */
  readonly rest?: string;
}

const REQUEST_ID = /^[0-9a-f-]{36}$/u;

const draftName = (space: string) => `top.${space}`;

function readTop(space: string): Draft | undefined {
  return draftOf(tabKept.json(draftName(space)));
}

/** A kept draft, read by its shape. */
function draftOf(value: unknown): Draft | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { text, kept, request, rest } = value as {
    text?: unknown;
    kept?: unknown;
    request?: unknown;
    rest?: unknown;
  };
  const more = typeof rest === "string" && rest.length <= REST_MAX ? rest : "";
  if (typeof text !== "string" || (text === "" && more === "") || text.length > TYPED_MAX) {
    return undefined;
  }
  const keys = Array.isArray(kept)
    ? kept.filter((k): k is string => typeof k === "string" && k.length <= 100).slice(0, 50)
    : [];
  return {
    text,
    kept: new Set(keys),
    ...(typeof request === "string" && REQUEST_ID.test(request) ? { request } : {}),
    ...(more === "" ? {} : { rest: more }),
  };
}

/** Keeps the draft; the same text keeps the request ID of its unanswered add. */
function keepTop(space: string, draft: Draft | undefined): void {
  const before = readTop(space);
  const request = draft?.request ?? (before?.text === draft?.text ? before?.request : undefined);
  const value =
    draft === undefined || (draft.text === "" && (draft.rest ?? "") === "")
      ? undefined
      : JSON.stringify({
          text: draft.text,
          kept: [...draft.kept],
          ...(request === undefined ? {} : { request }),
          ...((draft.rest ?? "") === "" ? {} : { rest: draft.rest }),
        });
  if (tabKept.read(draftName(space)) !== value) tabKept.keep(draftName(space), value);
}

/** The request ID for an add of `text`: its unanswered one's, else a new one, kept with it. */
function requestFor(space: string, text: string, kept: ReadonlySet<string>, rest: string): string {
  const before = readTop(space);
  if (before?.text === text && before.request !== undefined) return before.request;
  const request = requestId();
  keepTop(space, { text, kept, request, rest });
  return request;
}

/** The add of `text` was refused: it did nothing, so the next one is a new request. */
function dropRequest(space: string, text: string): void {
  const before = readTop(space);
  if (before?.text !== text || before.request === undefined) return;
  tabKept.keep(
    draftName(space),
    JSON.stringify({
      text,
      kept: [...before.kept],
      ...(before.rest === undefined ? {} : { rest: before.rest }),
    }),
  );
}

/** How long the search waits for typing to pause before it reads. */
const QUIET_MS = 150;

/** Drops `text` from the space's kept draft, unless the draft has become something else. */
function forget(space: string, text: string): void {
  if (readTop(space)?.text === text) keepTop(space, undefined);
}

/** What a chip shows: the value its words became; `place` names a project by its ID. */
function chipLabel(
  t: Translate,
  chip: Chip,
  locale: string,
  place: (id: string) => string,
): string {
  switch (chip.kind) {
    case "due":
      return t("capture.due", {
        date: formatDay(chip.date, locale, { weekday: "short", day: "numeric", month: "short" }),
      });
    case "priority":
      return t("capture.priority", { level: chip.level });
    case "effort":
      return t("capture.effort", { effort: chip.effort });
    case "area":
      return place(chip.project?.id ?? chip.area.id);
    case "blocked":
      return t("capture.blocked", { who: chip.who });
    case "star":
      return t("capture.star");
    case "repeat": {
      const rule = parseRule(chip.rule);
      const list = (items: readonly string[]) =>
        new Intl.ListFormat(locale, { type: "conjunction" }).format(items);
      const words = rule === undefined ? chip.text : scheduleWords(rule, { t, list, locale });
      // The schedule's words begin a sentence of their own; here they go on one.
      return t("capture.repeat", {
        schedule: words.charAt(0).toLocaleLowerCase(locale) + words.slice(1),
      });
    }
  }
}

/**
 * `live`: the field adds and searches. `ended`: the tab's copy of its space is gone, so nothing
 * more is saved from it: the field keeps what was typed, to select or Copy, and sends nothing.
 */
export function TopBar({
  space,
  live,
  ended = false,
}: {
  readonly space: string;
  readonly live: boolean;
  readonly ended?: boolean;
}) {
  const t = useT();
  const say = useToast();
  const { api, live: feed } = useContext(Session);
  const state = useLive();
  const clock = useClock(false);
  const navigate = useNavigate();
  const router = useRouter();
  const location = useRouterState({ select: (s) => s.location });
  const params: { project?: string } = useParams({ strict: false });
  const { singleKeys } = useMachine();
  const mac = useMemo(isMac, []);
  const keyLabel = useKeyLabel();
  /** The key that searches, shown in the field: `/`, or Ctrl K while single keys are off. */
  const hint = keysOf("search", singleKeys)[0];
  const searching = location.pathname === `/s/${space}/search`;
  const routeQuery = searching ? searchQueryOf(location) : "";

  /** The person switched to the quick add. */
  const [quick, setQuick] = useState(false);
  const adds = quick && !searching;
  const [text, setText] = useState(() => readTop(space)?.text ?? "");
  /** What pastes brought beyond the title, for the new task's description. */
  const [rest, setRest] = useState(() => readTop(space)?.rest ?? "");
  const [query, setQuery] = useState(routeQuery);
  /** The keys of shortcuts the person kept as text, for as long as the draft lasts. */
  const [kept, setKept] = useState<ReadonlySet<string>>(() => readTop(space)?.kept ?? new Set());
  const [caret, setCaret] = useState(0);
  /** Focus is in the field or its panel: the panel shows. */
  const [within, setWithin] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const newTask = useRef<HTMLButtonElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  /** Where the caret goes after the next render (a suggestion was taken). */
  const placeCaret = useRef<number | undefined>(undefined);
  /** The query this bar last wrote into the route: the route changing to it is no news. */
  const written = useRef(routeQuery);
  /** The route the person was on before searching, to go back to. */
  const back = useRef<string | undefined>(undefined);
  const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The texts of adds on their way: sent, and not yet confirmed or refused. */
  const sending = useRef(new Set<string>());
  /** Of those, the ones the service took: they wait only for the feed. */
  const taken = useRef(new Set<string>());
  const mounted = useRef(false);
  const windows = useNewTaskWindow();
  const windowOpen = useRouterState({ select: (s) => windowShown(s.location) === "new" });
  const welcomed = useRouterState({ select: (s) => s.location.state.welcomed === true });

  // The first opening ends here: New task waits with the focus, and its window takes the first task.
  useEffect(() => {
    if (welcomed && live) newTask.current?.focus();
  }, [welcomed, live]);

  useEffect(() => {
    mounted.current = true;
    const took = taken.current;
    return () => {
      mounted.current = false;
      for (const text of took) forget(space, text);
    };
  }, [space]);

  useEffect(() => {
    keepTop(space, text === "" && rest === "" ? undefined : { text, kept, rest });
    if (text.trim() === "") setKept((known) => (known.size === 0 ? known : new Set()));
  }, [space, text, kept, rest]);

  // Back, Forward, a reload or a link changed the route's query: the field follows it. Leaving the
  // search route by any way ends the search.
  useEffect(() => {
    if (routeQuery === written.current) return;
    written.current = routeQuery;
    clearTimeout(pending.current);
    setQuery(routeQuery);
  }, [routeQuery]);
  useEffect(() => {
    if (!searching) {
      clearTimeout(pending.current);
      wantResults(undefined);
      written.current = "";
      back.current = undefined;
      setQuery("");
    }
  }, [searching]);
  useEffect(
    () => () => {
      clearTimeout(pending.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const at = placeCaret.current;
    if (at === undefined) return;
    placeCaret.current = undefined;
    field.current?.setSelectionRange(at, at);
    setCaret(at);
  });

  /**
   * Writes the search into the tab's history entry (route.ts), replacing it: typing is not a
   * history of its own.
   */
  const writeQuery = (q: string) => {
    clearTimeout(pending.current);
    if (written.current === q) return;
    written.current = q;
    void navigate({
      to: "/s/$space/search",
      params: { space },
      search: ({ task }) => (task === undefined ? {} : { task }),
      state: q === "" ? {} : { q },
      replace: true,
    });
  };

  /** Opens the search route with `initial`; once there, typing only writes the query. */
  const startSearch = (initial: string) => {
    // Set until the route is left: typing on before the route arrives opens it once.
    if (!searching) back.current = location.href;
    setQuick(false);
    written.current = initial;
    setQuery(initial);
    void navigate({
      to: "/s/$space/search",
      params: { space },
      state: initial === "" ? {} : { q: initial },
    });
    field.current?.focus();
  };

  /** Back to where the person was before searching; `draft` goes to the quick add. */
  const endSearch = (draft?: string) => {
    clearTimeout(pending.current);
    wantResults(undefined);
    if (draft !== undefined) {
      setQuick(true);
      if (draft.trim() !== "") setText((current) => (current.trim() === "" ? draft : current));
    }
    const to = back.current;
    back.current = undefined;
    if (to !== undefined && !to.startsWith(`/s/${space}/search`)) router.history.push(to);
    else void navigate({ to: "/s/$space/$view", params: { space, view: LANDING } });
    field.current?.focus();
  };

  /** The switch at the field's start: the text goes along, and the draft stays for the way back. */
  const toggle = () => {
    if (searching) endSearch(query);
    else if (!adds) setQuick(true);
    else if (text.trim() === "") setQuick(false);
    else startSearch(text);
    field.current?.focus();
  };

  // New work goes to live groups only: an archived one is neither suggested nor taken, and its name
  // is said to be archived rather than read as another group's.
  const { areas, projects, archived } = useMemo(() => captureGroups(state.nodes), [state.nodes]);
  // Only a project's routes have one. A capture there goes into that project, at any depth.
  const [hereTop, hereBelow] = placeOf(state.nodes, params.project);
  const hereArea = hereTop?.id;
  const hereProject = hereBelow?.id;
  const efforts = useMemo(() => state.scales.efforts.map((level) => level.key), [state.scales]);
  const reading = useMemo(() => {
    const here =
      hereArea === undefined
        ? undefined
        : { area: hereArea, ...(hereProject === undefined ? {} : { project: hereProject }) };
    return { today: clock.today, areas, projects, archived, here, efforts, kept };
  }, [clock.today, areas, projects, archived, hereArea, hereProject, efforts, kept]);
  const capture = useMemo(() => parseCapture(text, reading), [text, reading]);
  // Where a task from this view goes, as the quick add reads it: none on an archived group's page.
  const view = parseCapture("", { ...reading, kept: new Set() }).chips[0];
  const viewPlace = view?.kind === "area" ? (view.project ?? view.area).id : undefined;
  // On a group's page a capture usually lands in that group: one that goes to the Inbox instead (an
  // archived group, the page's chip taken off) says so.
  const toInbox =
    params.project !== undefined &&
    capture.archived === undefined &&
    !capture.chips.some((chip) => chip.kind === "area" || chip.kind === "blocked");
  // What the text's shortcuts became, an archived group a `#name` named instead, or the Inbox.
  const read = capture.chips.length > 0 || capture.archived !== undefined || toInbox;
  // The project the screen shows goes by its name alone; any other by its path from the top.
  const place = (id: string) => {
    const titles = trail(state.nodes, id).map((node) => node.title);
    return id === params.project ? (titles.at(-1) ?? "") : pathText(titles, 0, t);
  };
  const typed = adds ? groupTyped(text, caret) : undefined;
  const suggestions = typed === undefined ? [] : groupSuggestions(typed.typed, areas, projects, 5);
  // The suggestion Enter takes: marked only when taking it makes it the task's project, so not when
  // the `#word` already names one as it stands, nor when another `#word` already chose one (the
  // first chosen is the project, and a second would stay in the title). Tab takes the first always.
  const marked = capture.chips.some((chip) => chip.kind === "area" && chip.fromView !== true)
    ? undefined
    : suggestions[0];

  const take = (insert: string) => {
    if (typed === undefined) return;
    const rest = text.slice(typed.start + typed.typed.length).replace(/^\s*/u, "");
    const next = `${text.slice(0, typed.start)}${insert} ${rest}`;
    placeCaret.current = typed.start + insert.length + 1;
    setText(next);
    field.current?.focus();
  };

  /**
   * The words the window takes, unless it holds words of its own. It reads their shortcuts as the
   * quick add did: the ones kept as text stay text, and the view's project goes along unless it was
   * taken off.
   */
  const carry = (words: string, more: string, keptAs: ReadonlySet<string>): boolean => {
    if (readDraft(space) !== undefined || words.trim() === "") return false;
    keepDraft(
      space,
      {
        title: words,
        brief: "",
        description: more,
        place: keptAs.has(HERE_KEY) ? undefined : viewPlace,
        ...(keptAs.size === 0 ? {} : { kept: [...keptAs] }),
      },
      undefined,
    );
    return true;
  };

  /**
   * The new-task window, with the quick add's words unless they are on their way as an add. Words
   * handed over end the quick add, however they went.
   */
  const openWindow = () => {
    if (adds && !sending.current.has(text) && carry(text, rest, kept)) {
      setText("");
      setRest("");
      setQuick(false);
    }
    windows.open();
  };

  const request = useRef({ searching, openWindow, carry, windows, endSearch });
  request.current = { searching, openWindow, carry, windows, endSearch };
  useEffect(
    () =>
      onFieldRequest((asked) => {
        const now = request.current;
        if (asked.kind === "search") {
          if (!now.searching) setQuick(false);
          field.current?.focus();
        } else if (asked.kind === "new") {
          now.openWindow();
        } else if (now.carry(asked.text, "", new Set())) {
          now.windows.open();
        } else {
          // The window holds a draft of its own, which stays: the words go to the quick add.
          now.endSearch(asked.text);
        }
      }),
    [],
  );

  const add = () => {
    const submitted = text;
    if (submitted.trim() === "") {
      field.current?.focus();
      return;
    }
    const title = capture.draft;
    // Shortcuts alone: the panel says a title is missing.
    if (title === undefined) return;
    const description = rest;
    const draft = description === "" ? title : { ...title, description };
    if (!live || sending.current.has(submitted)) return;
    sending.current.add(submitted);
    const area = capture.chips.find((chip) => chip.kind === "area");
    const where =
      draft.repeat !== undefined
        ? t("nav.routines")
        : area === undefined
          ? draft.status === "blocked"
            ? t("nav.blocked")
            : t("capture.inbox")
          : chipLabel(t, area, clock.locale, place);
    // Through the live store: no optimistic row, and the text goes when the feed confirms the
    // add, so the new row is on screen when it does. Only the text that was added goes: whatever
    // the person typed meanwhile stays, here and in the space's kept draft.
    const sent = feed.write(
      (request_id) => api.client.task.add({ tasks: [draft], request_id }),
      undefined,
      requestFor(space, submitted, kept, description),
    );
    void sent.settled.then((settled) => {
      sending.current.delete(submitted);
      taken.current.delete(submitted);
      if (settled !== "confirmed") return;
      forget(space, submitted);
      if (mounted.current) say(t("top.added", { where }));
      setText((current) => (current === submitted ? "" : current));
      setRest((current) => (current === description ? "" : current));
    });
    sent.answer.then(
      () => {
        if (!sending.current.has(submitted)) return;
        if (mounted.current) taken.current.add(submitted);
        else forget(space, submitted);
      },
      (error: unknown) => {
        sending.current.delete(submitted);
        // A refusal the service sent did nothing: the same text again is a new add.
        const code = error instanceof Error ? (error as { code?: unknown }).code : undefined;
        if (typeof code === "string" && code !== "internal") dropRequest(space, submitted);
        if (feed.failed(error)) return;
        // The words stay in the field: a space that takes no change says why, without "Try again".
        const readOnly = readOnlyReason(error);
        say(
          readOnly === undefined
            ? t("top.addFailed")
            : t("top.addReadOnly", { why: sayMsg(t, readOnlyWhy(readOnly)) }),
        );
      },
    );
  };

  const value = adds ? text : query;
  const label = adds ? t("top.newTask") : t("top.search");
  const showPanel =
    within &&
    !ended &&
    adds &&
    (rest !== "" || (text.trim() !== "" && (read || suggestions.length > 0)));

  return (
    <div className={styles.bar}>
      <div
        ref={wrapper}
        className={styles.field}
        data-mode={adds ? "add" : "search"}
        onFocus={() => {
          setWithin(true);
        }}
        onBlur={(event) => {
          if (wrapper.current?.contains(event.relatedTarget)) return;
          setWithin(false);
          if (text === "" && rest === "") setQuick(false);
        }}
      >
        <Button
          className={styles.mode}
          aria-label={adds ? t("top.toSearch") : t("top.toAdd")}
          data-tip={adds ? t("top.toSearch") : t("top.toAdd")}
          isDisabled={!live}
          onPress={toggle}
        >
          {adds ? <PlusIcon /> : <SearchIcon />}
        </Button>
        <input
          ref={field}
          className={styles.input}
          type="text"
          value={value}
          maxLength={TYPED_MAX}
          placeholder={label}
          aria-label={label}
          aria-keyshortcuts={adds ? undefined : ariaKeys(keysOf("search", singleKeys), mac)}
          aria-describedby={showPanel ? "top-capture" : undefined}
          autoComplete="off"
          spellCheck={adds}
          disabled={!live && !ended}
          readOnly={ended}
          onChange={(event) => {
            const next = event.target.value;
            setCaret(event.target.selectionStart ?? next.length);
            if (adds) {
              setText(next);
              return;
            }
            if (!searching && back.current === undefined) {
              startSearch(next);
              return;
            }
            setQuery(next);
            wantResults(undefined);
            clearTimeout(pending.current);
            pending.current = setTimeout(() => {
              writeQuery(next.trim() === "" ? "" : next);
            }, QUIET_MS);
          }}
          onSelect={(event) => {
            setCaret(event.currentTarget.selectionStart ?? 0);
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text/plain");
            const input = event.currentTarget;
            const start = input.selectionStart ?? input.value.length;
            const end = input.selectionEnd ?? start;
            if (!adds) {
              // A search takes what fits and drops the rest: say so, the clipboard still has it.
              if (input.value.length - (end - start) + pasted.length > TYPED_MAX) {
                say(t("top.pasteCut", { count: TYPED_MAX }));
              }
              return;
            }
            // More than a title: its first line is the title, and the rest is kept for the task's
            // description, where a person looks for it, and said so under the field.
            const split = splitPaste(input.value, start, end, pasted, TYPED_MAX);
            if (split === undefined) return;
            event.preventDefault();
            placeCaret.current = split.caret;
            setText(split.text);
            if (split.rest !== "") setRest((kept) => joinRest(kept, split.rest).slice(0, REST_MAX));
          }}
          onKeyDown={(event) => {
            const action = actionOf(event.nativeEvent, "field", singleKeys);
            const close = actionOf(event.nativeEvent, "page", singleKeys) === "close";
            if (!adds) {
              if (!searching) return;
              if (close) {
                event.preventDefault();
                endSearch();
              } else if (action === "add" || action === "results") {
                event.preventDefault();
                const q = query.trim();
                writeQuery(q === "" ? "" : query);
                // The results take focus once this search's rows are on screen.
                wantResults(q === "" ? undefined : q);
              }
              return;
            }
            const taken =
              action === "suggestion" ? suggestions[0] : action === "add" ? marked : undefined;
            if (close) {
              // The draft stays for the next switch to the quick add.
              event.preventDefault();
              setQuick(false);
            } else if (taken !== undefined) {
              event.preventDefault();
              take(taken.insert);
            } else if (action === "add") {
              event.preventDefault();
              add();
            } else if (action === "add-in-window") {
              event.preventDefault();
              openWindow();
            }
          }}
        />
        {adds || searching || hint === undefined ? null : (
          <kbd className={styles.hint} aria-hidden="true">
            {keyLabel(hint)}
          </kbd>
        )}
        {showPanel ? (
          <div className={styles.panel} id="top-capture" data-surface="">
            {suggestions.length === 0 ? null : (
              <div className={styles.suggestions} role="group" aria-label={t("place.suggestions")}>
                {suggestions.map((s) => (
                  <button
                    key={s.insert}
                    type="button"
                    className={styles.suggestion}
                    data-marked={s === marked || undefined}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => {
                      take(s.insert);
                    }}
                  >
                    <span dir="auto">{s.insert}</span>
                  </button>
                ))}
              </div>
            )}
            {!read ? null : (
              <ul className={styles.chips}>
                {capture.chips.map((chip) => {
                  const shown = chipLabel(t, chip, clock.locale, place);
                  return (
                    <li key={chip.key} className={styles.chip} data-kind={chip.kind}>
                      <span dir="auto">{shown}</span>
                      <button
                        type="button"
                        className={styles.keep}
                        aria-label={
                          chip.key === HERE_KEY
                            ? t("top.keepView", { where: shown })
                            : t("top.keepText", { text: chip.text })
                        }
                        data-tip={
                          chip.key === HERE_KEY
                            ? t("top.keepView", { where: shown })
                            : t("top.keepText", { text: chip.text })
                        }
                        onMouseDown={(event) => {
                          event.preventDefault();
                        }}
                        onClick={() => {
                          setKept((known) => new Set([...known, chip.key]));
                          field.current?.focus();
                        }}
                      >
                        <CrossIcon />
                      </button>
                    </li>
                  );
                })}
                {toInbox ? (
                  <li className={styles.chip} data-kind="inbox">
                    <span>{t("capture.inbox")}</span>
                  </li>
                ) : null}
                {capture.archived === undefined ? null : (
                  <li className={styles.chip} data-kind="archived">
                    <span dir="auto">{t("capture.archived", { name: capture.archived })}</span>
                  </li>
                )}
              </ul>
            )}
            {rest === "" ? null : (
              <p className={styles.rest} data-part="top-rest">
                <span className={styles.restLabel}>{t("top.rest")}</span>
                <span className={styles.restText} dir="auto">
                  {rest}
                </span>
                <button
                  type="button"
                  className={styles.keep}
                  aria-label={t("top.restLeave")}
                  data-tip={t("top.restLeave")}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    setRest("");
                    field.current?.focus();
                  }}
                >
                  <CrossIcon />
                </button>
              </p>
            )}
            {!read && rest === "" ? null : (
              <p className={styles.title}>
                {capture.draft === undefined ? (
                  t("top.needsTitle")
                ) : (
                  <span dir="auto">{t("top.title", { title: capture.title })}</span>
                )}
              </p>
            )}
          </div>
        ) : null}
      </div>
      {ended && adds && text.trim() !== "" ? (
        <Button
          className={styles.button}
          data-part="top-copy"
          aria-label={t("top.copy")}
          data-tip={t("top.copy")}
          onPress={() => {
            navigator.clipboard.writeText(text).then(
              () => {
                say(t("row.copied"));
              },
              () => {
                say(t("row.copyFailed"));
              },
            );
          }}
        >
          <CopyIcon />
        </Button>
      ) : (
        <Button
          ref={newTask}
          className={styles.button}
          data-part="top-new"
          data-primary={live || undefined}
          aria-label={t("top.newTask")}
          isDisabled={!live}
          onPress={openWindow}
        >
          <PlusIcon />
        </Button>
      )}
      {ended ? null : <Refresh live={live} />}
      {windowOpen && live ? <NewTaskWindow space={space} place={viewPlace} /> : null}
    </div>
  );
}
