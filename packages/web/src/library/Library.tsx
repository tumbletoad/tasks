// A Library: what is known on the space, an area or a project, for the person to read and for
// every agent working below it. Whose Library it is first (a project's name heads its screen), then
// its own brief (a project's stands in its screen's head), the person's text for agents and its
// description, each with its pen, those not written yet folded behind Details; then its pages by
// title, New page first where there are none, and Add source and Link a page beside it, the pages of its tasks, and, folded, what comes from the levels above. The lists are the live store's, so an agent's page arrives without a reload and
// one moved to the Trash leaves; the texts are read from the service, and read again when the feed
// says they changed. A project's Library is a tab beside its tasks; the space's, with the space's
// notes (Notes.tsx), is an entry of the side menu that also stands in the side panel. Each lays
// itself out by its own width.
import { Link } from "@tanstack/react-router";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useIntl } from "react-intl";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useT } from "../i18n/intl.tsx";
import { useEdits } from "../edit/useEdits.ts";
import { useLive } from "../store/hooks.ts";
import { Markdown } from "../task/markdown.tsx";
import { TEXT_MAX, useKeptTexts, type TextPart } from "../unsent.ts";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import type { Change } from "@ttasks/client/store";
import type { NodeView } from "./calls.ts";
import css from "./Library.module.css";
import { listsOf, type Level, type LibraryNode } from "./lists.ts";
import { AddSource, LinkPage } from "./AddKnown.tsx";
import { BuildLibrary } from "./BuildLibrary.tsx";
import { Known } from "./Known.tsx";
import { Notes } from "./Notes.tsx";
import { NewPage } from "./NewPage.tsx";
import { PageList, Penned, useChanged, useFocusReturn } from "./parts.tsx";
import { useEarlier, useVersions, VersionsPen } from "./Versions.tsx";
import { useLibraryWrites } from "./writes.ts";

const styles = classes(css, [
  "place",
  "library",
  "brief",
  "texts",
  "fields",
  "name",
  "starts",
  "label",
  "value",
  "quiet",
  "penned",
  "clamped",
  "more",
  "section",
  "heading",
  "line",
  "fold",
  "level",
  "levelName",
  "notice",
  "act",
  "md",
  "shownVersion",
]);

/** The description shows this many lines until the person asks for all of it. */
const DESCRIPTION_LINES = 12;
export const BRIEF_MAX = 400;

/** A link is current only on its own address: the Tasks tab is not current under `/library`. */
const EXACT = { exact: true, includeSearch: false } as const;

/** The ID a node's words are kept under, and the target its reads and writes name. */
function idsOf(
  node: LibraryNode,
  space: string,
): { readonly key: string; readonly target: string } {
  return node.kind === "space"
    ? { key: space, target: "space" }
    : { key: node.id, target: node.id };
}

