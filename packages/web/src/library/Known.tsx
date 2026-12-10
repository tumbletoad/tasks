// A Library's sources and links, on a space on the new storage: the sources that live on the node,
// each opening where it is, and the pages and sources elsewhere that it links to, each opening the
// thing itself. Each stands in the pages' columns, its title in the room of a page's brief, and
// its acts take the place of who and when while the row is pointed at or holds the focus. A source
// moves to where it belongs with the project picker. The bin removes a source or a link, and the
// toast's Undo brings it back: neither has a step in the history. A list longer than one read says
// how many more it holds, and reads on. A search's sources are drawn as these.
import { Link } from "@tanstack/react-router";
import { useContext, useState, type MouseEvent, type ReactNode } from "react";
import type { OutputOf } from "@ttasks/contracts";
import { ViewIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { SourceIcon } from "../row/icons.tsx";
import { safeHref } from "../row/model.ts";
import { useLive } from "../store/hooks.ts";
import { LINK_REL } from "../task/markdown.tsx";
import { PlacePicker } from "../task/PlacePicker.tsx";
import { useKnownWrites } from "./AddKnown.tsx";
import type { NodeView } from "./calls.ts";
import css from "./Library.module.css";
import { noteFollowed, PageLink, useSent } from "./parts.tsx";
import type { LibraryNode } from "./lists.ts";

const styles = classes(css, [
  "section",
  "heading",
  "rows",
  "row",
  "knownRow",
  "knownIcon",
  "ref",
  "knownTitle",
  "knownName",
  "meta",
  "knownAct",
  "knownActs",
  "more",
]);

type Source = NonNullable<NodeView["sources"]>[number];
type Linked = NonNullable<NodeView["links"]>[number];

/** The rows read on past a read's first ones, and what is left after them. */
interface Older {
  readonly base: NodeView;
  readonly sources: readonly Source[];
  readonly links: readonly Linked[];
  readonly left: NodeView["more"];
}

/**
 * One source or link in the pages' columns: its reference, what it is and its title, and who and
 * when or where it lives, with `acts` in that place while the row is pointed at or holds the focus.
 */
function KnownLine({
  reference,
  kind,
  icon,
  title,
  meta,
  acts,
}: {
  readonly reference: string;
  /** What it is, said for the icon. */
  readonly kind: string;
  readonly icon: ReactNode;
  readonly title: ReactNode;
  readonly meta: string | undefined;
  readonly acts?: ReactNode;
}) {
  return (
    <li className={`${styles.row} ${styles.knownRow}`} data-ref={reference}>
      <span className={styles.ref}>{reference}</span>
      <span className={styles.knownTitle}>
        <span className={styles.knownIcon} role="img" aria-label={kind}>
          {icon}
        </span>
        {title}
      </span>
      {meta === undefined ? null : (
        <span className={styles.meta} dir="auto">
          {meta}
        </span>
      )}
      {acts === undefined ? null : <span className={styles.knownActs}>{acts}</span>}
    </li>
  );
}

/** Its title, opening its address in a new tab when the page allows that address. */
function Opener({ title, url }: { readonly title: string; readonly url: string | undefined }) {
  const link = url === undefined ? undefined : safeHref(url);
  if (link === undefined) {
    return (
      <span className={styles.knownName} dir="auto">
        {title}
      </span>
    );
  }
  return (
    <a
      className={styles.knownName}
      href={link.href}
      target="_blank"
      rel={LINK_REL}
      data-tip={link.domain ?? url}
      dir="auto"
    >
      {title}
    </a>
  );
}

/** The node's sources and what it links to; nothing while it has neither. */
export function Known({
  node,
  read,
  from,
  onDone,
}: {
  readonly node: LibraryNode;
  readonly read: NodeView;
  /** The name of where the person is: a linked page's way back. */
  readonly from: string;
  readonly onDone: () => void;
}) {
  const t = useT();
  const { api, live } = useContext(Session);
  const { space } = useLive();
  const edits = useEdits();
  const say = useToast();
  const sent = useSent();
  const editable = space?.read_only === undefined;
  const on = node.kind === "space" ? "space" : node.id;
  const writes = useKnownWrites(on, onDone);
  // The older rows the person read on to, with what is left after them: for this read only.
  const [older, setOlder] = useState<Older | undefined>(undefined);
  const more = older?.base === read ? older : undefined;
  const sources = [...(read.sources ?? []), ...(more?.sources ?? [])];
  const links = [...(read.links ?? []), ...(more?.links ?? [])];
  const left = more?.left ?? read.more;
  const rest = (left.sources ?? 0) + (left.links ?? 0);
  const move = (source: Source, to: string | undefined) => {
    edits
      .write(
        (request) =>
          api.client.page.write({
            action: "move",
            target: source.ref,
            to: to ?? "space",
            request_id: request,
          }),
        (said) =>
          "on" in said && said.on !== undefined
            ? { id: "known.moved", values: { title: source.title, to: said.on } }
            : undefined,
      )
      .then(onDone, (error: unknown) => {
        if (!live.failed(error)) {
          say(t("known.moveFailed", { title: source.title, why: refusalText(error, "") }).trim());
        }
      });
  };
  // The node's read gives every list from one offset on: past the rows shown of the longer one.
  const readOn = () => {
    const at = Math.max(sources.length, links.length);
    api.client.page.read({ target: on, cursor: `l${String(at)}` }).then(
      (next) => {
        if (next.view !== "node") return;
        setOlder({
          base: read,
          sources: [...(more?.sources ?? []), ...(next.sources ?? [])],
          links: [...(more?.links ?? []), ...(next.links ?? [])],
          left: next.more,
        });
      },
      (error: unknown) => {
        if (!live.failed(error)) say(t("known.olderFailed"));
      },
    );
  };
  return (
    <>
      {sources.length === 0 ? null : (
        <section className={styles.section} data-part="node-sources">
          <h2 className={styles.heading}>{t("known.sources")}</h2>
          <ul className={styles.rows} aria-label={t("known.sources")}>
            {sources.map((source) => (
              <KnownLine
                key={source.ref}
                reference={source.ref}
                kind={t("source.kind", { kind: source.kind })}
                icon={<SourceIcon kind={source.kind} />}
                title={<Opener title={source.title} url={source.url} />}
                meta={sent(source.who, source.at)}
                acts={
                  editable ? (
                    <>
                      <PlacePicker
                        label={t("known.moveTo", { title: source.title })}
                        name={t("known.moveTo", { title: source.title })}
                        value={node.kind === "space" ? undefined : node.id}
                        onChange={(to) => {
                          move(source, to);
                        }}
                        className={styles.knownAct}
                      >
                        {t("known.move")}
                      </PlacePicker>
                      <button
                        type="button"
                        className={styles.knownAct}
                        data-part="remove-source"
                        aria-label={t("known.remove", { title: source.title })}
                        data-tip={t("known.removeTip")}
                        onClick={() => {
                          void writes.remove(source.ref, source.title);
                        }}
                      >
                        <ViewIcon view="trash" />
                      </button>
                    </>
                  ) : undefined
                }
              />
            ))}
          </ul>
        </section>
      )}
      {links.length === 0 ? null : (
        <section className={styles.section} data-part="node-links">
          <h2 className={styles.heading}>{t("known.links")}</h2>
          <ul className={styles.rows} aria-label={t("known.links")}>
            {links.map((row) => (
              <KnownLine
                key={row.ref}
                reference={row.ref}
                kind={
                  row.kind === undefined ? t("known.page") : t("source.kind", { kind: row.kind })
                }
                icon={
                  row.kind === undefined ? (
                    <ViewIcon view="library" />
                  ) : (
                    <SourceIcon kind={row.kind} />
                  )
                }
                title={
                  row.kind === undefined ? (
                    <PageLink
                      page={row}
                      from={from}
                      className={styles.knownName}
                      part="linked-page"
                      dir="auto"
                    >
                      {row.title}
                    </PageLink>
                  ) : (
                    <Opener title={row.title} url={row.url} />
                  )
                }
                meta={t("known.on", { where: row.on })}
                acts={
                  editable ? (
                    <button
                      type="button"
                      className={styles.knownAct}
                      data-part="unlink"
                      aria-label={t("known.unlink", { title: row.title })}
                      data-tip={t("known.unlinkTip")}
                      onClick={() => {
                        void writes.unlink(row.ref, row.title);
                      }}
                    >
                      <ViewIcon view="trash" />
                    </button>
                  ) : undefined
                }
              />
            ))}
          </ul>
        </section>
      )}
      {rest === 0 ? null : (
        <button type="button" className={styles.more} data-part="known-older" onClick={readOn}>
          {t("known.older", { count: rest })}
        </button>
      )}
    </>
  );
}

type FoundSource = NonNullable<OutputOf<"task.search">["sources"]>[number];

/**
 * Sources a search found, each with what holds it. Its title opens its address in a new tab, or,
 * without one, the Library that holds it: a task's card for a task's, a routine's for a routine's.
 */
export function FoundSources({
  sources,
  label,
}: {
  readonly sources: readonly FoundSource[];
  readonly label: string;
}) {
  const t = useT();
  const { space, nodes, routines } = useLive();
  const id = space?.id ?? "";
  return (
    <ul className={styles.rows} aria-label={label}>
      {sources.map((source) => {
        const holder = nodes.get(source.owner_id);
        const routine = routines.get(source.owner_id);
        const opens = {
          className: styles.knownName,
          "data-part": "source-holder",
          "data-ref": source.ref,
          dir: "auto",
          onClick: (event: MouseEvent<HTMLElement>) => {
            noteFollowed(event.currentTarget);
          },
        } as const;
        return (
          <KnownLine
            key={source.ref}
            reference={source.ref}
            kind={t("source.kind", { kind: source.kind })}
            icon={<SourceIcon kind={source.kind} />}
            meta={t("known.on", { where: source.on })}
            title={
              source.url !== undefined && safeHref(source.url) !== undefined ? (
                <Opener title={source.title} url={source.url} />
              ) : holder?.kind === "space" ? (
                <Link to="/s/$space/$view" params={{ space: id, view: "library" }} {...opens}>
                  {source.title}
                </Link>
              ) : holder?.kind === "project" ? (
                <Link
                  to="/s/$space/project/$project/library"
                  params={{ space: id, project: holder.id }}
                  {...opens}
                >
                  {source.title}
                </Link>
              ) : routine !== undefined ? (
                <Link
                  to="/s/$space/$view"
                  params={{ space: id, view: "routines" }}
                  search={{ routine: routine.ref }}
                  {...opens}
                >
                  {source.title}
                </Link>
              ) : (
                <Link
                  to="/s/$space/task/$task"
                  params={{ space: id, task: source.owner_id }}
                  {...opens}
                >
                  {source.title}
                </Link>
              )
            }
          />
        );
      })}
    </ul>
  );
}
