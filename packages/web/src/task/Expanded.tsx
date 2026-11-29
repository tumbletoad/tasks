// The expanded task's body. The row (Row.tsx) owns the header (check, title, summary,
// star, collapse), its expansion and the region; this is what the region holds, in two columns:
//
// - Content, with no section labels: first the composer (Composer.tsx), its field and the strip of
//   what the text goes to, then the outcome and the task's own learnings once it is done, the
//   description (Markdown, clamped at ten lines with More), one line per source with its own text
//   and Remove, one collapsed line for the sources and notes removed from it with Put back, the
//   place on this machine, a hairline, then the thread (Thread.tsx).
// - Facts (Facts.tsx): short muted labels and their controls, edited in place. Each fact
//   shows here and nowhere else in the card; the row's columns for them are hidden while it is
//   expanded.
//
// A click on an agent-only field (the outcome, a source's line, a learning) starts a request for an
// agent there, and so does a click on the description or the brief in the header, which the person
// also writes and corrects behind their pens (TextEditor.tsx). Everything a task holds is untrusted
// text: it is rendered as text or as Markdown that is never HTML, and links open only through
// allowed schemes.
import { actorName, whoWords } from "../actor.ts";
import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import type { Receipt, Run } from "../api.ts";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useToast } from "../app/frame.ts";
import { useT } from "../i18n/intl.tsx";
import { Button } from "react-aria-components";
import { FolderDialog, refusalText } from "../folder/FolderDialog.tsx";
import folderCss from "../folder/Folder.module.css";
import { useFolderWrites, type FolderWrites } from "../folder/writes.ts";
import type { MessageId } from "../i18n/intl.tsx";
import type { BusyOf, Cannot, FolderRefusal } from "../row/launch.ts";
import type { AskField, RowActions } from "../row/actions.ts";
import {
  BulbIcon,
  CopyIcon,
  FolderElsewhereIcon,
  FolderIcon,
  FolderOpenIcon,
  OutcomeIcon,
  PencilIcon,
  SourceIcon,
} from "../row/icons.tsx";
import { safeHref } from "../row/model.ts";
import { useClock } from "../row/useClock.ts";
import type { TaskRow } from "@ttasks/client/store";
import { Composer, KeptDraft } from "./Composer.tsx";
import type { Detail, DetailNote, SourceOutput } from "./detail.ts";
import css from "./Expanded.module.css";
import { Facts } from "./Facts.tsx";
import { LINK_REL, Markdown } from "./markdown.tsx";
import { useSourceWrites, type SourceWrites } from "./sourceWrites.ts";
import { useNoteWrites, type NoteWrites } from "./noteWrites.ts";
import { Add, NotSaved, Pen, TextEditor, useEditing, useSaved } from "./TextEditor.tsx";
import { useTextWrites, type TextWrites } from "./textWrites.ts";
import { TEXT_MAX } from "../unsent.ts";
import { Thread } from "./Thread.tsx";
import { useDetail } from "./useDetail.ts";
import { useLive, useServes } from "../store/hooks.ts";
import { Knowledge } from "../library/Knowledge.tsx";
import { Steps } from "./Steps.tsx";

const styles = classes(css, [
  "body",
  "side",
  "content",
  "outcome",
  "context",
  "penned",
  "more",
  "links",
  "link",
  "icon",
  "key",
  "muted",
  "mono",
  "acts",
  "act",
  "repo",
  "hairline",
  "line",
  "composer",
]);
const line = classes(folderCss, ["act"]);

