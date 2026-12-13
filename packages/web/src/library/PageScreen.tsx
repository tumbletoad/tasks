// A page of the library on a screen of its own (`/s/:space/page/:ref`), or in a tab of the side
// panel: its title and brief, who changed it last and why, its versions, and its body, each text
// with its pen. On its screen, the way back names where the person came from, kept in the history
// entry; without one it is what holds the page. In the panel, the frame's header above it says
// where it is (panel/kinds.tsx).
//
// The versions list (Versions.tsx) opens under the line of the last change; a version shown stands
// in place of the body.
//
// The feed never moves the reader's words: someone else's newer change shows a line with the way to
// the newest words, and an open pen keeps what the person typed. The person's own change, an Undo
// or a Redo from a toast included, shows at once. The page's comments follow its words (Notes.tsx).
import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { classes } from "../app/css.ts";
import { useTitle, useToast } from "../app/frame.ts";
import { Session } from "../context.ts";
import type { EntryFile } from "../files/files.ts";
import { refusalText } from "../folder/FolderDialog.tsx";
import { useT } from "../i18n/intl.tsx";
import { useEdits } from "../edit/useEdits.ts";
import { useLive } from "../store/hooks.ts";
import { trail, type PageRow } from "@ttasks/client/store";
import { Markdown } from "../task/markdown.tsx";
import { TEXT_MAX } from "../unsent.ts";
import type { Client } from "@ttasks/contracts/generated/client.ts";
import type { PageView, TrashedPage } from "./calls.ts";
import { PanelFocus } from "../panel/context.ts";
import { LibraryLink } from "./Library.tsx";
import css from "./Library.module.css";
import { Notes } from "./Notes.tsx";
import { Penned, useChanged } from "./parts.tsx";
import { useVersions } from "./Versions.tsx";
import { useLibraryWrites } from "./writes.ts";

const styles = classes(css, [
  "screen",
  "top",
  "comments",
  "back",
  "crumb",
  "head",
  "titleLine",
  "pageTitle",
  "ref",
  "brief",
  "meta",
  "quiet",
  "act",
  "notice",
  "words",
  "actions",
  "fold",
  "quietAct",
  "versions",
  "version",
  "when",
  "who",
  "why",
  "acts",
  "current",
  "more",
  "body",
  "shown",
  "md",
  "penned",
]);

const TITLE_MAX = 300;
/** The page's own words: the person's change of one shows at once. */
const WORDS: ReadonlySet<string> = new Set(["title", "brief", "body"]);
const BRIEF_MAX = 400;
/** Parts of a long body read on with its cursor before the rest is left for another time. */
const MAX_PARTS = 20;

/** A page as read: its answer, its whole body, and whether the body is all of it. */
interface Read {
  readonly page: PageView;
  readonly body: string;
  /** The files the body places. */
  readonly files: readonly EntryFile[];
  readonly whole: boolean;
}

const codeOf = (error: unknown): unknown =>
  typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;

/**
 * A page the service does not read: in the Trash (its own screen says so, with Restore), or not
 * there at all. A page hidden because what holds it is in the Trash is not listed there.
 */
async function missing(calls: Client, ref: string): Promise<{ inTrash: TrashedPage } | "gone"> {
  const { rows } = await calls.page.trashed({ q: ref });
  const row = rows.find((page) => page.ref === ref);
  return row === undefined ? "gone" : { inTrash: row };
}

async function readPage(calls: Client, ref: string): Promise<Read | "gone"> {
  const first = await calls.page.read({ target: ref });
  if (first.view !== "page") return "gone";
  let body = first.body ?? "";
  const files = [...(first.files ?? [])];
  let cursor = first.cursor;
  for (let part = 0; cursor !== undefined && part < MAX_PARTS; part += 1) {
    const next = await calls.page.read({ target: ref, cursor });
    if (next.view !== "page") break;
    body += next.body ?? "";
    files.push(...(next.files ?? []));
    cursor = next.cursor;
  }
  return { page: first, body, files, whole: cursor === undefined };
}

