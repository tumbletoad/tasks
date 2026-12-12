// Activity: what agents and routines did in the space, one line per change and per background run
// that answered, asked or failed, newest on top (activity.ts reads, shapes and words them). A line names its time, the agent by its app's name,
// and each thing the change touched as a link to it (a task in the Trash opens there) with what the
// change did to it; several things that the same happened to are a count that opens their list. A
// change the feed tells of brings its line without a reload. While the person reads (scrolled down,
// the pointer or focus on a line) a new line goes on above without moving the line they read; at
// the top with nothing held it comes into sight. Older lines load as the end comes near, and
// "Older" stays for the keyboard. In the side panel it scrolls in its own element (scroller.ts).
import { Link } from "@tanstack/react-router";
import { PageLink } from "../library/parts.tsx";
import { scrollerOf } from "../list/scroller.ts";
import { usePanelClick } from "../panel/context.ts";
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Instance } from "@ttasks/contracts/runs";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { formatWhen } from "@ttasks/client/today";
import { useClock } from "../row/useClock.ts";
import { useLive, useServes } from "../store/hooks.ts";
import { actorName } from "../actor.ts";
import {
  ActivityLog,
  follow,
  sentenceOf,
  shapeOf,
  type ActivityLine,
  type Said,
  type Say,
  type Target,
} from "./activity.ts";
import css from "./Activity.module.css";
import listCss from "./TaskList.module.css";

const styles = classes(css, [
  "log",
  "line",
  "time",
  "what",
  "by",
  "task",
  "sep",
  "empty",
  "count",
  "each",
]);
const list = classes(listCss, ["line", "more", "announce"]);

/** How far below the screen the list's end starts the next read: one screen ahead. */
const AHEAD = "0px 0px 100% 0px";

/** The separator between a line's parts: a dot to see (its style draws it), a pause to hear. */
function Sep() {
  const t = useT();
  return (
    <>
      <span className={styles.sep} aria-hidden="true" />
      <span className="visually-hidden">{t("activity.pause")}</span>
    </>
  );
}

/**
 * A thing a line names, as a link to it: a task opens (in the Trash when it is there). A task and a
 * routine open in the side panel as every link to them does.
 */
function TargetLink({ target, space }: { readonly target: Target; readonly space: string }) {
  const t = useT();
  const click = usePanelClick();
  if (target.name === "") return <>{t("activity.unnamed")}</>;
  const { ref } = target;
  const link =
    target.kind === "task" && ref !== undefined ? (
      <Link
        to="/s/$space/task/$task"
        params={{ space, task: ref }}
        className={styles.task}
        dir="auto"
        onClick={(event) => {
          click(event, { kind: "task", ref, title: target.name });
        }}
      >
        {target.name}
      </Link>
    ) : target.kind === "routine" && ref !== undefined && target.trash !== true ? (
      <Link
        to="/s/$space/$view"
        params={{ space, view: "routines" }}
        search={{ routine: ref }}
        className={styles.task}
        dir="auto"
        onClick={(event) => {
          click(event, { kind: "routine", ref, title: target.name });
        }}
      >
        {target.name}
      </Link>
    ) : target.kind === "project" && target.trash !== true ? (
      <Link
        to="/s/$space/project/$project"
        params={{ space, project: target.id }}
        className={styles.task}
        dir="auto"
      >
        {target.name}
      </Link>
    ) : target.kind === "page" && target.ref !== undefined && target.trash !== true ? (
      <PageLink page={{ ref: target.ref, title: target.name }} className={styles.task} dir="auto">
        {target.name}
      </PageLink>
    ) : (
      <span dir="auto">{target.name}</span>
    );
  return (
    <>
      {link}
      {target.trash === true ? ` ${t("activity.inTrash")}` : null}
    </>
  );
}

/** A thing and what happened to it: its link, then its words. */
function SaidOf({ said, space }: { readonly said: Said; readonly space: string }) {
  return (
    <>
      <TargetLink target={said.target} space={space} />
      <Sep />
      {said.words}
    </>
  );
}