export interface ExpandedProps {
  readonly task: TaskRow;
  readonly receipts: readonly Receipt[];
  /** What busies each agent app with it on this machine. */
  readonly busy: BusyOf | undefined;
  /** Its background runs, oldest first. */
  readonly runs: readonly Run[];
  /** Whether its receipts and runs were read: the thread draws once, with all of them. */
  readonly read: boolean;
  /** The last read of its runs failed: what the thread shows of them may be out of date. */
  readonly runsFailed?: boolean;
  /** Not shown, and so offering nothing, while how the task is now is not known. */
  readonly hidden?: boolean;
  readonly instances: readonly Instance[];
  /** The instances the space last opened a task in and ran one with here. */
  readonly last: LastUsed;
  /** Why an instance refused its last Open here, by key. */
  readonly cannot: Cannot;
  readonly actions: RowActions;
  /** The last Open of this task, refused on its folder; none once an Open went through. */
  readonly refused?: FolderRefusal | undefined;
}

/** Two texts a person reads as the same: case, spacing and a closing full stop aside. */
function sameText(a: string, b: string | undefined): boolean {
  if (b === undefined) return false;
  const plain = (s: string) => {
    const words = s.normalize("NFC").trim().split(/\s+/u).join(" ");
    let end = words.length;
    while (end > 0 && words[end - 1] === ".") end -= 1;
    return words.slice(0, end).toLocaleLowerCase();
  };
  const left = plain(a);
  return left !== "" && left === plain(b);
}

/**
 * A source's line: its kind's icon, then its own text (a link when its URL may open). A source
 * whose own text is the task's title or summary (a task named after its email) shows its key, or
 * else its kind's name, instead: the card shows each fact string once.
 */
function SourceLine({
  source,
  task,
  onAsk,
  acts,
}: {
  readonly source: SourceOutput;
  readonly task: TaskRow;
  /** A click asks an agent to change the sources; none in a card that only reads. */
  readonly onAsk: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  /** Its own words at the end of the line: Remove, or Put back on a detached link. */
  readonly acts?: ReactNode;
}) {
  const t = useT();
  const { instances } = useLive();
  // A source linked as context keeps its key as its reference: the person still sees which item.
  const key = source.key ?? source.ref;
  const ref = key === undefined ? undefined : keyRef(source.kind, key);
  const link = source.url === undefined ? undefined : safeHref(source.url);
  const tip =
    link?.domain === undefined
      ? source.url
      : t("source.tip", { domain: link.domain, url: source.url ?? "" });
  const repeats = sameText(source.title, task.title) || sameText(source.title, task.summary);
  // What opens the source: its own text, or, when that repeats the task, its key or kind's name.
  const own: ReactNode = repeats ? (
    ref === undefined ? (
      t("source.kind", { kind: source.kind })
    ) : (
      <span className={`${styles.key} ${styles.mono}`}>{ref}</span>
    )
  ) : (
    source.title
  );
  const opener =
    link === undefined ? (
      <span dir="auto">{own}</span>
    ) : (
      <a
        href={link.href}
        target="_blank"
        rel={LINK_REL}
        data-tip={tip}
        aria-description={tip}
        dir="auto"
      >
        {own}
      </a>
    );
  return (
    <li
      className={styles.link}
      data-part="source"
      data-kind={source.kind}
      data-removed={source.removed === undefined ? undefined : ""}
      {...asks(onAsk, t("ask.tip"))}
    >
      <span className={styles.icon} role="img" aria-label={t("source.kind", { kind: source.kind })}>
        <SourceIcon kind={source.kind} />
      </span>
      <span data-fact="">
        {ref === undefined || repeats ? null : (
          <span className={`${styles.key} ${styles.mono}`}>{ref}</span>
        )}
        {opener}
        {source.who === undefined ? null : (
          <span className={styles.muted} dir="auto">
            {t("source.whoSuffix", { who: source.who })}
          </span>
        )}
        {source.removed === undefined ? null : (
          <span className={styles.muted}>
            {t("source.removedBy", {
              ...whoWords(source.removed.by, instances, t),
              at: Date.parse(source.removed.at),
            })}
          </span>
        )}
        {source.captures_to === undefined ? null : (
          <CapturesTo tasks={source.captures_to} more={source.captures_more} />
        )}
      </span>
      {acts === undefined ? null : <span className={styles.acts}>{acts}</span>}
    </li>
  );
}