/** The way back: where the person came from, in the history entry, or else what holds the page. */
function Back({ page, row }: { readonly page: PageView; readonly row: PageRow | undefined }) {
  const t = useT();
  const router = useRouter();
  const from = useRouterState({ select: (s) => s.location.state.from });
  const { space } = useLive();
  if (from !== undefined) {
    return (
      <a
        className={styles.back}
        href={from.path}
        data-part="page-back"
        onClick={(event) => {
          event.preventDefault();
          router.history.back();
        }}
      >
        {t("page.back", { label: from.label })}
      </a>
    );
  }
  const { owner } = page;
  if (owner.kind === "task") {
    return (
      <Link
        to="/s/$space/task/$task"
        params={{ space: space?.id ?? "", task: row?.task?.ref ?? owner.id }}
        className={styles.back}
        data-part="page-back"
      >
        {t("page.back", { label: owner.title })}
      </Link>
    );
  }
  return (
    <LibraryLink
      node={owner.kind === "space" ? { kind: "space" } : { kind: "project", id: owner.id }}
      className={styles.back}
    >
      {t("page.back", { label: t("library.of", { name: owner.title }) })}
    </LibraryLink>
  );
}

/**
 * Where the page stands: the projects above it, each to its Library. None where the way back leads
 * to its project's Library, which names it already.
 */
function Crumb({ page, row }: { readonly page: PageView; readonly row: PageRow | undefined }) {
  const { nodes } = useLive();
  const from = useRouterState({ select: (s) => s.location.state.from });
  if (row === undefined) return null;
  const { owner } = page;
  const named =
    owner.kind === "project" &&
    (from === undefined || from.path.endsWith(`/project/${owner.id}/library`));
  if (named) return null;
  const path = trail(nodes, row.under);
  if (path.length === 0) return null;
  return (
    <span className={styles.crumb} data-part="page-crumb">
      {path.map((node) => (
        <LibraryLink key={node.id} node={{ kind: "project", id: node.id }}>
          {node.title}
        </LibraryLink>
      ))}
    </span>
  );
}

/** The page on its screen: a page the person just made opens with its body's pen, once. */
export function PageScreen({ page }: { readonly page: string }) {
  const fresh = useRouterState({ select: (s) => s.location.state.pen === "body" });
  return <PageView page={page} fresh={fresh} />;
}