function Line({
  line,
  space,
  say,
  instances,
}: {
  readonly line: ActivityLine;
  readonly space: string;
  readonly say: Say;
  readonly instances: readonly Instance[];
}) {
  const { t, clock } = say;
  const shape = shapeOf(line, say);
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className={styles.line} data-seq={line.seq} data-row-title="">
      <time className={styles.time} dateTime={new Date(line.at).toISOString()}>
        {formatWhen(line.at, clock)}
      </time>
      <span className={styles.what}>
        <span className={styles.by}>{actorName(line.by, instances, t)}</span>
        <Sep />
        {shape.kind === "none" ? shape.words : null}
        {shape.kind === "one" ? (
          <>
            <SaidOf said={shape.main} space={space} />
            {shape.also.map((also) => (
              <span key={`${also.target.kind}:${also.target.id}`}>
                {t("activity.pause")}
                {also.words}
                {t("activity.colon")}
                <TargetLink target={also.target} space={space} />
              </span>
            ))}
          </>
        ) : null}
        {shape.kind === "many" ? (
          <>
            <button
              type="button"
              className={styles.count}
              aria-expanded={open}
              aria-controls={id}
              onClick={() => {
                setOpen((was) => !was);
              }}
            >
              {t("activity.many", { count: shape.count, of: shape.of })}
            </button>
            <Sep />
            {shape.words}
          </>
        ) : null}
      </span>
      {shape.kind === "many" && open ? (
        <ul className={styles.each} id={id}>
          {shape.each.map((each) => (
            <li key={`${each.target.kind}:${each.target.id}`}>
              <SaidOf said={each} space={space} />
            </li>
          ))}
          {shape.count > shape.each.length ? (
            <li>{t("activity.notShown", { count: shape.count - shape.each.length })}</li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

/** The line at the top of what the log shows, and where it is: the place a reader keeps. */
function readPlace(root: HTMLElement | null): { seq: string; top: number } | undefined {
  const { top } = scrollerOf(root).seen();
  for (const item of root?.querySelectorAll<HTMLElement>(":scope > [data-seq]") ?? []) {
    const box = item.getBoundingClientRect();
    if (box.bottom > top) return { seq: item.dataset["seq"] ?? "", top: box.top };
  }
  return undefined;
}

export function ActivityPage() {
  const t = useT();
  const served = useServes("activity.list");
  const { api, live } = useContext(Session);
  const { space, instances } = useLive();
  const clock = useClock(false);
  const say = useMemo(() => ({ t, clock }), [t, clock]);
  const log = useMemo(() => new ActivityLog((input) => api.client.activity.list(input)), [api]);
  const state = useSyncExternalStore(log.subscribe, log.getState);

  useEffect(() => {
    void log.start();
  }, [log]);
  useEffect(() => follow(log, live), [live, log]);

  // The reader's place: before newer lines land, where the line at the top of the screen is; after,
  // the same line goes back there.
  const root = useRef<HTMLOListElement>(null);
  const pointer = useRef(false);
  const place = useRef<{ seq: string; top: number } | undefined>(undefined);
  const top = state.lines[0]?.seq;
  const shownTop = useRef(top);
  const [announcement, setAnnouncement] = useState("");
  if (top !== shownTop.current) {
    const reading =
      scrollerOf(root.current).at() > 0 ||
      pointer.current ||
      (root.current?.contains(document.activeElement) ?? false);
    if (shownTop.current !== undefined && reading) place.current = readPlace(root.current);
    shownTop.current = top;
  }
  useLayoutEffect(() => {
    const kept = place.current;
    place.current = undefined;
    if (kept === undefined) return;
    const item = root.current?.querySelector(`[data-seq="${kept.seq}"]`);
    if (item === null || item === undefined) return;
    const moved = item.getBoundingClientRect().top - kept.top;
    if (Math.abs(moved) > 0.5) scrollerOf(root.current).by(moved);
  }, [state.lines]);

  // A line that came is announced once, the newest of them.
  const announced = useRef<number | undefined>(undefined);
  useEffect(() => {
    const newest = state.lines[0];
    if (state.phase !== "ready" || newest === undefined) return;
    if (announced.current !== undefined && newest.seq > announced.current) {
      setAnnouncement(sentenceOf(newest, actorName(newest.by, instances, say.t), say));
    }
    announced.current = newest.seq;
  }, [state.lines, state.phase, say, instances]);

  const more = useRef<HTMLButtonElement>(null);
  const [holding, setHolding] = useState(false);
  const next = state.phase === "ready" && state.more && !state.olderFailed;
  useEffect(() => {
    const button = more.current;
    if (!next || button === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void log.older();
      },
      { root: button.closest("[data-scroller]"), rootMargin: AHEAD },
    );
    observer.observe(button);
    return () => {
      observer.disconnect();
    };
  }, [next, state.lines, log]);

  if (space === undefined) return null;
  // A space that cannot show its activity yet says so once, with nothing to try again.
  if (!served) {
    return (
      <p className={list.line} role="status">
        {t("activity.notYet")}
      </p>
    );
  }
  if (state.phase === "failed") {
    return (
      <p className={list.line} role="status">
        {t("activity.failed")}
        <button
          type="button"
          className={list.more}
          onClick={() => {
            void log.start();
          }}
        >
          {t("edit.tryAgain")}
        </button>
      </p>
    );
  }
  return (
    <>
      {state.phase === "ready" && state.lines.length === 0 ? (
        <p className={styles.empty}>
          <span data-empty-line="" tabIndex={-1}>
            {t("activity.empty")}
          </span>
        </p>
      ) : (
        <ol
          ref={root}
          className={styles.log}
          aria-label={t("activity.label")}
          aria-busy={state.phase !== "ready" || undefined}
          onPointerEnter={() => {
            pointer.current = true;
          }}
          onPointerLeave={() => {
            pointer.current = false;
          }}
        >
          {state.lines.map((line) => (
            <Line key={line.seq} line={line} space={space.id} say={say} instances={instances} />
          ))}
        </ol>
      )}
      {state.olderFailed ? (
        <p className={list.line} role="status">
          {t("activity.olderFailed")}
          <button
            type="button"
            className={list.more}
            onClick={() => {
              void log.older();
            }}
          >
            {t("edit.tryAgain")}
          </button>
        </p>
      ) : null}
      {/* Reaching the button reads on, so the last stretch can arrive while it holds focus: it
          stays, saying so, until focus leaves. */}
      {(state.more && !state.olderFailed) || holding ? (
        <button
          ref={more}
          type="button"
          className={list.more}
          aria-disabled={state.loadingOlder || !state.more || undefined}
          onFocus={() => {
            setHolding(true);
          }}
          onBlur={() => {
            setHolding(false);
          }}
          onClick={() => {
            void log.older();
          }}
        >
          {t(state.more ? "activity.older" : "activity.all")}
        </button>
      ) : null}
      <div className={list.announce} role="status" aria-live="polite">
        {announcement}
      </div>
    </>
  );
}