/**
 * Where captures of a source's item go: the active tasks that hold its key now, as the card last
 * read them, each a link, and how many more there are. Several make a capture ask which.
 */
function CapturesTo({
  tasks,
  more,
}: {
  readonly tasks: readonly string[];
  readonly more?: number | undefined;
}) {
  const t = useT();
  const { live } = useContext(Session);
  return (
    <span className={styles.muted} data-part="captures-to">
      {t("source.capturesTo", { count: tasks.length })}
      {tasks.map((task) => (
        <Link key={task} to="/s/$space/task/$task" params={{ space: live.spaceId ?? "", task }}>
          {task}
        </Link>
      ))}
      {more === undefined ? null : t("source.capturesMore", { count: more })}
    </span>
  );
}

/**
 * The task's sources, each with Remove, then one collapsed line for the
 * links detached from it and the notes taken back from it, each with Put back: a wrong source or
 * note is corrected here, and a correction that was itself a mistake is undone here, also after
 * a reload or when an agent made it.
 */
function Sources({
  task,
  detail,
  base,
  writes: card,
}: {
  readonly task: TaskRow;
  readonly detail: Detail;
  /** Where the feed was when `detail` was read: a change is made from it. */
  readonly base: string | undefined;
  readonly writes: CardWrites | undefined;
}) {
  const t = useT();
  const say = useToast();
  const { instances } = useLive();
  const writes = card?.sources;
  const onAsk = card?.ask("sources");
  const [open, setOpen] = useState(false);
  const all = detail.sources;
  const live = all.filter((s) => s.removed === undefined);
  const removed = all.filter((s) => s.removed !== undefined);
  const notes = detail.removedNotes;
  const count = removed.length + notes.length;
  const putBack = card?.notes.putBack;
  const act = (
    write: SourceWrites["detach"] | undefined,
    source: SourceOutput,
    failed: MessageId,
    quiet: boolean,
    label: MessageId,
  ) =>
    write === undefined ? undefined : (
      <Button
        className={line.act}
        data-quiet={quiet || undefined}
        onPress={() => {
          write(task, source, base).catch((error: unknown) => {
            say(refusalText(error, t(failed)));
          });
        }}
      >
        {t(label)}
      </Button>
    );
  return (
    <>
      {live.map((source) => (
        <SourceLine
          key={source.id}
          source={source}
          task={task}
          onAsk={onAsk}
          acts={act(writes?.detach, source, "source.notRemoved", true, "source.remove")}
        />
      ))}
      {count === 0 ? null : (
        <li className={styles.link} data-part="removed">
          <span className={styles.icon} aria-hidden="true" />
          <span className={styles.muted} data-fact="">
            {t(
              notes.length === 0
                ? "source.removedCount"
                : removed.length === 0
                  ? "note.removedCount"
                  : "task.removedCount",
              { count },
            )}
          </span>
          <span className={styles.acts}>
            <Button
              className={line.act}
              aria-expanded={open}
              onPress={() => {
                setOpen(!open);
              }}
            >
              {t(open ? "source.hide" : "source.show")}
            </Button>
          </span>
        </li>
      )}
      {open
        ? removed.map((source) => (
            <SourceLine
              key={`removed:${source.id}`}
              source={source}
              task={task}
              onAsk={onAsk}
              acts={act(writes?.putBack, source, "source.notPutBack", false, "source.putBack")}
            />
          ))
        : null}
      {open
        ? notes.map((note) => (
            <li key={`removed:${note.ref}`} className={styles.link} data-part="removed-note">
              <span className={styles.icon} role="img" aria-label={t("note.kind")}>
                <PencilIcon />
              </span>
              <div data-fact="">
                {/* Whose it was and who took it back, above its words, as the thread's lines read. */}
                <div className={styles.muted}>
                  {t("note.removedBy", {
                    author: actorName(note.author, instances, t),
                    ...whoWords(note.removed.by, instances, t),
                    at: Date.parse(note.removed.at),
                  })}
                </div>
                <Markdown text={note.text} />
              </div>
              {putBack === undefined || base === undefined ? null : (
                <span className={styles.acts}>
                  <Button
                    className={line.act}
                    onPress={() => {
                      putBack(task, note, base).catch((error: unknown) => {
                        say(refusalText(error, t("note.notPutBack")));
                      });
                    }}
                  >
                    {t("source.putBack")}
                  </Button>
                </span>
              )}
            </li>
          ))
        : null}
    </>
  );
}