/** The Library's address of a node: the space's view, or a project's tab. */
export function LibraryLink({
  node,
  className,
  children,
}: {
  readonly node: LibraryNode;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const { space } = useLive();
  const id = space?.id ?? "";
  // The router marks the link of the page on screen as current: this one only when it is exactly.
  const props = { className, activeOptions: EXACT };
  if (node.kind === "space") {
    return (
      <Link to="/s/$space/$view" params={{ space: id, view: "library" }} {...props}>
        {children}
      </Link>
    );
  }
  return (
    <Link
      to="/s/$space/project/$project/library"
      params={{ space: id, project: node.id }}
      {...props}
    >
      {children}
    </Link>
  );
}

/** Whether the person's words wait for a text: a draft of any tab, or words a save had refused. */
function useWaiting(space: string, owner: string, part: TextPart): boolean {
  return useKeptTexts(space, owner, part).length > 0;
}

/** The node's own texts, as the service last read them: those it holds, and behind Details the empty ones. */
function Texts({
  node,
  read,
  onDone,
}: {
  readonly node: LibraryNode;
  readonly read: NodeView;
  readonly onDone: () => void;
}) {
  const t = useT();
  const intl = useIntl();
  const { space, nodes } = useLive();
  const writes = useLibraryWrites();
  const changed = useChanged();
  const editable = space?.read_only === undefined;
  const { key, target } = idsOf(node, space?.id ?? "");
  const base = read.as_of;
  const name = (node.kind === "space" ? space?.name : nodes.get(node.id)?.title) ?? "";
  const versions = useVersions({
    target,
    round: read.description,
    name,
    restore: editable
      ? (_, words, when) => writes.restoreDescription(target, words, name, when, base)
      : undefined,
    onRead: onDone,
    draw: (words, before) => (
      <Markdown text={words} before={before} className={styles.md} headings />
    ),
  });
  const emptied = useEarlier(target, read.description, read.description === "");
  const waiting = {
    brief: useWaiting(space?.id ?? "", key, "brief"),
    for_agents: useWaiting(space?.id ?? "", key, "for_agents"),
    description: useWaiting(space?.id ?? "", key, "description"),
  };
  const description = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const [long, setLong] = useState(false);
  const [details, setDetails] = useState(false);
  useLayoutEffect(() => {
    const box = description.current;
    if (box === null || all) return;
    setLong(box.scrollHeight > box.clientHeight + 1);
  }, [read.description, all]);
  // A project's brief stands in its screen's head, above the tabs.
  const fields = [
    ...(node.kind === "project"
      ? []
      : [{ part: "brief" as const, label: t("library.brief"), text: read.brief }]),
    {
      part: "for_agents" as const,
      label: t("library.forAgents"),
      text: read.for_agents?.text ?? "",
    },
    { part: "description" as const, label: t("library.description"), text: read.description },
  ];
  // A field shows when it holds text, or words of the person's wait for it: those are never hidden.
  const held = (field: (typeof fields)[number]) => field.text !== "" || waiting[field.part];
  const empty = fields.filter((field) => !held(field)).map((field) => field.label);
  // The fields keep their order and their place: one written from Details stays where it was.
  const shows = (part: TextPart, text: string) =>
    details || text !== "" || waiting[part as keyof typeof waiting];
  const any = details || empty.length < fields.length;
  return (
    <div className={styles.texts}>
      {empty.length === 0 ? null : (
        <button
          type="button"
          className={styles.fold}
          data-part="details"
          aria-expanded={details}
          onClick={() => {
            setDetails(!details);
          }}
        >
          {t("library.details")}
          {details ? null : (
            <span className={styles.line}>{intl.formatList(empty, { type: "conjunction" })}</span>
          )}
        </button>
      )}
      {!any ? null : (
        <dl className={styles.fields}>
          {node.kind === "project" || !shows("brief", read.brief) ? null : (
            <>
              <dt className={styles.label}>{t("library.brief")}</dt>
              <dd className={styles.value} data-part="node-brief">
                <Penned
                  owner={key}
                  part="brief"
                  label={t("library.brief")}
                  pen={t("library.briefEdit")}
                  text={read.brief}
                  base={base}
                  max={BRIEF_MAX}
                  line
                  clears
                  save={
                    editable
                      ? (words, from) => writes.node(target, { brief: words }, from)
                      : undefined
                  }
                  onDone={onDone}
                  view={(text, pen) => (
                    <div className={styles.penned}>
                      {text === "" ? (
                        <span className={styles.quiet}>{t("library.briefNone")}</span>
                      ) : (
                        <span dir="auto">{text}</span>
                      )}
                      {pen}
                    </div>
                  )}
                />
              </dd>
            </>
          )}
          {shows("for_agents", read.for_agents?.text ?? "") ? (
            <>
              <dt className={styles.label}>{t("library.forAgents")}</dt>
              <dd className={styles.value} data-part="for-agents">
                <Penned
                  owner={key}
                  part="for_agents"
                  label={t("library.forAgents")}
                  pen={t("library.forAgentsEdit")}
                  text={read.for_agents?.text ?? ""}
                  base={base}
                  max={TEXT_MAX}
                  clears
                  save={
                    editable ? (words, from) => writes.instruct(target, words, from) : undefined
                  }
                  onDone={onDone}
                  view={(text, pen) => (
                    <div className={styles.penned}>
                      {text === "" ? (
                        <span className={styles.quiet}>{t("library.forAgentsNone")}</span>
                      ) : (
                        <span>
                          <span dir="auto">{text}</span>
                          {read.for_agents === undefined ? null : (
                            <span className={styles.line}>
                              {changed("user", Date.parse(read.for_agents.at))}
                            </span>
                          )}
                        </span>
                      )}
                      {pen}
                    </div>
                  )}
                />
              </dd>
            </>
          ) : null}
          {shows("description", read.description) ? (
            <>
              <dt className={styles.label}>{t("library.description")}</dt>
              <dd className={styles.value} data-part="description">
                <Penned
                  owner={key}
                  part="description"
                  label={t("library.description")}
                  pen={t("library.descriptionEdit")}
                  text={read.description}
                  base={base}
                  max={TEXT_MAX}
                  paragraphs
                  clears
                  preview={(typed) => (
                    <Markdown text={typed} className={styles.md} headings preview />
                  )}
                  pictures
                  partial={read.slice === undefined ? undefined : t("text.partial")}
                  save={
                    editable
                      ? (words, from, uploads) =>
                          writes.node(
                            target,
                            { description: words, ...(uploads === undefined ? {} : { uploads }) },
                            from,
                          )
                      : undefined
                  }
                  onDone={onDone}
                  view={(text, pen) => (
                    <>
                      {versions.list}
                      <div className={styles.penned}>
                        {versions.shown === undefined ? (
                          text === "" ? (
                            <span className={styles.quiet}>{t("library.descriptionNone")}</span>
                          ) : (
                            <div>
                              <div
                                ref={description}
                                className={all ? styles.md : `${styles.md} ${styles.clamped}`}
                                style={{ "--lines": DESCRIPTION_LINES } as CSSProperties}
                              >
                                <Markdown text={text} headings files={read.description_files} />
                              </div>
                              {long || all ? (
                                <button
                                  type="button"
                                  className={styles.more}
                                  aria-expanded={all}
                                  onClick={() => {
                                    setAll(!all);
                                  }}
                                >
                                  {t(all ? "library.showLess" : "library.showAll")}
                                </button>
                              ) : null}
                            </div>
                          )
                        ) : (
                          <div className={styles.shownVersion} data-part="version-shown">
                            {versions.shown}
                          </div>
                        )}
                        {text !== "" || versions.shown !== undefined ? (
                          <VersionsPen versions={versions} />
                        ) : emptied ? (
                          <VersionsPen versions={versions} always />
                        ) : null}
                        {versions.shown === undefined ? pen : null}
                      </div>
                    </>
                  )}
                />
              </dd>
            </>
          ) : null}
        </dl>
      )}
    </div>
  );
}

/** What comes from above, folded: each level's name and count, and when open its pages. */
function Above({ levels, from }: { readonly levels: readonly Level[]; readonly from: string }) {
  const t = useT();
  const intl = useIntl();
  const [open, setOpen] = useState(false);
  if (levels.length === 0) return null;
  const summary = intl.formatList(
    levels.map((level) =>
      t("library.levelCount", { title: level.title, count: level.pages.length }),
    ),
    { type: "unit", style: "short" },
  );
  return (
    <section className={styles.section} data-part="from-above">
      <h2 className={styles.heading}>
        <button
          type="button"
          className={styles.fold}
          data-holds={levels.flatMap((level) => level.pages.map((page) => page.ref)).join(" ")}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {t("library.above")}
          <span className={styles.line}>{summary}</span>
        </button>
      </h2>
      {open
        ? levels.map((level) => (
            <div
              key={level.node.kind === "space" ? "space" : level.node.id}
              className={styles.level}
            >
              <h3 className={styles.levelName}>
                <LibraryLink node={level.node}>{level.title}</LibraryLink>
              </h3>
              {level.pages.length === 0 ? (
                <p className={styles.quiet}>{t("library.empty")}</p>
              ) : (
                <PageList pages={level.pages} from={from} label={level.title} />
              )}
            </div>
          ))
        : null}
    </section>
  );
}

/** Parts of a long description read on with its cursor before the rest is left for another time. */
const MAX_PARTS = 20;

/** A node's texts, its description whole: a long one is read on by its own cursor, `b` and where it stops. */
async function readNode(calls: Client, target: string): Promise<NodeView | undefined> {
  const first = await calls.page.read({ target });
  if (first.view !== "node") return undefined;
  let { description, slice } = first;
  const files = [...(first.description_files ?? [])];
  for (let part = 0; slice !== undefined && slice.to < slice.of && part < MAX_PARTS; part += 1) {
    const next = await calls.page.read({ target, cursor: `b${String(slice.to)}` });
    if (next.view !== "part" || next.note !== undefined || next.changed === true) break;
    description += next.text;
    files.push(...(next.files ?? []));
    ({ slice } = next);
  }
  const rest = { ...first, description, description_files: files };
  delete rest.slice;
  return slice !== undefined && slice.to < slice.of ? { ...rest, slice } : rest;
}

/** A page row's reference, when the feed carried the row. */
const refOf = (row: unknown): string | undefined =>
  typeof row === "object" && row !== null && "ref" in row && typeof row.ref === "string"
    ? row.ref
    : undefined;

/** The texts a person reads in a Library: the same, or not. */
const sameTexts = (a: NodeView, b: NodeView): boolean =>
  a.brief === b.brief &&
  a.description === b.description &&
  a.for_agents?.text === b.for_agents?.text;

/**
 * A Library: the node's texts, its pages, its tasks' pages, and what comes from above, under `head`
 * when its page has one.
 */
export function NodeLibrary({
  node,
  head,
}: {
  readonly node: LibraryNode;
  readonly head?: ReactNode;
}) {
  const t = useT();
  const { api, live } = useContext(Session);
  const state = useLive();
  const spaceId = state.space?.id ?? "";
  const { key, target } = idsOf(node, spaceId);
  const title =
    node.kind === "space" ? (state.space?.name ?? "") : (state.nodes.get(node.id)?.title ?? "");
  const from = t("library.of", { name: title });
  const changed = useChanged();
  const root = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState<NodeView | "failed" | undefined>(undefined);
  useFocusReturn(root, read !== undefined);
  // Newer texts the feed brought while the person reads these: offered, never put in their place.
  const [newer, setNewer] = useState<NodeView | undefined>(undefined);
  const shown = useRef(read);
  shown.current = read;
  /** The next read follows the person's own pen: it takes the texts' place. */
  const own = useRef(false);
  const [round, setRound] = useState(0);
  // The sources and links as last read: shown at once, also while newer texts wait above.
  const [known, setKnown] = useState<NodeView | undefined>(undefined);
  // The texts, the sources and the links change with no row in the feed: a change to the texts
  // or to the area's or project's own row (its brief) reads them again, and so does a change to any
  // source or link, a page moved to the Trash or back, or a page it links to.
  const edits = useEdits();
  const linked = useRef(new Set<string>());
  linked.current = new Set((known?.links ?? []).map((link) => link.ref));
  useEffect(
    () =>
      live.onChanges(({ changes, reset }) => {
        const ofTexts = (change: Change) => change.id === key && change.type !== "task";
        const touches = (change: Change) =>
          ofTexts(change) ||
          change.type === "source" ||
          change.type === "link" ||
          (change.type === "page" &&
            (change.changed.includes("deleted") ||
              linked.current.has(refOf(change.after) ?? refOf(change.before) ?? "")));
        if (!reset && !changes.some(touches)) return;
        // The person's own change of these texts, an Undo of one included, shows at once. Their own
        // change of anything else (a link, a source) leaves newer texts waiting behind their notice.
        if (changes.some((change) => ofTexts(change) && edits.isMine(change.request_id))) {
          own.current = true;
        }
        setRound((n) => n + 1);
      }),
    [live, key, edits],
  );
  useEffect(() => {
    let current = true;
    readNode(api.client, target).then(
      (answer) => {
        if (!current || answer === undefined) return;
        setKnown(answer);
        const now = shown.current;
        if (typeof now !== "object" || own.current || sameTexts(now, answer)) {
          setRead(answer);
          setNewer(undefined);
        } else setNewer(answer);
        own.current = false;
      },
      (error: unknown) => {
        if (current && !live.failed(error)) setRead("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, target, round]);
  const lists = useMemo(
    () => listsOf(node, state.pages.values(), state.space?.name ?? "", state.nodes),
    [node, state.pages, state.space?.name, state.nodes],
  );
  // Nothing until the texts are read: the lists below them are drawn once, in their place.
  if (read === undefined) {
    return (
      <div className={styles.place}>
        {head}
        <div ref={root} className={styles.library} data-part="library" aria-busy="true" />
      </div>
    );
  }
  const writable = state.space?.read_only === undefined;
  const pages = lists.own.length + lists.tasks.length;
  const reread = () => {
    setRound((n) => n + 1);
  };
  return (
    <div className={styles.place}>
      {head}
      <div ref={root} className={styles.library} data-part="library">
        {read === "failed" ? (
          <p className={styles.quiet} role="status">
            {t("library.readFailed")}
            <button
              type="button"
              className={styles.more}
              onClick={() => {
                setRound((n) => n + 1);
              }}
            >
              {t("edit.tryAgain")}
            </button>
          </p>
        ) : (
          <Texts
            node={node}
            read={read}
            onDone={() => {
              own.current = true;
              setRound((n) => n + 1);
            }}
          />
        )}
        {newer === undefined ? null : (
          // Under the texts, not above them: the words being read stay where they are.
          <p className={styles.notice} role="status" data-part="texts-newer">
            {newer.last === undefined
              ? t("library.textsChanged")
              : t("page.newer", { changed: changed(newer.last.by, Date.parse(newer.last.at)) })}
            <button
              type="button"
              className={styles.act}
              onClick={() => {
                setRead(newer);
                setNewer(undefined);
              }}
            >
              {t("page.showNewest")}
            </button>
          </p>
        )}
        <section className={styles.section} data-part="own-pages">
          <h2 className={styles.heading}>{t("library.pages")}</h2>
          {lists.own.length === 0 ? (
            <p className={styles.quiet}>{t("library.empty")}</p>
          ) : (
            <PageList pages={lists.own} from={from} label={t("library.pages")} />
          )}
          {/* One New page in one place: a page that arrives while a title is typed keeps the field. */}
          {writable ? (
            <div className={styles.starts}>
              <NewPage on={target} from={from} first={lists.own.length === 0} />
              <AddSource on={target} onDone={reread} />
              <LinkPage
                on={target}
                owner={node.kind === "space" ? spaceId : node.id}
                linked={linked.current}
                onDone={reread}
              />
              {node.kind === "space" ? null : (
                // Nothing here yet, its tasks' pages included: an agent can build it from them.
                <BuildLibrary
                  key={pages === 0 ? "build" : "tidy"}
                  node={node}
                  job={pages === 0 ? "build" : "tidy"}
                />
              )}
            </div>
          ) : null}
        </section>
        {lists.tasks.length === 0 ? null : (
          <section className={styles.section} data-part="task-pages">
            <h2 className={styles.heading}>{t("library.taskPages")}</h2>
            <PageList pages={lists.tasks} from={from} label={t("library.taskPages")} />
          </section>
        )}
        {read === "failed" ? null : (
          <Known node={node} read={known ?? read} from={from} onDone={reread} />
        )}
        {node.kind === "space" ? <Notes target="space" owner={spaceId} kind="notes" /> : null}
        <Above levels={lists.above} from={from} />
      </div>
    </div>
  );
}
