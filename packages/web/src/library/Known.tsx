// A Library's sources and links, on a space on the new storage: the sources that live on the node,
// each opening where it is, and the pages and sources elsewhere that it links to, each opening the
// thing itself. A source moves to where it belongs with the project picker. The bin removes a
// link, and the toast's Undo links it again: a link has no step in the history. A list longer
// than one read says how many more it holds, and reads on. A search's sources are drawn as these.
import { Link } from "@tanstack/react-router";
import { useContext, useState } from "react";
import type { OutputOf } from "@ttasks/contracts";
import { ViewIcon } from "../app/Icons.tsx";
import { classes } from "../app/css.ts";
import { useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import { useEdits } from "../edit/useEdits.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT, type MessageId } from "../i18n/intl.tsx";
import { SourceIcon } from "../row/icons.tsx";
import { safeHref } from "../row/model.ts";
import { useLive } from "../store/hooks.ts";
import { LINK_REL } from "../task/markdown.tsx";
import { PlacePicker } from "../task/PlacePicker.tsx";
import type { NodeView } from "./calls.ts";
import css from "./Library.module.css";
import { fromHere, noteFollowed } from "./parts.tsx";
import type { LibraryNode } from "./lists.ts";

const styles = classes(css, [
  "section",
  "heading",
  "known",
  "knownRow",
  "knownIcon",
  "ref",
  "knownTitle",
  "meta",
  "knownAct",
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

/** Its title, opening its address in a new tab when the page allows that address. */
function Opener({ title, url }: { readonly title: string; readonly url: string | undefined }) {
  const link = url === undefined ? undefined : safeHref(url);
  if (link === undefined) {
    return (
      <span className={styles.knownTitle} dir="auto">
        {title}
      </span>
    );
  }
  return (
    <a
      className={styles.knownTitle}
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
  const editable = space?.read_only === undefined;
  const on = node.kind === "space" ? "space" : node.id;
  // The older rows the person read on to, with what is left after them: for this read only.
  const [older, setOlder] = useState<Older | undefined>(undefined);
  const more = older?.base === read ? older : undefined;
  const sources = [...(read.sources ?? []), ...(more?.sources ?? [])];
  const links = [...(read.links ?? []), ...(more?.links ?? [])];
  const left = more?.left ?? read.more;
  const rest = (left.sources ?? 0) + (left.links ?? 0);
  /** A refused write, by what it was: the list stays as read. */
  const failed = (id: MessageId, title: string) => (error: unknown) => {
    if (live.failed(error)) return;
    say(t(id, { title, why: refusalText(error, "") }).trim());
  };
  const link = (target: string, remove: boolean) =>
    edits.write(
      (request) =>
        api.client.page.write({
          action: remove ? "unlink" : "link",
          on,
          target,
          request_id: request,
        }),
      () => undefined,
    );
  const unlink = (row: Linked) => {
    link(row.ref, true).then(
      (said) => {
        onDone();
        if ("result" in said && said.result === "no_change") return;
        say(t("known.unlinked", { title: row.title }), {
          label: { id: "toast.undo" },
          run: () => {
            link(row.ref, false).then(onDone, failed("known.relinkFailed", row.title));
          },
        });
      },
      failed("known.unlinkFailed", row.title),
    );
  };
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
      .then(onDone, failed("known.moveFailed", source.title));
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
          <ul className={styles.known} aria-label={t("known.sources")}>
            {sources.map((source) => (
              <li key={source.ref} className={styles.knownRow} data-ref={source.ref}>
                <span
                  className={styles.knownIcon}
                  role="img"
                  aria-label={t("source.kind", { kind: source.kind })}
                >
                  <SourceIcon kind={source.kind} />
                </span>
                <span className={styles.ref}>{source.ref}</span>
                <Opener title={source.title} url={source.url} />
                {source.who === undefined ? null : (
                  <span className={styles.meta} dir="auto">
                    {source.who}
                  </span>
                )}
                {editable ? (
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
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      )}
      {links.length === 0 ? null : (
        <section className={styles.section} data-part="node-links">
          <h2 className={styles.heading}>{t("known.links")}</h2>
          <ul className={styles.known} aria-label={t("known.links")}>
            {links.map((row) => (
              <li key={row.ref} className={styles.knownRow} data-ref={row.ref}>
                <span
                  className={styles.knownIcon}
                  role="img"
                  aria-label={
                    row.kind === undefined ? t("known.page") : t("source.kind", { kind: row.kind })
                  }
                >
                  {row.kind === undefined ? (
                    <ViewIcon view="library" />
                  ) : (
                    <SourceIcon kind={row.kind} />
                  )}
                </span>
                <span className={styles.ref}>{row.ref}</span>
                {row.kind === undefined ? (
                  <Link
                    to="/s/$space/page/$ref"
                    params={{ space: space?.id ?? "", ref: row.ref }}
                    state={() => ({ from: fromHere(from) })}
                    className={styles.knownTitle}
                    data-part="linked-page"
                    dir="auto"
                  >
                    {row.title}
                  </Link>
                ) : (
                  <Opener title={row.title} url={row.url} />
                )}
                <span className={styles.meta} dir="auto">
                  {t("known.on", { where: row.on })}
                </span>
                {editable ? (
                  <button
                    type="button"
                    className={styles.knownAct}
                    data-part="unlink"
                    aria-label={t("known.unlink", { title: row.title })}
                    data-tip={t("known.unlinkTip")}
                    onClick={() => {
                      unlink(row);
                    }}
                  >
                    <ViewIcon view="trash" />
                  </button>
                ) : null}
              </li>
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
    <ul className={styles.known} aria-label={label}>
      {sources.map((source) => {
        const holder = nodes.get(source.owner_id);
        const routine = routines.get(source.owner_id);
        const opens = {
          className: styles.knownTitle,
          "data-part": "source-holder",
          "data-ref": source.ref,
          dir: "auto",
          onClick: () => {
            noteFollowed(source.ref);
          },
        } as const;
        return (
          <li key={source.ref} className={styles.knownRow}>
            <span
              className={styles.knownIcon}
              role="img"
              aria-label={t("source.kind", { kind: source.kind })}
            >
              <SourceIcon kind={source.kind} />
            </span>
            <span className={styles.ref}>{source.ref}</span>
            {source.url !== undefined && safeHref(source.url) !== undefined ? (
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
                search={{ task: routine.ref }}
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
            )}
            <span className={styles.meta} dir="auto">
              {t("known.on", { where: source.on })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