/** The kinds whose key names the item in its own system (as the service's feed.ts reads them). */
const KEYED_KINDS: ReadonlySet<string> = new Set(["ticket", "issue", "pr"]);

/** `jira:LUM-212` gives `LUM-212` for a ticket, an issue or a pull request; else nothing. */
function keyRef(kind: string, key: string): string | undefined {
  if (!KEYED_KINDS.has(kind)) return undefined;
  const at = key.indexOf(":");
  const ref = at < 0 ? "" : key.slice(at + 1);
  return ref !== "" && ref.length <= 40 && !/\s/u.test(ref) ? ref : undefined;
}

/**
 * The folder's line: where the task opens here (its own folder or its project's, the home as `~`),
 * a folder not found, another machine, or the work folder. Its folder icon sets or changes the
 * task's own folder, and a quiet Clear at its end clears it; after an Open refused on the folder,
 * words at its end are the ways on.
 */
function PlaceLine({
  task,
  detail,
  base,
  refused,
  onShow,
  writes,
}: {
  readonly task: TaskRow;
  readonly detail: Detail;
  /** Where the feed was when `detail` was read: a folder it shows is changed or cleared from it. */
  readonly base: string | undefined;
  /** An Open refused on the folder since the detail was read: what it found is the newer word. */
  readonly refused: FolderRefusal | undefined;
  /** Shows the folder in the file manager. */
  readonly onShow: (task: TaskRow) => void;
  /** How the folder changes: none in a card that only reads. */
  readonly writes: FolderWrites | undefined;
}) {
  const t = useT();
  const say = useToast();
  const launches = useServes("launch/busy");
  const [choosing, setChoosing] = useState(false);
  // The toast's "Choose another folder" opens the chooser, once for each time it is asked.
  const [asked, setAsked] = useState<FolderRefusal>();
  if (refused?.choose === true && asked !== refused) {
    setAsked(refused);
    setChoosing(true);
  }
  const folder = detail.task.folder;
  const own = folder !== undefined && "path" in folder && folder.of === "task" ? folder : undefined;
  const marker = refused?.anyway;
  /** The line's folder icon: in a card that changes the task, the button that chooses its folder. */
  const lead = (icon: ReactNode, choose: MessageId) =>
    writes === undefined ? (
      <span className={styles.icon} aria-hidden="true">
        {icon}
      </span>
    ) : (
      <button
        type="button"
        className={styles.icon}
        data-part="choose-folder"
        aria-label={t(choose)}
        data-tip={t(choose)}
        onClick={() => {
          setChoosing(true);
        }}
      >
        {icon}
      </button>
    );
  const ways =
    writes === undefined ? null : (
      <>
        {marker === undefined ? null : (
          <Button className={line.act} onPress={marker}>
            {t("row.openAnyway")}
          </Button>
        )}
        {refused === undefined ? null : (
          <Button
            className={line.act}
            onPress={() => {
              setChoosing(true);
            }}
          >
            {t("row.chooseFolder")}
          </Button>
        )}
        {own === undefined || refused !== undefined ? null : (
          <Button
            className={line.act}
            data-quiet
            onPress={() => {
              writes.clearTask(task, base).catch((error: unknown) => {
                say(refusalText(error, t("folder.notCleared")));
              });
            }}
          >
            {t("folder.clear")}
          </Button>
        )}
      </>
    );
  const chooser =
    choosing && writes !== undefined ? (
      <FolderDialog
        title={t("folder.forTask", { ref: task.ref })}
        {...(folder !== undefined &&
        "path" in folder &&
        folder.of === "project" &&
        refused === undefined
          ? { lead: t("folder.taskLead") }
          : {})}
        start={own?.path ?? ""}
        base={base}
        onClose={() => {
          setChoosing(false);
        }}
        onChoose={async (chosen, base) => {
          await writes.setTask(task, chosen, base);
        }}
      />
    ) : null;
  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        say(t("place.copied"));
      },
      () => {
        say(t("row.copyFailed"));
      },
    );
  };
  const show = (
    <button
      type="button"
      className={styles.act}
      data-part="show-folder"
      aria-label={t("place.show")}
      data-tip={t("place.show")}
      onClick={() => {
        onShow(task);
      }}
    >
      <FolderOpenIcon />
    </button>
  );
  const shown =
    refused?.folder !== undefined
      ? {
          path: refused.folder,
          // A marker's question is the toast's to word: the folder itself is there.
          words: marker === undefined ? t("place.refused", { reason: refused.reason }) : undefined,
        }
      : folder !== undefined && "path" in folder
        ? {
            path: folder.path,
            words: folder.missing === true ? t("place.missing") : undefined,
            repo: folder.repo === undefined ? undefined : t("place.repo", { repo: folder.repo }),
          }
        : undefined;
  if (shown !== undefined) {
    const missing = shown.words !== undefined;
    const repo = "repo" in shown ? shown.repo : undefined;
    return (
      <li className={styles.link} data-part="place" data-state={missing ? "missing" : "here"}>
        {lead(<FolderIcon />, own === undefined ? "folder.chooseOwn" : "folder.changeOwn")}
        <span data-fact="">
          <span
            className={`${styles.mono} ${missing ? styles.muted : ""}`}
            data-machine=""
            dir="ltr"
          >
            {shown.path}
          </span>
          {repo === undefined ? null : (
            <span className={styles.repo} data-tip={t("place.repoTip")}>
              {repo}
            </span>
          )}
          {missing ? <span className={styles.muted}> {shown.words}</span> : null}
        </span>
        <span className={styles.acts}>
          {show}
          <button
            type="button"
            className={styles.act}
            aria-label={t("place.copy")}
            data-tip={t("place.copy")}
            onClick={() => {
              copy(shown.path);
            }}
          >
            <CopyIcon />
          </button>
          {ways}
        </span>
        {chooser}
      </li>
    );
  }
  const elsewhere =
    folder !== undefined && "machine" in folder
      ? folder.machine
      : task.place?.state === "elsewhere"
        ? task.place.machine
        : undefined;
  if (elsewhere !== undefined) {
    return (
      <li className={styles.link} data-part="place" data-state="elsewhere">
        {lead(<FolderElsewhereIcon />, "folder.chooseHere")}
        <span className={styles.muted} data-fact="" data-machine="" dir="auto">
          {t("place.elsewhere", { machine: elsewhere })}
        </span>
        <span className={styles.acts}>{ways}</span>
        {chooser}
      </li>
    );
  }
  // No folder for this task here: Open and Run use the space's work folder, on a space that has them.
  if (task.place !== undefined || !launches) return null;
  return (
    <li className={styles.link} data-part="place" data-state="work_folder">
      {lead(<FolderIcon />, "folder.choose")}
      <span className={styles.muted} data-fact="" data-tip={t("place.workFolderTip")}>
        {t("place.workFolder")}
      </span>
      <span className={styles.acts}>
        {show}
        {ways}
      </span>
      {chooser}
    </li>
  );
}

