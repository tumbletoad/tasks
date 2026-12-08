// A task in its window (window/Window.tsx): the frame's header holds the path to the task and the
// menu of its rare actions; under them the check box, the title and the brief, each corrected in
// place; the main column reads the kept lines of what was not saved, the outcome once it is done,
// the description, the steps, the knowledge, the sources and learnings, then the thread; the
// properties stand beside it (Facts.tsx, then the folder); the composer is fixed at the foot.
//
// A click on an agent-only field (the outcome, a source's line, a learning) starts a request for an
// agent there, and so does a click on the description or the brief, which the person also writes
// and corrects behind their pens (TextEditor.tsx). Everything a task holds is untrusted text: it is
// rendered as text or as Markdown that is never HTML, and links open only through allowed schemes.
import { actorName, whoWords } from "../actor.ts";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Link, useRouter } from "@tanstack/react-router";
import { ProjectLink } from "../app/project-link.tsx";
import type { Instance, LastUsed } from "@ttasks/contracts/runs";
import type { Receipt, Run } from "../api.ts";
import { classes } from "../app/css.ts";
import { Session } from "../context.ts";
import { useToast } from "../app/frame.ts";
import { useT } from "../i18n/intl.tsx";
import { Button, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { FolderDialog, refusalText } from "../folder/FolderDialog.tsx";
import folderCss from "../folder/Folder.module.css";
import { useFolderWrites, type FolderWrites } from "../folder/writes.ts";
import type { MessageId } from "../i18n/intl.tsx";
import { replyChoice, type BusyOf, type Cannot, type FolderRefusal } from "../row/launch.ts";
import { readOnly, type AskField, type RowActions } from "../row/actions.ts";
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
import { checkName, priorityOf, safeHref } from "../row/model.ts";
import { sayMsg } from "../row/say.ts";
import { useClock } from "../row/useClock.ts";
import { trail, type TaskRow } from "@ttasks/client/store";
import { Composer, KeptDraft } from "./Composer.tsx";
import type { Detail, DetailNote, SourceOutput } from "./detail.ts";
import css from "./Task.module.css";
import priorityCss from "../row/priority.module.css";
import { Facts } from "./Facts.tsx";
import { LINK_REL, Markdown } from "./markdown.tsx";
import { useSourceWrites, type SourceWrites } from "./sourceWrites.ts";
import { useNoteWrites, type NoteWrites } from "./noteWrites.ts";
import { Add, KeptWords, Pen, TextEditor, useEditing, useSaved } from "./TextEditor.tsx";
import { useTextWrites, type TextWrites } from "./textWrites.ts";
import {
  keepTitleDraft,
  letGo,
  pageLeaving,
  readTitleDraft,
  BRIEF_MAX,
  TEXT_MAX,
  TITLE_MAX,
  type TitleDraft,
  useKeptActions,
} from "../unsent.ts";
import { titleChange } from "../edit/change.ts";
import { KeptActions } from "../edit/KeptActions.tsx";
import { Unsaved } from "../edit/Unsaved.tsx";
import { useEditState, useEdits } from "../edit/useEdits.ts";
import { KeptTitles } from "../row/KeptTitles.tsx";
import { MoreIcon } from "../app/Icons.tsx";
import { WindowFrame, toolClass } from "../window/Window.tsx";
import { Reply } from "./Reply.tsx";
import { Thread } from "./Thread.tsx";
import { useDetail } from "./useDetail.ts";
import { useLive, useServes } from "../store/hooks.ts";
import { Knowledge } from "../library/Knowledge.tsx";
import { Steps } from "./Steps.tsx";
import { surfaceMotion } from "../theme/motion.ts";

const styles = classes(css, [
  "body",
  "box",
  "brief",
  "titleButton",
  "titleEdit",
  "remote",
  "unresolved",
  "menu",
  "menuItem",
  "window",
  "sideLinks",
  "outcome",
  "description",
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
]);
const line = classes(folderCss, ["act"]);
const { cue } = classes(priorityCss, ["cue"]);

export interface TaskWindowProps {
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
  /**
   * How the task is now is not known (a fresh snapshot left it out): it is being read again, or
   * that read failed. The window says so, shows nothing else and offers nothing that changes it.
   */
  readonly unresolved?: "reading" | "failed" | undefined;
  readonly instances: readonly Instance[];
  /** The instances the space last opened a task in and ran one with here. */
  readonly last: LastUsed;
  /** Why an instance refused its last Open here, by key. */
  readonly cannot: Cannot;
  readonly actions: RowActions;
  /** The last Open of this task, refused on its folder; none once an Open went through. */
  readonly refused?: FolderRefusal | undefined;
  /** It was opened to correct its title (F2 on its row): the title's editor is open. */
  readonly renaming?: boolean;
  /** The task the window followed here from, by its reference: Back goes to it. */
  readonly behind?: string | undefined;
  readonly onBack?: () => void;
  readonly onClose: () => void;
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
 * whose own text is the task's title or brief (a task named after its email) shows its key, or
 * else its kind's name, instead: the window shows each fact string once.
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
  const repeats = sameText(source.title, task.title) || sameText(source.title, task.brief);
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
 * Where captures of a source's item go: the active tasks that hold its key now, as the window last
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
 * Everything in the window that changes the task, apart from its facts and its row's actions. One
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
export function Description({
  task,
  text: read,
  base,
  onAsk,
  write,
  partial,
}: {
  readonly task: Pick<TaskRow, "id" | "ref" | "title">;
  readonly text: string;
  /** Where the feed was when the description was read: a correction is made from it. */
  readonly base: string | undefined;
  readonly onAsk: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  /** How the description is corrected: none in a card that only reads. */
  readonly write: TextWrites["description"] | undefined;
  /** The card holds only part of the description: it is not corrected from here. */
  readonly partial: boolean;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  // The pen or Add that opens the box: a box closed by a key gives the focus back to it.
  const opens = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useEditing(
    space,
    task.id,
    "description",
    read,
    write !== undefined && !partial,
  );
  // Saved words show at once, until the next read brings them.
  const [text, saved] = useSaved(read);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || open) return;
    setLong(element.scrollHeight > element.clientHeight + 1);
  }, [text, open, editing]);
  // The person's refused words, kept in sight while the box is open again to put them in.
  const notSaved =
    write === undefined ? null : (
      <KeptWords space={space} owner={task.id} part="description" open={editing} />
    );
  if (editing && write !== undefined) {
    return (
      <div className={styles.description} data-part="context">
        <TextEditor
          space={space}
          owner={task.id}
          part="description"
          label={t("task.description")}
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
          opener={opens}
        />
        {notSaved}
      </div>
    );
  }
  if (text.trim() === "") {
    return (
      <>
        {write === undefined ? null : (
          <div className={styles.description}>
            <Add
              label={t("text.addDescription")}
              part="add-context"
              opens={opens}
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
      <div className={styles.description} data-part="context" {...asks(onAsk, t("ask.tip"))}>
        <div className={styles.penned}>
          <div ref={box} data-clamped={!open} data-fact="">
            <Markdown text={text} />
          </div>
          {write === undefined ? null : (
            <Pen
              label={t("text.editDescription")}
              why={partial ? t("text.partial") : undefined}
              opens={opens}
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

/**
 * The title's editor: Enter or leaving the field saves a changed title, Escape keeps the old one.
 * Enter and Escape put focus back on the title; leaving for another control keeps focus there. The
 * save is the person's edit like any other (edits.ts), with the base taken when the editor opened: a
 * title someone else changed while the person typed is a conflict, never overwritten, and the field
 * says so while the person types. Leaving the browser window is not leaving the field: the editor
 * stays open with what was typed. What is typed is kept in the browser (unsent.ts) until the service
 * has answered its save: after a reload the editor opens with it again, and a refusal keeps it as a
 * refused edit is kept.
 */
function TitleEditor({
  task,
  label,
  brought,
  onDone,
  onGone,
}: {
  readonly task: TaskRow;
  readonly label: string;
  /** The kept words the window opened this editor for, as it read them. */
  readonly brought: TitleDraft | undefined;
  /** The editor is done; `refocus`: Enter or Escape, focus goes back to the title. */
  readonly onDone: (refocus: boolean) => void;
  /** The editor went away under the person's focus (the task was finished or moved meanwhile). */
  readonly onGone: () => void;
}) {
  const t = useT();
  const edits = useEdits();
  const { live } = useContext(Session);
  const { instances } = useLive();
  const space = live.spaceId ?? "";
  const field = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  // Taken once, as the editor opens: the save's base is the title the person began to change, also
  // when a reload brought back what they typed.
  const [opened] = useState(() => {
    // The words the window opened this editor for are brought back whatever the title became since,
    // as long as they are still the kept ones. Other kept words that already show as the title are
    // a save on its way: the editor starts from the title.
    const found = readTitleDraft(space, task.id);
    const cards = brought !== undefined && found?.typed === brought.typed;
    const kept = !cards && found?.typed.trim() === task.title ? undefined : found;
    return {
      base: kept === undefined ? edits.seen(task, ["title"]) : kept.base,
      mark: edits.mark(),
      title: kept?.title ?? task.title,
      typed: kept?.typed,
    };
  });
  const before = opened.title;
  // Words a reload brought back whose save was still on its way: when the title arrives as them,
  // and the person has not typed since, they are saved, and the editor that held them closes.
  useEffect(() => {
    const words = opened.typed;
    if (words === undefined || done.current || task.title !== words.trim()) return;
    if (field.current?.value !== words) return;
    done.current = true;
    letGo(space, { kind: "title", task: task.id, text: words });
    onDone(false);
  }, [task.title, task.id, opened, space, onDone]);
  /** What the person typed, for a save when the editor goes away under them. */
  const typed = useRef<string | undefined>(undefined);
  const latest = useRef(task);
  latest.current = task;
  useEffect(() => {
    const input = field.current;
    input?.focus();
    // What a reload brought back goes on from its end.
    if (opened.typed === undefined) input?.select();
    else input?.setSelectionRange(input.value.length, input.value.length);
  }, [opened]);
  // Focus that was in the field when it goes away goes to the title, not to the window's first
  // control, where the next key would act. Asked before the field leaves the page.
  const gone = useRef(onGone);
  gone.current = onGone;
  useLayoutEffect(() => {
    const input = field.current;
    return () => {
      if (input !== null && document.activeElement === input) gone.current();
    };
  }, []);
  /** Sends what was typed; the kept words go once the service holds them or the edit keeps them. */
  const save = (row: TaskRow, value: string) => {
    edits.edit(row, titleChange(value.trim()), {
      ...(opened.base === undefined ? {} : { base: opened.base }),
      settled: () => {
        letGo(space, { kind: "title", task: row.id, text: value });
      },
    });
  };
  // The feed says the task was moved to the Trash, or its creation undone: it takes no title.
  const removed = useRef(false);
  useEffect(
    () =>
      live.onChanges(({ changes }) => {
        for (const change of changes) {
          const after = change.after as TaskRow | undefined;
          if (change.type === "task" && change.id === task.id && after?.deleted_at !== undefined) {
            removed.current = true;
          }
        }
      }),
    [live, task.id],
  );
  // The editor goes away while the person types (the window closes, Back): what they typed is
  // saved, as leaving the field does, never dropped. A task moved to the Trash takes no title: the
  // words stay kept, unsent, for its window there and its return.
  useEffect(
    () => () => {
      const value = typed.current ?? "";
      const title = value.trim();
      if (done.current || title === "" || title === before) return;
      done.current = true;
      if (removed.current) return;
      save(latest.current, value);
    },
    // The editor's own values, fixed while it is open.
    [edits, before, opened, space],
  );
  const finish = (keep: boolean, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    const value = field.current?.value ?? "";
    const title = value.trim();
    const sending = keep && title !== "" && title !== before;
    // Escape, or nothing to save: what this editor typed or brought back waits no more. Words it
    // never touched are an earlier save's, still on its way: they stay until that save is answered.
    const own = typed.current !== undefined || opened.typed !== undefined;
    if (!sending && own) keepTitleDraft(space, task.id, undefined);
    onDone(refocus);
    if (sending) save(task, value);
  };
  // Someone else changed the title while the person types: the typed text stays.
  const remote =
    task.title === before ? undefined : edits.changedSince(task.id, "title", opened.mark);
  return (
    <span className={styles.titleEdit} data-part="title-editor">
      <input
        ref={field}
        data-part="title-edit"
        aria-label={label}
        defaultValue={opened.typed ?? before}
        maxLength={TITLE_MAX}
        dir="auto"
        onInput={(event) => {
          const value = event.currentTarget.value;
          typed.current = value;
          keepTitleDraft(
            space,
            task.id,
            value === before
              ? undefined
              : {
                  typed: value,
                  title: before,
                  ...(opened.base === undefined ? {} : { base: opened.base }),
                },
          );
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            finish(true, true);
          } else if (event.key === "Escape") {
            // Escape leaves the editor only: the window stays open.
            event.preventDefault();
            event.stopPropagation();
            finish(false, true);
          }
        }}
        onBlur={(event) => {
          // The browser window lost focus (another app, another tab) or the page goes away: the
          // field keeps what was typed for its return. Nor is focus the window gives itself as it
          // opens the person leaving the field.
          if (!document.hasFocus() || pageLeaving()) return;
          if (event.relatedTarget instanceof Element && event.relatedTarget.role === "dialog")
            return;
          // Focus went to another control: it stays there. Nowhere: back to the title.
          finish(true, event.relatedTarget === null);
        }}
      />
      {task.title === before ? null : (
        <span className={styles.remote} data-part="remote" role="status">
          {t("edit.changedBy", whoWords(remote?.by, instances, t))}
        </span>
      )}
    </span>
  );
}

/**
 * Where the task is: each project from the top, a link that closes the window and goes there, the
 * task it is a step of, which the window follows, and its reference.
 */
function TaskPath({
  task,
  onFollow,
}: {
  readonly task: TaskRow;
  readonly onFollow: (task: Pick<TaskRow, "ref">) => void;
}) {
  const state = useLive();
  // A window drawn without the page's router (a component's own test) reads its path as text.
  const routed = (useRouter({ warn: false }) as unknown) !== null;
  const nodes = trail(state.nodes, task.parent);
  const above = task.above === undefined ? undefined : state.tasks.get(task.above);
  const parts: ReactNode[] = nodes.map((node) =>
    !routed ? (
      <span key={node.id} dir="auto">
        {node.title}
      </span>
    ) : (
      <ProjectLink key={node.id} node={node} />
    ),
  );
  if (above !== undefined) {
    parts.push(
      <button
        key="above"
        type="button"
        data-part="window-above"
        dir="auto"
        onClick={() => {
          onFollow(above);
        }}
      >
        {above.title}
      </button>,
    );
  }
  parts.push(
    <span key="ref" className={styles.mono}>
      {task.ref}
    </span>,
  );
  return (
    <>
      {parts.flatMap((part, i) =>
        i === 0 ? [part] : [<span key={`sep${String(i)}`} data-sep="" aria-hidden="true" />, part],
      )}
    </>
  );
}

/** The rare actions: the task's link to the clipboard, and the move to the Trash. */
function TaskMenu({ task, still }: { readonly task: TaskRow; readonly still: boolean }) {
  const t = useT();
  const say = useToast();
  const edits = useEdits();
  const { live } = useContext(Session);
  const label = t("window.menu");
  return (
    <MenuTrigger>
      <Button className={toolClass} data-part="window-menu" aria-label={label}>
        <MoreIcon />
      </Button>
      <Popover ref={surfaceMotion} className={styles.menu} placement="bottom end" offset={4}>
        <Menu
          aria-label={label}
          onAction={(key) => {
            if (key === "link") {
              const link = `${window.location.origin}/s/${live.spaceId ?? ""}/task/${task.ref}`;
              navigator.clipboard.writeText(link).then(
                () => {
                  say(t("window.linkCopied"));
                },
                () => {
                  say(t("row.copyFailed"));
                },
              );
            } else if (key === "trash") {
              edits.trash(task);
            }
          }}
        >
          <MenuItem id="link" className={styles.menuItem} data-part="copy-link">
            {t("window.copyLink")}
          </MenuItem>
          {still ? null : (
            <MenuItem id="trash" className={styles.menuItem} data-part="move-to-trash">
              {t("fact.trash")}
            </MenuItem>
          )}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}

/** The task in its window: see the top of this file. */
export function TaskWindow({
  task,
  receipts,
  busy,
  runs,
  read,
  runsFailed = false,
  unresolved,
  instances,
  last,
  cannot,
  actions: given,
  refused,
  renaming = false,
  behind,
  onBack,
  onClose,
}: TaskWindowProps) {
  const t = useT();
  const clock = useClock(false);
  const { live } = useContext(Session);
  const space = live.spaceId ?? "";
  const edits = useEdits();
  const { leaving: holding } = useEditState();
  const state = useLive();
  // A task in the Trash is for reading until it is restored, and one whose state is not known
  // until it is read again: the window gets only the actions that read (actions.ts).
  const trashed = task.deleted_at !== undefined;
  const still = trashed || unresolved !== undefined;
  const actions = still ? readOnly(given) : given;
  const active = task.lifecycle === "active";
  // Only an open task's title and brief change, the one kind the service changes.
  const editable = active && !still;
  // The tab's copy of the space is gone (restored, claimed, closed): nothing it offers can reach it.
  const ended = useSyncExternalStore(live.subscribe, () => live.getState().gone !== undefined);
  const kept = useKeptActions(space, task, edits.sending(task.id));
  const leaving = holding.get(task.id);
  const checked = leaving === undefined ? !active : leaving.done;
  const checkable = !still && (leaving === undefined ? active : leaving.by === undefined);

  // The title: a click corrects it. A title the person was typing when the page went away comes
  // back in its editor, unless the title shows it: the service took it before the page went, or
  // this tab's save of it is on its way and that save's answer lets the words go.
  const titleButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<false | { readonly brought?: TitleDraft }>(
    renaming && editable ? {} : false,
  );
  useEffect(() => {
    const draft = readTitleDraft(space, task.id);
    if (draft === undefined) return;
    if (draft.typed.trim() !== task.title) {
      if (editable) setEditing({ brought: draft });
    } else if (!edits.sending(task.id)) {
      letGo(space, { kind: "title", task: task.id, text: draft.typed });
    }
    // The title is read as the window opens, not again as it changes.
  }, [space, task.id, editable, edits]);
  const titleDone = (refocus: boolean) => {
    // The title is drawn back before focus goes to it, within this key: a key pressed right after
    // acts from the title.
    if (!refocus) {
      setEditing(false);
      return;
    }
    flushSync(() => {
      setEditing(false);
    });
    titleButton.current?.focus({ preventScroll: true });
  };
  const heading =
    editing !== false && editable ? (
      <TitleEditor
        task={task}
        label={t("task.title")}
        brought={editing.brought}
        onDone={titleDone}
        onGone={() => {
          queueMicrotask(() => {
            titleButton.current?.focus({ preventScroll: true });
          });
        }}
      />
    ) : (
      <button
        ref={titleButton}
        type="button"
        className={styles.titleButton}
        data-part="window-title"
        aria-disabled={!editable || undefined}
        aria-description={editable ? t("window.titleTip") : undefined}
        onClick={() => {
          if (editable) setEditing({});
        }}
        onKeyDown={(event) => {
          if (event.key === "F2" && editable) {
            event.preventDefault();
            setEditing({});
          }
        }}
      >
        <span dir="auto">{task.title}</span>
      </button>
    );

  // The brief, written and corrected in place behind its pen as the description is; a finished
  // task's line says how it ended.
  const ownBrief = task.brief ?? "";
  const [editingBrief, setEditingBrief] = useEditing(space, task.id, "brief", ownBrief, editable);
  const briefPen = useRef<HTMLButtonElement>(null);
  const [savedBrief, setSavedBrief] = useSaved(ownBrief);
  const ending =
    !active && task.ending !== undefined && task.ending !== "" ? task.ending : undefined;
  const brief = ending ?? (savedBrief === "" ? undefined : savedBrief);
  const texts = editable && ending === undefined;
  const writesText = useTextWrites();
  const briefLine = editingBrief ? (
    <TextEditor
      space={space}
      owner={task.id}
      part="brief"
      label={t("task.brief")}
      text={savedBrief}
      line
      clears
      max={BRIEF_MAX}
      base={edits.seen(task, ["brief"])}
      save={(words, base) => writesText.brief(task, words, base)}
      onDone={(words) => {
        setSavedBrief(words);
        setEditingBrief(false);
      }}
      opener={briefPen}
    />
  ) : brief === undefined && !texts ? null : (
    <div
      className={styles.brief}
      data-part={ending === undefined ? "summary" : "ending"}
      {...asks(
        trashed || brief === undefined
          ? undefined
          : askOn(actions.ask, task, ending === undefined ? "brief" : "outcome"),
        t("ask.tip"),
      )}
    >
      {brief === undefined ? null : <span dir="auto">{brief}</span>}
      {!texts ? null : brief === undefined ? (
        <Add
          label={t("text.addBrief")}
          part="add-summary"
          opens={briefPen}
          onPress={() => {
            setEditingBrief(true);
          }}
        />
      ) : (
        <Pen
          label={t("text.editBrief")}
          opens={briefPen}
          onPress={() => {
            setEditingBrief(true);
          }}
        />
      )}
    </div>
  );

  const requests = [...new Set(receipts.flatMap((receipt) => receipt.request ?? []))].sort();
  const { detail, base, failed, older, loadingOlder, olderFailed } = useDetail(task.id, requests);
  // A refusal holds while the task's folder stays as it was: a read that shows another folder says
  // where it stands now, and ends it in the list, so a window opened again does not bring it back.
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
  // A task in the Trash is for reading: Copy, Stop, Restore and its links work, nothing changes it.
  // This is the window's one decision about it. A control takes its way to change the task from
  // `writes`, so one added later changes nothing in the Trash either.
  const writes: CardWrites | undefined = !trashed
    ? {
        ask: (field) => askOn(actions.ask, task, field),
        sources,
        notes,
        folder,
        text: writesText,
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
  const shown = detail !== undefined && read;
  const hidden = unresolved !== undefined;
  const behindTitle =
    behind === undefined
      ? undefined
      : ([...state.tasks.values()].find((row) => row.ref === behind)?.title ?? behind);

  return (
    <WindowFrame
      id={task.id}
      path={<TaskPath task={task} onFollow={actions.show} />}
      back={
        behindTitle === undefined || onBack === undefined
          ? undefined
          : { label: t("window.back", { title: behindTitle }), go: onBack }
      }
      menu={<TaskMenu task={task} still={still} />}
      onClose={onClose}
      heading={heading}
      lead={
        trashed ? null : (
          <input
            type="checkbox"
            className={`${styles.box} ${cue}`}
            data-part="check"
            data-priority={priorityOf(task.priority)}
            data-dropped={(leaving === undefined && task.lifecycle === "archived") || undefined}
            aria-label={sayMsg(
              t,
              checkName(task.title, priorityOf(task.priority), task.lifecycle === "archived"),
            )}
            checked={checked}
            disabled={!checkable}
            onChange={() => {
              actions.check(task);
            }}
          />
        )
      }
      title={
        <>
          {briefLine}
          {unresolved === undefined ? null : (
            <p className={styles.unresolved} role="status" data-part="unresolved">
              {t(unresolved === "reading" ? "task.rereading" : "task.rereadFailed")}
            </p>
          )}
        </>
      }
      main={
        <div className={`${styles.body} ${styles.window}`} hidden={hidden} data-part="task-main">
          {editable ? (
            <KeptWords space={space} owner={task.id} part="brief" open={editingBrief} />
          ) : null}
          {/* A title the person typed while the task was finished stays readable, with Copy and
              Discard; Try again only once the task is active again. */}
          <Unsaved task={task.id} field="title" finished={!active} trashed={trashed} />
          {/* A check-off, an undo or the like that a page did not get to send before it went. */}
          <KeptActions task={task} actions={kept} />
          {/* What another tab is typing, or what was typed before the task was finished. */}
          <KeptTitles
            space={space}
            task={task.id}
            finished={!active || trashed}
            trashed={trashed}
          />
          {/* All that the window's reads bring, drawn once with them: nothing drawn moves when they
              arrive. */}
          {!shown ? (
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
              <Description
                task={task}
                text={detail.description}
                base={base}
                onAsk={writes?.ask("description")}
                // Only an open task's description changes, as its brief and title: the service
                // refuses a finished one's.
                write={active ? writes?.text.description : undefined}
                partial={detail.descriptionPartial === true}
              />
              <Steps
                task={task}
                actions={actions}
                canAdd={writes !== undefined && active}
                finished={detail.task.subtasks?.filter((s) => s.lifecycle !== "active")}
              />
              <Knowledge task={task} above={detail.above} />
              <ul className={styles.links}>
                <Sources task={task} detail={detail} base={base} writes={writes} />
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
                        space,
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
                {...(ended || writes === undefined || !active
                  ? {}
                  : {
                      // The answer goes under each run whose question waits on the task: the
                      // task's waiting questions name it, whatever run works meanwhile. The answer
                      // runs as the run that asked: its model, options and access.
                      reply: (run: Run, label: string, more: ReactNode) => {
                        const instance = instances.find((i) => i.key === run.instance);
                        return task.questions?.some((q) => q.ref === run.id) !== true ||
                          instance === undefined ? (
                          more
                        ) : (
                          <Reply
                            space={space}
                            owner={task.id}
                            run={run.id}
                            label={label}
                            onSend={(words) =>
                              actions
                                .run(
                                  task,
                                  replyChoice(instance, run),
                                  words,
                                )
                                .then((queued) => queued !== undefined)
                            }
                          >
                            {more}
                          </Reply>
                        );
                      },
                    })}
              />
            </>
          )}
          {failed && detail !== undefined ? (
            <p className={styles.line} role="status">
              {t("task.stale")}
            </p>
          ) : null}
        </div>
      }
      side={
        <div hidden={hidden}>
          <Facts
            task={facts}
            clock={clock}
            folder={
              shown ? (
                <ul className={`${styles.links} ${styles.sideLinks}`}>
                  <PlaceLine
                    task={task}
                    detail={detail}
                    base={base}
                    refused={refused}
                    onShow={actions.folder}
                    writes={writes?.folder}
                  />
                </ul>
              ) : undefined
            }
          />
        </div>
      }
      foot={
        hidden ? undefined : writes === undefined ? (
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
        )
      }
    />
  );
}
