// The pieces the Library and a page's screen share: who changed something and how long ago, a text
// the person corrects with the pen, a link to a page, and a list of pages to open.
import { Link } from "@tanstack/react-router";
import { useContext, useEffect, useRef, type ReactNode, type RefObject } from "react";
import { useIntl, type IntlShape } from "react-intl";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { useClock } from "../row/useClock.ts";
import { useLive } from "../store/hooks.ts";
import type { PageRow } from "@ttasks/client/store";
import {
  KeptWords,
  Pen,
  TextEditor,
  useEditing,
  useSaved,
  type TextEditorProps,
} from "../task/TextEditor.tsx";
import type { TextPart } from "../unsent.ts";
import { actorName, IN_TEXT } from "../actor.ts";
import { usePanelClick } from "../panel/context.ts";
import css from "./Library.module.css";

const styles = classes(css, ["rows", "row", "ref", "title", "brief", "meta"]);

const UNITS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ["year", 365 * 86_400_000],
  ["month", 30 * 86_400_000],
  ["week", 7 * 86_400_000],
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** "2 days ago", "yesterday", "now": how long ago `at` was, in the largest whole unit. */
function ago(at: number, now: number, intl: IntlShape): string {
  const past = Math.max(0, now - at);
  for (const [unit, ms] of UNITS) {
    if (past >= ms)
      return intl.formatRelativeTime(-Math.floor(past / ms), unit, { numeric: "auto" });
  }
  return intl.formatRelativeTime(0, "second", { numeric: "auto" });
}

/** "Codex · 2 days ago": who changed something last, and when, read on the page's clock. */
export function useChanged(): (by: string, at: number) => string {
  const t = useT();
  const intl = useIntl();
  const clock = useClock(true);
  const { instances } = useLive();
  return (by, at) =>
    t("library.when", {
      who: actorName(by, instances, t, IN_TEXT),
      when: ago(at, clock.now, intl),
    });
}

/** "Tom · 2 days ago": who sent a source and when, as much of it as is known. */
export function useSent(): (who: string | undefined, at: string | undefined) => string | undefined {
  const t = useT();
  const intl = useIntl();
  const clock = useClock(true);
  return (who, at) => {
    const sent = at === undefined ? NaN : Date.parse(at);
    const when = Number.isNaN(sent) ? undefined : ago(sent, clock.now, intl);
    if (who === undefined || when === undefined) return who ?? when;
    return t("library.when", { who, when });
  };
}

/**
 * A text the person corrects with the pen where it stands: shown by `view` with its pen, or, while
 * open, as the box. The words are kept under `owner` (a page's or a node's ID) and `part`, as a
 * task's are under its own, and a refused save waits under the text as not saved.
 */
export function Penned({
  owner,
  part,
  label,
  pen,
  text,
  base,
  max,
  line = false,
  paragraphs = false,
  clears = false,
  preview,
  pictures = false,
  partial,
  save,
  onDone,
  opening = false,
  view,
  under,
}: {
  readonly owner: string;
  readonly part: TextPart;
  /** The box's name. */
  readonly label: string;
  /** The pen's name. */
  readonly pen: string;
  readonly text: string;
  readonly base: string | undefined;
  readonly max: number;
  readonly line?: boolean;
  readonly paragraphs?: boolean;
  readonly clears?: boolean;
  /** The words as the text shows them, for the box's Preview. */
  readonly preview?: (typed: string) => ReactNode;
  /** Pictures are pasted, dropped or picked into the words. */
  readonly pictures?: boolean;
  /** Why the pen opens nothing here: only part of the text is loaded. */
  readonly partial?: string | undefined;
  /** Undefined: the text is not corrected from here. */
  readonly save: TextEditorProps["save"] | undefined;
  readonly onDone?: () => void;
  /** The box opens as the text comes in sight: a page the person just made, to write in. */
  readonly opening?: boolean;
  readonly view: (text: string, pen: ReactNode) => ReactNode;
  /** What stands under the text: given the words while they are drawn, none while the box is open. */
  readonly under?: (drawn: string | undefined) => ReactNode;
}) {
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const opens = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useEditing(
    space,
    owner,
    part,
    text,
    save !== undefined && partial === undefined,
  );
  useEffect(() => {
    if (opening) setEditing(true);
  }, [opening, setEditing]);
  const [shown, saved] = useSaved(text, base);
  // Words a save left waiting stay reachable, with Copy and Discard, also once the pen is gone.
  const notSaved = <KeptWords space={space} owner={owner} part={part} open={editing} />;
  if (editing && save !== undefined) {
    return (
      <>
        <TextEditor
          space={space}
          owner={owner}
          part={part}
          label={label}
          text={shown}
          line={line}
          paragraphs={paragraphs}
          clears={clears}
          preview={preview}
          pictures={pictures}
          max={max}
          base={base}
          save={save}
          onDone={(words) => {
            saved(words);
            setEditing(false);
            onDone?.();
          }}
          opener={opens}
        />
        {under?.(undefined)}
        {notSaved}
      </>
    );
  }
  return (
    <>
      {view(
        shown,
        save === undefined ? null : (
          <Pen
            label={pen}
            why={partial}
            opens={opens}
            onPress={() => {
              setEditing(true);
            }}
          />
        ),
      )}
      {under?.(shown)}
      {notSaved}
    </>
  );
}

/**
 * Where the person is as they open a page, for its way back: the address, `?task=` included, and
 * its name. Read when the link is followed, so it is the address of that moment.
 */
export function fromHere(label: string): { readonly path: string; readonly label: string } {
  return { path: `${location.pathname}${location.search}`, label };
}