/**
 * Everything in the card that changes the task, apart from its facts and its row's actions. A card
 * that only reads (a task in the Trash) has none of it, so a control that takes its way to change
 * the task from here offers nothing there.
 */
interface CardWrites {
  /** Click-to-ask on an agent-only field. */
  readonly ask: (field: AskField) => (event: MouseEvent<HTMLElement>) => void;
  readonly sources: SourceWrites;
  readonly notes: NoteWrites;
  readonly folder: FolderWrites;
  readonly text: TextWrites;
  /** Opens a note of the person's again in an agent, as its request. */
  readonly openAgain: (note: DetailNote, instance: Instance) => void;
  /** Opens a background run's own conversation in its agent app, the run stopped first. */
  readonly continueRun: (run: Run, instance: Instance) => void;
}

/**
 * Click-to-ask: a click on an agent-only field starts a request for an agent in the
 * composer, unless it was on a link or a button inside it, or ended a selection of its text.
 */
function askOn(
  ask: (task: TaskRow, field: AskField) => void,
  task: TaskRow,
  field: AskField,
): (event: MouseEvent<HTMLElement>) => void {
  return (event) => {
    if ((event.target as Element).closest("a, button") !== null) return;
    if (!(window.getSelection()?.isCollapsed ?? true)) return;
    ask(task, field);
  };
}