export function PageView({
  page: ref,
  fresh,
  inPanel = false,
}: {
  readonly page: string;
  /** A page the person just made: its body's pen opens. */
  readonly fresh: boolean;
  /** In the side panel, under the frame's header: its path and reference are there. */
  readonly inPanel?: boolean;
}) {
  const t = useT();
  const say = useToast();
  const start = useContext(PanelFocus);
  const { api, live } = useContext(Session);
  const state = useLive();
  const writes = useLibraryWrites();
  const edits = useEdits();
  const changed = useChanged();
  const [read, setRead] = useState<Read | { inTrash: TrashedPage } | "gone" | "failed">();
  /** The page's version the person's own newest change made: read again, never offered. */
  const [mine, setMine] = useState(0);
  const [round, setRound] = useState(0);
  const [history, setHistory] = useState(0);
  // In the Trash: the page itself (its Restore brings it back), or what holds it (a task in the
  // Trash hides its pages without writing them, and only that task's Restore brings them back).
  const [trashed, setTrashed] = useState<"page" | "owner" | undefined>(undefined);
  const [opening, setOpening] = useState(fresh);
  const again = useCallback(() => {
    setRound((n) => n + 1);
    setHistory((n) => n + 1);
  }, []);
  useEffect(() => {
    let current = true;
    readPage(api.client, ref).then(
      (answer) => {
        if (current) setRead(answer);
      },
      (error: unknown) => {
        if (!current || live.failed(error)) return;
        if (codeOf(error) !== "not_found") {
          setRead("failed");
          return;
        }
        missing(api.client, ref).then(
          (found) => {
            if (current) setRead(found);
          },
          () => {
            if (current) setRead("gone");
          },
        );
      },
    );
    return () => {
      current = false;
    };
  }, [api, live, ref, round]);
  const page = typeof read === "object" && "page" in read ? read.page : undefined;
  const id = page?.id;
  // The Trash and back, from the feed: this tab's own and anyone's. A change of the person's own
  // to a page out of the Trash is read again at once.
  useEffect(
    () =>
      live.onChanges(({ changes }) => {
        for (const change of changes) {
          if (change.type !== "page" || change.id !== id || change.after === undefined) continue;
          const after = change.after as PageRow;
          const before = change.before as PageRow | undefined;
          const kept = after.deleted_at === undefined;
          const words = change.changed.some((field) => WORDS.has(field));
          if (kept && words && edits.isMine(change.request_id)) {
            setMine((now) => Math.max(now, after.version));
            again();
          }
          setTrashed(
            after.deleted_at === undefined
              ? undefined
              : before === undefined || after.version !== before.version
                ? "page"
                : "owner",
          );
        }
      }),
    [live, id, edits, again],
  );
  // After a Restore, the words it brought back have the focus.
  const focusWords = useRef(false);
  const editable = state.space?.read_only === undefined && trashed === undefined;
  const versions = useVersions({
    target: ref,
    round: history,
    name: ref,
    restore:
      page === undefined || !editable
        ? undefined
        : (version, _words, when) => writes.restore(ref, version.seq, when, page.as_of),
    onRead: (restored) => {
      if (restored !== undefined) focusWords.current = true;
      again();
    },
    draw: (text, before) => <Markdown text={text} before={before} className={styles.md} headings />,
  });
  // The reader's place: a line that comes or goes above the words (a newer change, the Trash) while
  // the reader is down the page leaves the words where they were on the screen.
  const words = useRef<HTMLDivElement>(null);
  const row = id === undefined ? undefined : state.pages.get(id);
  const behind = (seen: PageView) =>
    row !== undefined && row.version > Math.max(seen.version, mine) ? row : undefined;
  const notices = `${String(page !== undefined && behind(page) !== undefined)}|${String(trashed)}`;
  const shownNotices = useRef(notices);
  const place = useRef<number | undefined>(undefined);
  if (notices !== shownNotices.current) {
    shownNotices.current = notices;
    // The panel keeps its own place: the window's scroll is the main view's.
    if (!inPanel && window.scrollY > 0 && words.current !== null) {
      place.current = words.current.getBoundingClientRect().top;
    }
  }
  useLayoutEffect(() => {
    const kept = place.current;
    place.current = undefined;
    if (kept === undefined || words.current === null) return;
    const moved = words.current.getBoundingClientRect().top - kept;
    if (Math.abs(moved) > 0.5) window.scrollBy(0, moved);
  });
  useEffect(() => {
    if (!focusWords.current || typeof read !== "object") return;
    focusWords.current = false;
    words.current?.focus({ preventScroll: true });
  }, [read]);
  useTitle(inPanel ? undefined : (page?.title ?? ref));
  if (read === undefined) return null;
  if (typeof read === "object" && "inTrash" in read) {
    const { inTrash } = read;
    return (
      <div className={styles.screen}>
        <p className={styles.notice} role="status" data-part="page-in-trash">
          <span dir="auto">
            {t("page.inTrashNamed", { ref: inTrash.ref, title: inTrash.title })}
          </span>
          {state.space?.read_only === undefined ? (
            <button
              type="button"
              className={styles.act}
              onClick={() => {
                writes.untrash(inTrash.ref).then(again, (error: unknown) => {
                  if (!live.failed(error)) say(refusalText(error, t("page.trashFailed")));
                });
              }}
            >
              {t("trash.restore")}
            </button>
          ) : null}
        </p>
      </div>
    );
  }
  if (read === "gone" || read === "failed") {
    return (
      <p className={styles.quiet} role="status" data-part="page-missing">
        {read === "gone" ? t("page.gone", { ref }) : t("page.failed")}
        {read === "failed" ? (
          <button type="button" className={styles.act} onClick={again}>
            {t("edit.tryAgain")}
          </button>
        ) : null}
      </p>
    );
  }
  const { page: view, body, whole } = read;
  const newer = behind(view);
  const base = view.as_of;
  const last = view.last;
  const meta = changed(last.by, Date.parse(last.at));
  return (
    <article className={styles.screen} data-part="page">
      {inPanel ? null : (
        <div className={styles.top}>
          <Back page={view} row={row} />
          <Crumb page={view} row={row} />
        </div>
      )}
      <header className={styles.head}>
        <Penned
          owner={view.id}
          part="title"
          label={t("page.title")}
          pen={t("page.titleEdit")}
          text={view.title}
          base={base}
          max={TITLE_MAX}
          line
          save={
            editable ? (words, from) => writes.page(view.ref, { title: words }, from) : undefined
          }
          onDone={again}
          view={(text, pen) => (
            <div className={styles.titleLine}>
              <h1 ref={start} className={styles.pageTitle} tabIndex={-1} data-part="page-heading">
                {inPanel ? null : <span className={styles.ref}>{view.ref}</span>}
                <span dir="auto">{text}</span>
              </h1>
              {pen}
            </div>
          )}
        />
        <Penned
          owner={view.id}
          part="brief"
          label={t("page.brief")}
          pen={t("page.briefEdit")}
          text={view.brief}
          base={base}
          max={BRIEF_MAX}
          line
          clears
          save={
            editable ? (words, from) => writes.page(view.ref, { brief: words }, from) : undefined
          }
          onDone={again}
          view={(text, pen) => (
            <p className={styles.brief} data-part="page-brief">
              {/* A person's page may have no brief: the pen stands where it would. */}
              {text === "" ? (
                <span className={styles.quiet}>{t("page.briefNone")}</span>
              ) : (
                <span dir="auto">{text}</span>
              )}
              {pen}
            </p>
          )}
        />
        <p className={styles.meta} data-part="page-changed" dir="auto">
          {last.why === undefined
            ? t("page.changed", { changed: meta })
            : t("page.changedWhy", { changed: meta, why: last.why })}
        </p>
        <div className={styles.actions}>
          <button
            ref={versions.pen}
            type="button"
            className={styles.fold}
            data-part="versions-toggle"
            aria-expanded={versions.open}
            onClick={() => {
              versions.setOpen(!versions.open);
            }}
          >
            {t("versions.title")}
          </button>
          {editable ? (
            <button
              type="button"
              className={styles.quietAct}
              data-part="page-trash"
              onClick={() => {
                writes.trash(view.ref).then(
                  () => {
                    setTrashed("page");
                  },
                  (error: unknown) => {
                    if (!live.failed(error)) say(refusalText(error, t("page.trashFailed")));
                  },
                );
              }}
            >
              {t("page.trash")}
            </button>
          ) : null}
        </div>
      </header>
      {versions.list}
      {trashed === "owner" ? (
        <p className={styles.notice} role="status" data-part="page-trashed">
          {t("page.ownerInTrash")}
        </p>
      ) : trashed === "page" ? (
        <p className={styles.notice} role="status" data-part="page-trashed">
          {t("page.inTrash")}
          <button
            type="button"
            className={styles.act}
            onClick={() => {
              writes.untrash(view.ref).then(
                () => {
                  setTrashed(undefined);
                },
                (error: unknown) => {
                  if (!live.failed(error)) say(refusalText(error, t("page.trashFailed")));
                },
              );
            }}
          >
            {t("trash.restore")}
          </button>
        </p>
      ) : null}
      {newer === undefined || trashed !== undefined ? null : (
        <p className={styles.notice} role="status" data-part="page-newer">
          {t("page.newer", { changed: changed(newer.by, newer.at) })}
          <button type="button" className={styles.act} onClick={again}>
            {t("page.showNewest")}
          </button>
        </p>
      )}
      <div ref={words} className={styles.words} tabIndex={-1} data-part="page-words">
        {versions.shown === undefined ? (
          <Penned
            owner={view.id}
            part="body"
            label={t("page.body")}
            pen={t("page.bodyEdit")}
            text={body}
            base={base}
            max={TEXT_MAX}
            paragraphs
            clears
            preview={(typed) => <Markdown text={typed} className={styles.md} headings preview />}
            pictures
            partial={whole ? undefined : t("text.partial")}
            save={
              editable
                ? (words, from, uploads) =>
                    writes.page(
                      view.ref,
                      { body: words, ...(uploads === undefined ? {} : { uploads }) },
                      from,
                    )
                : undefined
            }
            onDone={() => {
              setOpening(false);
              again();
            }}
            opening={opening}
            view={(text, pen) => (
              <div className={styles.body} data-part="page-body">
                {text === "" ? (
                  <p className={styles.quiet}>{t("page.empty")}</p>
                ) : (
                  <Markdown text={text} className={styles.md} headings files={read.files} />
                )}
                {pen}
              </div>
            )}
          />
        ) : (
          <div className={styles.body} data-part="page-version">
            {versions.shown}
          </div>
        )}
      </div>
      {trashed === undefined ? (
        <div className={styles.comments}>
          <Notes
            target={view.ref}
            owner={view.id}
            kind="comments"
            task={view.owner.kind === "task" ? view.owner.id : undefined}
          />
        </div>
      ) : null}
    </article>
  );
}
