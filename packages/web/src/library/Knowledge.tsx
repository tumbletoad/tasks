// A task's Knowledge, in its window: the task's own pages, "+ page" for a new one on it, and, folded, what is
// known above it (its project, its area, the space), each level's pages under its name, then what
// it links to and its sources. The pages are the live store's, so they stand with the window's first
// frame; a page an agent writes meanwhile joins them. A level's newest link and source, and how
// many more it holds, come with the window's read of the task (its trail), as an agent gets them:
// the rest are in that level's Library. A page opened from here goes back to the same list with
// the task's window open: the way back is this address, `?task=` included.
import { Link } from "@tanstack/react-router";
import { useContext, useMemo, useRef, useState } from "react";
import { ViewIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { SourceIcon } from "../row/icons.tsx";
import { safeHref } from "../row/model.ts";
import { useLive } from "../store/hooks.ts";
import { LINK_REL } from "../task/markdown.tsx";
import type { TrailLevel } from "../task/detail.ts";
import type { PageRow, TaskRow } from "@ttasks/client/store";
import css from "./Library.module.css";
import { LibraryLink } from "./Library.tsx";
import { taskLists, type Level } from "./lists.ts";
import { NewPage } from "./NewPage.tsx";
import { fromHere, noteFollowed, useFocusReturn } from "./parts.tsx";

const styles = classes(css, [
  "knowledge",
  "kLabel",
  "kValue",
  "kPages",
  "kPage",
  "ref",
  "fold",
  "kLevel",
  "kLevelName",
  "kIcon",
  "kTitle",
  "kOn",
  "kMore",
]);

type Linked = NonNullable<TrailLevel["links"]>[number];
type Source = NonNullable<TrailLevel["sources"]>[number];

/** What a level holds besides its pages, as the trail gives it: shown, and how many more. */
interface Known {
  readonly links: readonly Linked[];
  readonly sources: readonly Source[];
  readonly more: number;
}

const NONE: Known = { links: [], sources: [], more: 0 };

const knownOf = (level: TrailLevel | undefined): Known =>
  level === undefined
    ? NONE
    : {
        links: level.links ?? [],
        sources: level.sources ?? [],
        more: (level.links_more ?? 0) + (level.sources_more ?? 0),
      };

const sizeOf = (known: Known): number => known.links.length + known.sources.length + known.more;

/** A source, its title opening its address in a new tab when the page allows that address. */
function SourceLine({
  id,
  kind,
  title,
  url,
}: {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly url: string | undefined;
}) {
  const t = useT();
  const link = url === undefined ? undefined : safeHref(url);
  const inner = (
    <>
      <span className={styles.kIcon} role="img" aria-label={t("source.kind", { kind })}>
        <SourceIcon kind={kind} />
      </span>
      <span className={styles.ref}>{id}</span>
      <span className={styles.kTitle} dir="auto">
        {title}
      </span>
    </>
  );
  return link === undefined ? (
    <span className={styles.kPage} data-part="knowledge-source" data-ref={id}>
      {inner}
    </span>
  ) : (
    <a
      className={styles.kPage}
      href={link.href}
      target="_blank"
      rel={LINK_REL}
      data-part="knowledge-source"
      data-ref={id}
      data-tip={link.domain ?? url}
    >
      {inner}
    </a>
  );
}

/** A level's links, each opening what it points at, and its sources, each opening its address. */
function KnownLines({
  level,
  known,
  from,
}: {
  readonly level: Level;
  readonly known: Known;
  /** The name of where the person is: a linked page's way back. */
  readonly from: string;
}) {
  const t = useT();
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  return (
    <ul className={styles.kPages}>
      {known.links.map((row) => (
        <li key={row.ref}>
          {row.kind === undefined ? (
            <Link
              to="/s/$space/page/$ref"
              params={{ space, ref: row.ref }}
              state={() => ({ from: fromHere(from) })}
              className={styles.kPage}
              data-part="knowledge-link"
              data-ref={row.ref}
              onClick={(event) => {
                noteFollowed(event.currentTarget);
              }}
            >
              <span className={styles.kIcon} role="img" aria-label={t("known.page")}>
                <ViewIcon view="library" />
              </span>
              <span className={styles.ref}>{row.ref}</span>
              <span className={styles.kTitle} dir="auto">
                {row.title}
              </span>
              <span className={styles.kOn} dir="auto">
                {t("known.on", { where: row.on })}
              </span>
            </Link>
          ) : (
            <SourceLine id={row.ref} kind={row.kind} title={row.title} url={row.url} />
          )}
        </li>
      ))}
      {known.sources.map((source) => (
        <li key={source.ref}>
          <SourceLine id={source.ref} kind={source.kind} title={source.title} url={source.url} />
        </li>
      ))}
      {known.more === 0 ? null : (
        <li>
          <LibraryLink node={level.node} className={styles.kMore}>
            {t("known.older", { count: known.more })}
          </LibraryLink>
        </li>
      )}
    </ul>
  );
}

function Pages({
  pages,
  from,
}: {
  readonly pages: readonly PageRow[];
  /** The name of where the person is: the page's way back. */
  readonly from: string;
}) {
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  return (
    <ul className={styles.kPages}>
      {pages.map((page) => (
        <li key={page.id}>
          <Link
            to="/s/$space/page/$ref"
            params={{ space, ref: page.ref }}
            state={() => ({ from: fromHere(from) })}
            className={styles.kPage}
            data-part="knowledge-page"
            data-ref={page.ref}
            onClick={(event) => {
              noteFollowed(event.currentTarget);
            }}
            {...(page.brief === "" ? {} : { "data-tip": page.brief })}
          >
            <span className={styles.ref}>{page.ref}</span>
            <span dir="auto">{page.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Knowledge({
  task,
  above: trail = [],
}: {
  readonly task: TaskRow;
  /** The levels above the task as the card's read gave them: none until it is read. */
  readonly above?: readonly TrailLevel[] | undefined;
}) {
  const t = useT();
  const state = useLive();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useFocusReturn(root);
  const from = t("library.task", { ref: task.ref, title: task.title });
  const { own, above } = useMemo(
    () => taskLists(task, state.pages.values(), state.space?.name ?? "", state.nodes),
    [task, state.pages, state.space?.name, state.nodes],
  );
  const spaceId = state.space?.id;
  const known = (level: Level) =>
    knownOf(trail.find((l) => l.id === (level.node.kind === "space" ? spaceId : level.node.id)));
  const count = above.reduce((n, level) => n + level.pages.length + sizeOf(known(level)), 0);
  // A new page goes on an open task that is not in the Trash, as any change to it.
  const writable =
    task.lifecycle === "active" &&
    task.deleted_at === undefined &&
    state.space?.read_only === undefined;
  return (
    <div
      ref={root}
      className={styles.knowledge}
      data-part="knowledge"
      role="group"
      aria-label={t("library.knowledge")}
    >
      <span className={styles.kLabel}>{t("library.knowledge")}</span>
      <div className={styles.kValue}>
        {own.length === 0 ? null : <Pages pages={own} from={from} />}
        {writable ? <NewPage on={task.ref} from={from} label={t("library.addPage")} /> : null}
        {count === 0 ? null : (
          <>
            <button
              type="button"
              className={styles.fold}
              data-part="knowledge-above"
              data-holds={above
                .flatMap((level) => [
                  ...level.pages.map((page) => page.ref),
                  ...known(level).links.map((row) => row.ref),
                  ...known(level).sources.map((row) => row.ref),
                ])
                .join(" ")}
              aria-expanded={open}
              onClick={() => {
                setOpen(!open);
              }}
            >
              {t("library.aboveCount", { count })}
            </button>
            {open
              ? above
                  .filter((level) => level.pages.length + sizeOf(known(level)) > 0)
                  .map((level) => (
                    <div
                      key={level.node.kind === "space" ? "space" : level.node.id}
                      className={styles.kLevel}
                    >
                      <LibraryLink node={level.node} className={styles.kLevelName}>
                        {level.title}
                      </LibraryLink>
                      {level.pages.length === 0 ? null : <Pages pages={level.pages} from={from} />}
                      {sizeOf(known(level)) === 0 ? null : (
                        <KnownLines level={level} known={known(level)} from={from} />
                      )}
                    </div>
                  ))
              : null}
          </>
        )}
      </div>
    </div>
  );
}