/** Where an element stands: in a window, or on the page under it. */
const surfaceOf = (element: Element | null): "window" | "page" =>
  element?.closest("[data-window]") ? "window" : "page";

/**
 * The link the person followed last (to a page, a routine or a Library), by the reference it
 * carries, the address it was on and where it stood: Back focuses it again, there and nowhere else.
 */
let followed:
  { readonly path: string; readonly ref: string; readonly surface: "window" | "page" } | undefined;

/** Notes the link the person follows, which carries its reference as `data-ref`, for the way back. */
export function noteFollowed(link: HTMLElement): void {
  const ref = link.dataset["ref"];
  if (ref === undefined) return;
  followed = { path: `${location.pathname}${location.search}`, ref, surface: surfaceOf(link) };
}

/**
 * Back on the address a page was opened from: focus goes to the link the person followed, or to
 * the fold that holds it when that is closed (`data-holds`), within `root`, once it is `drawn`.
 */
export function useFocusReturn(root: RefObject<HTMLElement | null>, drawn = true): void {
  useEffect(() => {
    if (!drawn) return;
    const last = followed;
    if (last === undefined || last.path !== `${location.pathname}${location.search}`) return;
    const within = root.current;
    if (surfaceOf(within) !== last.surface) return;
    const target =
      within?.querySelector<HTMLElement>(`a[data-ref="${last.ref}"]`) ??
      [...(within?.querySelectorAll<HTMLElement>("[data-holds]") ?? [])].find((fold) =>
        (fold.dataset["holds"] ?? "").split(" ").includes(last.ref),
      );
    // Another part of the screen may hold the link (Today has the card and its own list).
    if (target === undefined) return;
    followed = undefined;
    target.focus();
  }, [root, drawn]);
}

/**
 * A link to a page: its screen; with the command key held, or inside the side panel, a tab there.
 * Another button or key is the browser's.
 */
export function PageLink({
  page,
  from,
  className,
  part,
  row = false,
  tip,
  description,
  dir,
  children,
}: {
  readonly page: { readonly ref: string; readonly title: string };
  /** The name of where the person is: the page's way back. */
  readonly from?: string | undefined;
  readonly className?: string | undefined;
  readonly part?: string | undefined;
  /** Whether the link is a row's title: a view without a task list is entered there (reach.ts). */
  readonly row?: boolean;
  readonly tip?: string | undefined;
  /** What a screen reader says after the link's name, when its tip says more. */
  readonly description?: string | undefined;
  readonly dir?: "auto" | undefined;
  readonly children: ReactNode;
}) {
  const { live } = useContext(Session);
  const click = usePanelClick();
  return (
    <Link
      to="/s/$space/page/$ref"
      params={{ space: live.spaceId ?? "", ref: page.ref }}
      {...(from === undefined ? {} : { state: () => ({ from: fromHere(from) }) })}
      className={className}
      data-part={part}
      data-row-title={row ? "" : undefined}
      data-ref={page.ref}
      data-tip={tip}
      aria-description={description}
      dir={dir}
      onClick={(event) => {
        noteFollowed(event.currentTarget);
        click(event, { kind: "page", ref: page.ref, title: page.title });
      }}
    >
      {children}
    </Link>
  );
}

/** One page to open: its reference, title and brief, and a quiet line after them. */
function PageLine({
  page,
  from,
  meta,
}: {
  readonly page: { readonly ref: string; readonly title: string; readonly brief: string };
  /** The name of where the person is: the page's way back. */
  readonly from: string;
  readonly meta: string;
}) {
  return (
    <li>
      <PageLink page={page} from={from} className={styles.row} part="page-row" row>
        <span className={styles.ref}>{page.ref}</span>
        <span className={styles.title} dir="auto">
          {page.title}
        </span>
        {page.brief === "" ? null : (
          <span className={styles.brief} dir="auto">
            {page.brief}
          </span>
        )}
        <span className={styles.meta}>{meta}</span>
      </PageLink>
    </li>
  );
}

/**
 * Pages to open, each one line wide (two at a narrow width): its reference, title and brief, and
 * who changed it last and when; a task's page names its task first.
 */
export function PageList({
  pages,
  from,
  label,
}: {
  readonly pages: readonly PageRow[];
  /** The name of where the person is: the page's way back. */
  readonly from: string;
  /** The list's name. */
  readonly label: string;
}) {
  const t = useT();
  const changed = useChanged();
  return (
    <ul className={styles.rows} aria-label={label}>
      {pages.map((page) => (
        <PageLine
          key={page.id}
          page={page}
          from={from}
          meta={
            page.task === undefined
              ? changed(page.by, page.at)
              : t("library.on", { on: page.task.ref, changed: changed(page.by, page.at) })
          }
        />
      ))}
    </ul>
  );
}

/** A page a search found: what holds it is named by its title. */
export interface FoundPage {
  readonly ref: string;
  readonly title: string;
  readonly brief: string;
  readonly on: string;
  readonly by: string;
  readonly at: string;
}

/** Pages a search found, each with what holds it and who changed it last. */
export function FoundPageList({
  pages,
  from,
  label,
}: {
  readonly pages: readonly FoundPage[];
  readonly from: string;
  readonly label: string;
}) {
  const t = useT();
  const changed = useChanged();
  return (
    <ul className={styles.rows} aria-label={label}>
      {pages.map((page) => (
        <PageLine
          key={page.ref}
          page={page}
          from={from}
          meta={t("library.on", { on: page.on, changed: changed(page.by, Date.parse(page.at)) })}
        />
      ))}
    </ul>
  );
}