/** An agent-only field's click and its tip, when a click asks: none in a card that only reads. */
function asks(
  onAsk: ((event: MouseEvent<HTMLElement>) => void) | undefined,
  tip: string,
): { "data-ask"?: ""; "data-tip"?: string; onClick?: (event: MouseEvent<HTMLElement>) => void } {
  return onAsk === undefined ? {} : { "data-ask": "", "data-tip": tip, onClick: onAsk };
}

/**
 * The description, clamped at ten lines with More when it is longer, with its pen at its end: the
 * person corrects it in place, whoever wrote it. A task or a routine without one has its Add where
 * it would stand.
 */
export function Context({
  task,
  text: read,
  base,
  onAsk,
  write,
  partial,
}: {
  readonly task: Pick<TaskRow, "id" | "ref">;
  readonly text: string;
  /** Where the feed was when the context was read: a correction is made from it. */
  readonly base: string | undefined;
  readonly onAsk: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  /** How the context is corrected: none in a card that only reads. */
  readonly write: TextWrites["context"] | undefined;
  /** The card holds only part of the context: it is not corrected from here. */
  readonly partial: boolean;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const [editing, setEditing] = useEditing(
    space,
    task.id,
    "context",
    read,
    write !== undefined && !partial,
  );
  // Saved words show at once, until the card's next read brings them.
  const [text, saved] = useSaved(read);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || open) return;
    setLong(element.scrollHeight > element.clientHeight + 1);
  }, [text, open, editing]);
  // The person's refused words, kept in sight while the box is open again to put them in.
  const notSaved =
    write === undefined ? null : <NotSaved space={space} owner={task.id} part="context" />;
  if (editing && write !== undefined) {
    return (
      <div className={styles.context} data-part="context">
        <TextEditor
          space={space}
          owner={task.id}
          part="context"
          label={t("task.context")}
          text={text}
          paragraphs
          clears
          preview={(typed) => <Markdown text={typed} />}
          max={TEXT_MAX}
          base={base}
          save={(words, from) => write(task, words, from)}
          onDone={(words) => {
            saved(words);
            setEditing(false);
          }}
          reopen={() => {
            setEditing(true);
          }}
        />
        {notSaved}
      </div>
    );
  }
  if (text.trim() === "") {
    return (
      <>
        {write === undefined ? null : (
          <div className={styles.context}>
            <Add
              label={t("text.addContext")}
              part="add-context"
              onPress={() => {
                setEditing(true);
              }}
            />
          </div>
        )}
        {notSaved}
      </>
    );
  }
  return (
    <>
      <div className={styles.context} data-part="context" {...asks(onAsk, t("ask.tip"))}>
        <div className={styles.penned}>
          <div ref={box} data-clamped={!open} data-fact="">
            <Markdown text={text} />
          </div>
          {write === undefined ? null : (
            <Pen
              label={t("text.editContext")}
              why={partial ? t("text.partial") : undefined}
              onPress={() => {
                setEditing(true);
              }}
            />
          )}
        </div>
        {long || open ? (
          <button
            type="button"
            className={styles.more}
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {t(open ? "task.less" : "task.more")}
          </button>
        ) : null}
      </div>
      {notSaved}
    </>
  );
}

export function Expanded({
  task,
  receipts,
  busy,
  runs,
  read,
  runsFailed = false,
  hidden = false,
  instances,
  last,
  cannot,
  actions,
  refused,
}: ExpandedProps) {
  const t = useT();
  const clock = useClock(false);
  const { live } = useContext(Session);
  // The tab's copy of the space is gone (restored, claimed, closed): nothing it offers can reach it.
  const ended = useSyncExternalStore(live.subscribe, () => live.getState().gone !== undefined);
  const requests = [...new Set(receipts.flatMap((receipt) => receipt.request ?? []))].sort();
  const { detail, base, failed, older, loadingOlder, olderFailed } = useDetail(task.id, requests);
  // A refusal holds while the task's folder stays as it was: a read that shows another folder says
  // where it stands now, and ends it in the list, so a card opened again does not bring it back.
  // A read that changed something else keeps the question.
  const folderNow = detail === undefined ? undefined : JSON.stringify(detail.task.folder ?? null);
  const [held, setHeld] = useState<{ refused: FolderRefusal; folder: string | undefined }>();
  // A refusal that came before the first read takes that read's folder as its own.
  if (refused === undefined) {
    if (held !== undefined) setHeld(undefined);
  } else if (refused !== held?.refused || (held.folder === undefined && folderNow !== undefined)) {
    setHeld({ refused, folder: folderNow });
  }
  const moved =
    held !== undefined &&
    held.refused === refused &&
    held.folder !== undefined &&
    folderNow !== undefined &&
    held.folder !== folderNow;
  useLayoutEffect(() => {
    if (moved) actions.folderChanged(task);
  }, [moved, actions, task]);
  const sources = useSourceWrites();
  const notes = useNoteWrites();
  const say = useToast();
  const folder = useFolderWrites();
  const text = useTextWrites();
  // A task in the Trash is for reading: Copy, Stop, Restore and its links work, nothing changes it.
  // This is the card's one decision about it. A control takes its way to change the task from
  // `writes`, so one added later changes nothing in the Trash either.
  const writes: CardWrites | undefined =
    task.deleted_at === undefined
      ? {
          ask: (field) => askOn(actions.ask, task, field),
          sources,
          notes,
          folder,
          text,
          openAgain: (note, instance) => {
            void actions.open(task, instance, { request: note.ref });
          },
          continueRun: (run, instance) => {
            void actions.open(task, instance, { run: run.id });
          },
        }
      : undefined;
  // A row read from search knows no creation time (Completed): the digest's says it.
  const created = detail?.task.created === undefined ? Number.NaN : Date.parse(detail.task.created);
  const facts =
    task.created_at <= 0 && Number.isFinite(created) ? { ...task, created_at: created } : task;
  return (
    <div className={styles.body} data-part="expanded" hidden={hidden}>
      {/* First, under the title at every width, above all that the card's reads bring in: the
          composer and its strip keep their place from the card's first frame. */}
      <div className={styles.composer}>
        {writes === undefined ? (
          <KeptDraft task={task} />
        ) : (
          <Composer
            task={task}
            busy={busy}
            instances={instances}
            last={last}
            cannot={cannot}
            actions={actions}
          />
        )}
      </div>
      <div className={styles.side}>
        <Facts task={facts} clock={clock} />
        {/* Under the facts, from the card's first frame; the trail the card reads adds to its fold. */}
        <Knowledge task={task} above={detail?.above} />
        {live.getState().space?.tree === true ? (
          <Steps
            task={task}
            actions={actions}
            canAdd={writes !== undefined && task.lifecycle === "active"}
            finished={detail?.task.subtasks?.filter((s) => s.lifecycle !== "active")}
          />
        ) : null}
      </div>
      <div className={styles.content}>
        {/* All that the card's reads bring, drawn once with them: nothing drawn moves when they
            arrive. */}
        {detail === undefined || !read ? (
          failed && detail === undefined ? (
            <p className={styles.line} role="status">
              {t("thread.failed")}
            </p>
          ) : null
        ) : (
          <>
            {detail.outcome === undefined ? null : (
              <div
                className={styles.outcome}
                data-part="outcome"
                {...asks(writes?.ask("outcome"), t("ask.tip"))}
              >
                <span className={styles.icon} role="img" aria-label={t("task.outcome")}>
                  <OutcomeIcon />
                </span>
                <div data-fact="">
                  <Markdown text={detail.outcome} />
                </div>
              </div>
            )}
            <Context
              task={task}
              text={detail.context}
              base={base}
              onAsk={writes?.ask("context")}
              // Only an open task's description changes, as its brief and title: the service
              // refuses a finished one's.
              write={task.lifecycle === "active" ? writes?.text.context : undefined}
              partial={detail.contextPartial === true}
            />
            <ul className={styles.links}>
              <Sources task={task} detail={detail} base={base} writes={writes} />
              <PlaceLine
                task={task}
                detail={detail}
                base={base}
                refused={refused}
                onShow={actions.folder}
                writes={writes?.folder}
              />
              {detail.learnings.map((learning, i) => (
                <li
                  key={`learning:${String(i)}`}
                  className={styles.link}
                  data-part="learning"
                  {...asks(writes?.ask("learnings"), t("ask.tip"))}
                >
                  <span className={styles.icon} role="img" aria-label={t("task.learning")}>
                    <BulbIcon />
                  </span>
                  <div data-fact="">
                    <Markdown text={learning} />
                  </div>
                </li>
              ))}
            </ul>
            <hr className={styles.hairline} />
            <Thread
              notes={detail.notes}
              log={detail.log}
              receipts={receipts}
              runs={runs}
              instances={instances}
              partial={detail.partial}
              onOlder={older}
              loadingOlder={loadingOlder ?? false}
              olderFailed={olderFailed ?? false}
              {...(writes === undefined ? {} : { onOpenAgain: writes.openAgain })}
              onOpenInT3={actions.openInT3}
              removed={detail.removedNotes}
              onRemove={
                writes === undefined || base === undefined
                  ? undefined
                  : (note) => {
                      writes.notes.remove(task, note, base).catch((error: unknown) => {
                        say(refusalText(error, t("note.notRemoved")));
                      });
                    }
              }
              runsFailed={runsFailed}
              edit={
                writes === undefined || base === undefined
                  ? undefined
                  : {
                      space: live.spaceId ?? "",
                      task: task.id,
                      base,
                      save: (entry, words, from) =>
                        writes.text.entry(task, entry, words, from ?? base),
                    }
              }
              // A tab whose copy of the space is gone stops nothing: its copy's runs are not the
              // space's.
              {...(ended
                ? {}
                : {
                    onStop: (run: Run) => {
                      actions.stop(task, run);
                    },
                  })}
              {...(ended || writes === undefined ? {} : { onContinue: writes.continueRun })}
            />
          </>
        )}
        {failed && detail !== undefined ? (
          <p className={styles.line} role="status">
            {t("task.stale")}
          </p>
        ) : null}
      </div>
    </div>
  );
}
